import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  SetMetadata,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { Pool } from "pg";
import { JwtService } from "@nestjs/jwt";
import { hash } from "bcryptjs";
import { randomBytes } from "node:crypto";
import { isEmail } from "class-validator";
import { checkPassword, MemberGuard } from "./accounts";
import { digest, issue, delivery, site } from "./mail";
const guest = () => SetMetadata("skillloop.public", true);
type Request = { user: { id: string } };
const oauth = (provider: string) => {
  if (provider !== "github" && provider !== "google")
    throw new BadRequestException();
  const key = provider.toUpperCase();
  const id = process.env[key + "_CLIENT_ID"],
    secret = process.env[key + "_CLIENT_SECRET"];
  return {
    id,
    secret,
    callback: site() + "/api/oauth/" + provider + "/callback",
  };
};
async function external(url: string, init: RequestInit) {
  const r = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new UnauthorizedException();
  return r.json();
}
export async function identity(
  provider: string,
  code: string,
  verifier: string,
) {
  const { id, secret, callback } = oauth(provider);
  if (!id || !secret) throw new ServiceUnavailableException();
  const google = provider === "google";
  const token = await external(
    google
      ? "https://oauth2.googleapis.com/token"
      : "https://github.com/login/oauth/access_token",
    {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams({
        client_id: id,
        client_secret: secret,
        code,
        redirect_uri: callback,
        code_verifier: verifier,
        grant_type: "authorization_code",
      }),
    },
  );
  if (!token.access_token) throw new UnauthorizedException();
  const headers = {
    Authorization: "Bearer " + token.access_token,
    Accept: "application/json",
    "User-Agent": "SkillLoop",
  };
  const u = await external(
    google
      ? "https://openidconnect.googleapis.com/v1/userinfo"
      : "https://api.github.com/user",
    { headers },
  );
  const subject = google ? u.sub : u.id;
  const email = google
    ? u.email_verified === true
      ? u.email
      : null
    : (await external("https://api.github.com/user/emails", { headers })).find(
        (e: { primary: boolean; verified: boolean }) => e.primary && e.verified,
      )?.email;
  if (!subject || typeof email !== "string" || !isEmail(email))
    throw new UnauthorizedException();
  return {
    subject: String(subject),
    email: email.toLowerCase(),
    name:
      String(u.name || u.login || email.split("@")[0])
        .trim()
        .slice(0, 80) || "Member",
  };
}
@Controller("auth")
export class Access {
  constructor(
    @Inject(Pool) private db: Pool,
    private guard: MemberGuard,
    private jwt: JwtService,
  ) {}
  @guest() @Get("options") options() {
    const providers = ["google", "github"].flatMap((provider) => {
      const { id, secret, callback } = oauth(provider);
      return id && secret ? [{ provider, id, callback }] : [];
    });
    return { providers, delivery: delivery() };
  }
  @Get("status") @Header("Cache-Control", "no-store") async status(
    @Req() r: Request,
  ) {
    return (
      await this.db.query(
        "SELECT email,verified_at IS NOT NULL AS verified FROM skill_users WHERE id=$1",
        [r.user.id],
      )
    ).rows[0];
  }
  @Post("resend") async resend(@Req() r: Request) {
    if (delivery() === "disabled") throw new ServiceUnavailableException();
    const { email } = await this.status(r);
    try {
      await issue(this.db, email, "verify");
    } catch {
      throw new ServiceUnavailableException();
    }
    return { delivery: delivery() };
  }
  @guest() @Post("forgot") @HttpCode(202) forgot(
    @Body() b: Record<string, unknown>,
  ) {
    if (typeof b.email !== "string" || !isEmail(b.email.trim()))
      throw new BadRequestException();
    if (delivery() === "disabled") throw new ServiceUnavailableException();
    void issue(this.db, b.email.trim().toLowerCase(), "reset").catch(() =>
      console.warn("Reset email delivery failed"),
    );
    return { delivery: delivery() };
  }
  @guest() @Post("finish") async finish(@Body() b: Record<string, unknown>) {
    if (
      typeof b.token !== "string" ||
      !/^[a-f0-9]{64}$/.test(b.token) ||
      !["verify", "reset"].includes(String(b.purpose)) ||
      typeof b.purpose !== "string"
    )
      throw new BadRequestException();
    const reset = b.purpose === "reset";
    let password = null;
    if (reset) {
      if (
        typeof b.password !== "string" ||
        b.password.length < 10 ||
        b.password.length > 72
      )
        throw new BadRequestException();
      checkPassword(b.password);
      password = await hash(b.password, 12);
    }
    const {
      rows: [user],
    } = await this.db.query(
      `WITH used AS (DELETE FROM skill_email_links WHERE digest=$1 AND purpose=$2 AND issued>now()-interval '30 minutes' RETURNING member)
 UPDATE skill_users SET verified_at=coalesce(verified_at,now()),password_hash=coalesce($3::text,password_hash),session_version=session_version+CASE WHEN $3::text IS NULL THEN 0 ELSE 1 END FROM used WHERE id=used.member AND deactivated_at IS NULL RETURNING id`,
      [digest(b.token), b.purpose, password],
    );
    if (!user) throw new BadRequestException();
    if (reset) this.guard.onDeactivate?.(user.id);
    return { success: true };
  }
  @guest() @Post("oauth") @Header("Cache-Control", "no-store") async social(
    @Body() b: Record<string, unknown>,
  ) {
    if (
      typeof b.provider !== "string" ||
      typeof b.code !== "string" ||
      !b.code ||
      typeof b.verifier !== "string" ||
      !/^[a-zA-Z0-9_-]{43,128}$/.test(b.verifier)
    )
      throw new BadRequestException();
    const who = await identity(b.provider, b.code, b.verifier);
    const db = await this.db.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(418006,hashtext($1))", [
        who.email,
      ]);
      let user = (
        await db.query(
          "SELECT id,session_version,deactivated_at FROM skill_users JOIN skill_identities ON member=id WHERE provider=$1 AND subject=$2",
          [b.provider, who.subject],
        )
      ).rows[0];
      if (!user) {
        const digest = await hash(randomBytes(32).toString("hex"), 12);
        user = (
          await db.query(
            "INSERT INTO skill_users(email,password_hash,display_name,verified_at) VALUES($1,$2,$3,now()) ON CONFLICT(email) DO NOTHING RETURNING id,session_version",
            [who.email, digest, who.name],
          )
        ).rows[0];
        if (!user)
          throw new ConflictException("Use the original sign-in method");
        await db.query(
          "INSERT INTO skill_identities(provider,subject,member) VALUES($1,$2,$3)",
          [b.provider, who.subject, user.id],
        );
      }
      if (user.deactivated_at) throw new UnauthorizedException();
      await db.query("COMMIT");
      return {
        accessToken: await this.jwt.signAsync({
          sub: user.id,
          version: user.session_version,
        }),
        expiresIn: 3600,
      };
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  }
}
