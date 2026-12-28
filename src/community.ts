import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  ServiceUnavailableException,
  SetMetadata,
} from "@nestjs/common";
import { Pool } from "pg";
import { edgesSql } from "../trust/src/trust.module";
import neo from "neo4j-driver";
import { MemberGuard } from "./accounts";
import { Trades } from "./trades";
import { recommend } from "./recommend";
type Request = { user: { id: string } };
function text(value: unknown, max: number, required = false) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    value.length > max ||
    (required && !value.trim())
  )
    throw new BadRequestException();
  return value.trim();
}
function admin(id: string) {
  return (
    !!id &&
    (process.env.ADMIN_IDS || "")
      .split(",")
      .map((x) => x.trim())
      .includes(id.toLowerCase())
  );
}
@Controller("community")
export class Community {
  constructor(
    @Inject(Pool) private db: Pool,
    private trades: Trades,
    private guard: MemberGuard,
  ) {}
  @Get("home")
  async home(@Req() r: Request) {
    const id = r.user.id;
    const {
      rows: [wallet],
    } = await this.db.query("SELECT balance FROM skill_wallet WHERE id=$1", [
      id,
    ]);
    const { rows: ledger } = await this.db.query(
      "SELECT id,offer_title,status,updated_at,sender=$1 AS paying FROM skill_trades WHERE credit AND $1 IN (sender,recipient) ORDER BY updated_at DESC",
      [id],
    );
    return { ...wallet, ledger, admin: admin(id) };
  }
  @Post("book/:id") book(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.trades.book(r.user.id, id);
  }
  @Post("schedule/:id") schedule(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() b: Record<string, unknown>,
  ) {
    const when = text(b.when, 40, true);
    if (
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(when) ||
      typeof b.confirm !== "boolean"
    )
      throw new BadRequestException();
    return this.trades.schedule(r.user.id, id, when, b.confirm);
  }
  @Post("review/:id") async review(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() b: Record<string, unknown>,
  ) {
    const stars = b.stars;
    if (
      typeof stars !== "number" ||
      !Number.isInteger(stars) ||
      stars < 1 ||
      stars > 5
    )
      throw new BadRequestException();
    const {
      rows: [result],
    } = await this.db.query(
      `INSERT INTO skill_reviews(trade,author,partner,stars,feedback)
 SELECT id,$2,CASE WHEN sender=$2 THEN recipient ELSE sender END,$3,$4 FROM skill_trades WHERE id=$1 AND status='completed' AND $2 IN (sender,recipient)
 ON CONFLICT DO NOTHING RETURNING stars`,
      [id, r.user.id, stars, text(b.feedback, 600, true)],
    );
    if (!result)
      throw new ConflictException("Already reviewed or not eligible");
    return result;
  }
  @Get("review/:id") async own(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return (
      (
        await this.db.query(
          "SELECT stars,feedback FROM skill_reviews WHERE trade=$1 AND author=$2",
          [id, r.user.id],
        )
      ).rows[0] ?? {}
    );
  }
  @Post("profile") async edit(
    @Req() r: Request,
    @Body() b: Record<string, unknown>,
  ) {
    const photo = text(b.photo, 65000),
      link = text(b.portfolio, 300);
    if (
      photo &&
      !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(photo)
    )
      throw new BadRequestException();
    if (link && (!URL.canParse(link) || new URL(link).protocol !== "https:"))
      throw new BadRequestException();
    await this.db.query(
      `INSERT INTO skill_profiles(member,photo,portfolio,experience,credentials,interests) VALUES ($1,$2,$3,$4,$5,$6)
 ON CONFLICT(member) DO UPDATE SET photo=$2,portfolio=$3,experience=$4,credentials=$5,interests=$6`,
      [
        r.user.id,
        photo,
        link,
        text(b.experience, 400),
        text(b.credentials, 300),
        text(b.interests, 200),
      ],
    );
    return { saved: true };
  }
  @SetMetadata("skillloop.public", true)
  @Get("profile/:id")
  @Header("Cache-Control", "no-store")
  async profile(@Param("id", ParseUUIDPipe) id: string) {
    const {
      rows: [p],
    } = await this.db.query(
      `SELECT photo,portfolio,experience,credentials,interests,
 (SELECT count(*)::int FROM skill_trades WHERE status='completed' AND u.id IN (sender,recipient)) AS trades,
 (SELECT count(distinct giver)::int FROM skill_vouches JOIN trust_accounts ON id=giver WHERE recipient=u.id::text) AS vouchers,
 (SELECT count(*)::int FROM skill_listings WHERE owner=u.id::text AND status='published' AND type='offer') AS offers
 FROM skill_users u LEFT JOIN skill_profiles ON member=u.id WHERE u.id=$1 AND deactivated_at IS NULL`,
      [id],
    );
    if (!p) throw new NotFoundException();
    const { rows: reviews } = await this.db.query(
      "SELECT display_name AS name,stars,feedback,r.created_at FROM skill_reviews r JOIN skill_users ON author=id WHERE partner=$1 AND deactivated_at IS NULL ORDER BY r.created_at DESC",
      [id],
    );
    const badges = [
      ["Skill sharer", p.offers, 1],
      ["First exchange", p.trades, 1],
      ["Trusted partner", p.vouchers, 3],
      ["Regular mentor", p.trades, 5],
      ["Five-star feedback", reviews.filter((x) => x.stars === 5).length, 1],
      ["Exchange expert", p.trades, 10],
    ].map(([title, count, target]) => ({ title, count, target }));
    return { ...p, reviews, badges };
  }
  @Get("suggestions") async suggestions(@Req() r: Request) {
    const { rows } = await this.db.query(
      "SELECT c.id,c.owner,c.title,c.tags,c.category,c.trust,c.type,u.display_name AS name FROM listing_cards c JOIN skill_users u ON u.id::text=c.owner WHERE status='published' AND (type='offer' OR owner=$1)",
      [r.user.id],
    );
    return recommend(
      rows,
      r.user.id,
      (
        await this.db.query(
          "SELECT interests FROM skill_profiles WHERE member=$1",
          [r.user.id],
        )
      ).rows[0]?.interests ?? "",
    );
  }
  private async graphEdges() {
    if (process.env.TRUST_STORE === "postgres")
      return (await this.db.query(edgesSql)).rows.map((x) => ({
        a: String(x.giver),
        b: String(x.recipient),
        weight: Number(x.weight),
      }));
    const { NEO4J_URI, NEO4J_USER, NEO4J_PASSWORD } = process.env;
    if (!NEO4J_URI || !NEO4J_USER || !NEO4J_PASSWORD)
      throw new ServiceUnavailableException();
    const driver = neo.driver(
      NEO4J_URI,
      neo.auth.basic(NEO4J_USER, NEO4J_PASSWORD),
      { connectionTimeout: 3000, maxTransactionRetryTime: 2000 },
    );
    try {
      const { records } = await driver.executeQuery(
        "MATCH (a:SkillLoopTrustMember)-[v:VOUCHES]->(b:SkillLoopTrustMember) RETURN a.id AS a,b.id AS b,v.weight AS w",
      );
      return records.map((x) => ({
        a: String(x.get("a")),
        b: String(x.get("b")),
        weight: Number(x.get("w")),
      }));
    } finally {
      await driver.close();
    }
  }
  @Get("graph") async graph(@Req() r: Request) {
    try {
      const edges = await this.graphEdges();
      const ids = [r.user.id, ...new Set(edges.flatMap((e) => [e.a, e.b]))];
      const { rows: nodes } = await this.db.query(
        "SELECT id,display_name AS name,coalesce(score,0) AS score FROM skill_users LEFT JOIN skill_scores ON member=id::text WHERE id::text=ANY($1) AND deactivated_at IS NULL",
        [ids],
      );
      const active = new Set(nodes.map((n) => n.id));
      return {
        nodes,
        edges: edges.filter((e) => active.has(e.a) && active.has(e.b)),
      };
    } catch {
      throw new ServiceUnavailableException();
    }
  }
  @Post("report/:id") async report(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() b: Record<string, unknown>,
  ) {
    if (id === r.user.id) throw new BadRequestException();
    const result = await this.db.query(
      "INSERT INTO skill_reports(reporter,subject,reason) SELECT $1,id,$3 FROM skill_users WHERE id=$2 AND deactivated_at IS NULL",
      [r.user.id, id, text(b.reason, 500, true)],
    );
    if (!result.rowCount) throw new NotFoundException();
    return { saved: true };
  }
  @Get("admin") async overview(@Req() r: Request) {
    if (!admin(r.user.id)) throw new ForbiddenException();
    const { rows: members } = await this.db.query(
      "SELECT id,display_name AS name,suspended FROM skill_users WHERE deactivated_at IS NULL OR suspended ORDER BY name",
    );
    const { rows: listings } = await this.db.query(
      "SELECT l.id,l.title,l.status,u.display_name AS name FROM skill_listings l JOIN skill_users u ON u.id::text=l.owner WHERE status='published' ORDER BY l.created_at DESC",
    );
    const { rows: reports } = await this.db.query(
      "SELECT r.id,r.subject,reason,resolved,u.display_name AS name FROM skill_reports r JOIN skill_users u ON u.id=subject ORDER BY r.created_at DESC",
    );
    const {
      rows: [stats],
    } = await this.db.query(
      "SELECT count(*)::int AS trades,count(*) FILTER(WHERE status='completed')::int AS completed FROM skill_trades",
    );
    return {
      members: members.map((m) => ({ ...m, admin: admin(m.id) })),
      listings,
      reports,
      ...stats,
    };
  }
  @Post("admin/:id") async moderate(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() b: Record<string, unknown>,
  ) {
    if (!admin(r.user.id)) throw new ForbiddenException();
    const action = text(b.action, 12);
    if (["suspend", "restore"].includes(action) && admin(id))
      throw new ForbiddenException();
    const sql = new Map([
      [
        "suspend",
        "UPDATE skill_users SET suspended=true,deactivated_at=now() WHERE id=$1 AND deactivated_at IS NULL",
      ],
      [
        "restore",
        "UPDATE skill_users SET suspended=false,deactivated_at=NULL WHERE id=$1 AND suspended",
      ],
      [
        "unpublish",
        "UPDATE skill_listings SET status='draft' WHERE id=$1 AND status='published'",
      ],
      [
        "resolve",
        "UPDATE skill_reports SET resolved=true WHERE id=$1 AND NOT resolved",
      ],
    ]).get(action);
    if (!sql) throw new BadRequestException();
    if (!(await this.db.query(sql, [id])).rowCount)
      throw new ConflictException();
    if (action === "suspend") this.guard.onDeactivate?.(id);
    return { saved: true };
  }
}
