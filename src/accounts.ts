import {
  BadRequestException,
  Body,
  CanActivate,
  ConflictException,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  Header,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { issue } from "./mail";
import { Pool } from "pg";
import { compare, hash, truncates } from "bcryptjs";
import { LoginDto, RegisterDto, UpdateDto } from "./dto";

type MemberRequest = { user: { id: string } };
const publicRoute = () => SetMetadata("skillloop.public", true);
export const issuer = "skillloop-api",
  audience = "skillloop";
@Injectable()
export class MemberGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    @Inject(Pool) private db: Pool,
  ) {}
  async canActivate(context: ExecutionContext) {
    if (Reflect.getMetadata("skillloop.public", context.getHandler()))
      return true;
    const req = context.switchToHttp().getRequest();
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    req.user = { id: (await this.verify(token)).sub };
    return true;
  }
  onDeactivate?: (id: string) => void;
  async verify(token: unknown) {
    if (typeof token !== "string" || !token) throw new UnauthorizedException();
    let claims;
    try {
      claims = await this.jwt.verifyAsync(token, {
        issuer,
        audience,
        algorithms: ["HS256"],
      });
    } catch {
      throw new UnauthorizedException();
    }
    if (
      typeof claims.sub !== "string" ||
      !Number.isInteger(claims.exp) ||
      !(
        await this.db.query(
          "SELECT 1 FROM skill_users WHERE id::text=$1 AND session_version=$2 AND deactivated_at IS NULL",
          [claims.sub, claims.version ?? 0],
        )
      ).rowCount
    )
      throw new UnauthorizedException();
    return claims as { sub: string; exp: number };
  }
}
export function checkPassword(password: string) {
  if (truncates(password))
    throw new BadRequestException("Password exceeds 72 UTF-8 bytes");
}
@Controller("auth")
export class AuthController {
  private readonly dummy = hash("unused comparison value", 12);
  constructor(
    @Inject(Pool) private db: Pool,
    private jwt: JwtService,
  ) {}
  @publicRoute()
  @Post("register")
  async register(@Body() body: RegisterDto) {
    checkPassword(body.password);
    const digest = await hash(body.password, 12);
    const { rows } = await this.db.query(
      `INSERT INTO skill_users(email,password_hash,display_name,bio)
VALUES ($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING id,display_name AS "displayName",bio`,
      [body.email.toLowerCase(), digest, body.displayName, body.bio ?? ""],
    );
    if (!rows.length) throw new ConflictException("Email unavailable");
    void issue(this.db, body.email.toLowerCase(), "verify").catch(() =>
      console.warn("Verification delivery failed"),
    );
    return rows[0];
  }
  @publicRoute()
  @Post("login")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async login(@Body() body: LoginDto) {
    checkPassword(body.password);
    const {
      rows: [user],
    } = await this.db.query(
      "SELECT id,session_version,password_hash FROM skill_users WHERE email=$1 AND deactivated_at IS NULL",
      [body.email.toLowerCase()],
    );
    const valid = await compare(
      body.password,
      user?.password_hash ?? (await this.dummy),
    );
    if (!valid || !user) throw new UnauthorizedException("Invalid credentials");
    return {
      accessToken: await this.jwt.signAsync({
        sub: user.id,
        version: user.session_version,
      }),
      tokenType: "Bearer",
      expiresIn: 3600,
    };
  }
}
@Controller("users")
export class UsersController {
  @Inject(MemberGuard) private guard!: MemberGuard;
  constructor(@Inject(Pool) private db: Pool) {}
  @publicRoute()
  @Get(":id")
  @Header("Cache-Control", "no-store")
  async profile(@Param("id", ParseUUIDPipe) id: string) {
    const {
      rows: [profile],
    } = await this.db.query(
      `
SELECT u.id,u.display_name AS "displayName",u.bio,coalesce(s.score,0) AS trust,
(SELECT count(*)::int FROM trust_trades WHERE u.id::text IN (party_a,party_b)) AS "totalTrades",
(SELECT count(*)::int FROM trust_trades WHERE completed AND u.id::text IN (party_a,party_b)) AS "completedTrades",
coalesce((SELECT json_agg(json_build_object('id',id,'title',title,'type',type,'category',category,'tags',tags) ORDER BY created_at DESC,id)
FROM listing_cards WHERE owner=u.id::text AND status='published'),'[]'::json) AS listings
FROM skill_users u LEFT JOIN skill_scores s ON s.member=u.id::text
WHERE u.id=$1 AND u.deactivated_at IS NULL`,
      [id],
    );
    if (!profile) throw new NotFoundException();
    return profile;
  }
  @Patch("me")
  async update(@Req() req: MemberRequest, @Body() body: UpdateDto) {
    if (body.displayName === undefined && body.bio === undefined)
      throw new BadRequestException("Empty update");
    const { rows } = await this.db.query(
      `UPDATE skill_users SET display_name=coalesce($2,display_name),bio=coalesce($3,bio)
WHERE id=$1 AND deactivated_at IS NULL RETURNING id,display_name AS "displayName",bio`,
      [req.user.id, body.displayName, body.bio],
    );
    if (!rows.length) throw new UnauthorizedException();
    return rows[0];
  }
  @Delete("me")
  @HttpCode(204)
  async deactivate(@Req() req: MemberRequest) {
    await this.db.query(
      "UPDATE skill_users SET deactivated_at=now() WHERE id=$1 AND deactivated_at IS NULL",
      [req.user.id],
    );
    this.guard.onDeactivate?.(req.user.id);
  }
}
