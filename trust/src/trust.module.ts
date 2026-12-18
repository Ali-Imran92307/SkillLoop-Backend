import {
  Controller,
  Get,
  Post,
  Req,
  Param,
  Module,
  DynamicModule,
  Inject,
  UnauthorizedException,
  ForbiddenException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Pool } from "pg";
import { Edge, shortest } from "./graph";
import { matches, Listing } from "./matching";

type Request = { user?: { id?: string } };
@Controller()
export class TrustController {
  constructor(@Inject(Pool) private readonly db: Pool) {}
  private async viewer(req: Request) {
    const id = req.user?.id;
    if (
      typeof id !== "string" ||
      !id ||
      !(await this.db.query("SELECT 1 FROM trust_accounts WHERE id=$1", [id]))
        .rowCount
    )
      throw new UnauthorizedException();
    return id;
  }
  @Post("trades/:id/vouch")
  async vouch(@Req() req: Request, @Param("id") id: string) {
    const user = await this.viewer(req);
    // One statement uses the same snapshot for eligibility and insertion.
    // Completed trades must be terminal and have immutable participants.
    const {
      rows: [result],
    } = await this.db.query(
      `
WITH trade AS (SELECT * FROM trust_trades WHERE id=$1),
eligible AS (
 SELECT id,CASE WHEN party_a=$2 THEN party_b ELSE party_a END AS partner
 FROM trade WHERE completed AND party_a<>party_b AND $2 IN (party_a,party_b)
), saved AS (
 INSERT INTO skill_vouches(trade_id,giver,recipient)
 SELECT id,$2,partner FROM eligible WHERE partner IN (SELECT id FROM trust_accounts)
 ON CONFLICT DO NOTHING RETURNING *
)
SELECT EXISTS(SELECT FROM trade) AS found,
 EXISTS(SELECT FROM trade WHERE $2 IN (party_a,party_b)) AS participant,
 EXISTS(SELECT FROM eligible) AS eligible,
 (SELECT row_to_json(saved) FROM saved) AS vouch`,
      [id, user],
    );
    if (!result.found) throw new NotFoundException();
    if (!result.participant) throw new ForbiddenException();
    if (!result.eligible)
      throw new ConflictException("A completed two-party trade is required");
    if (!result.vouch)
      throw new ConflictException("Already vouched or partner unavailable");
    return result.vouch;
  }
  @Get("trust/:userId")
  async trust(@Req() req: Request, @Param("userId") id: string) {
    const viewer = await this.viewer(req);
    const {
      rows: [profile],
    } = await this.db.query(
      `
SELECT coalesce(s.score,0) AS score,s.computed_at AS "computedAt",
(SELECT count(*)::int FROM trust_trades WHERE completed AND $1 IN (party_a,party_b)) AS "completedTrades"
FROM trust_accounts a LEFT JOIN skill_scores s ON a.id=s.member WHERE a.id=$1`,
      [id],
    );
    if (!profile) throw new NotFoundException();
    const { rows } = await this.db.query<Edge>(edgesSql);
    const path = shortest(viewer, id, rows);
    const directVouchers = rows
      .filter((e) => e.recipient === id)
      .map(({ giver, weight }) => ({ giver, weight }));
    return {
      ...profile,
      path,
      directVouchers,
      explanation: {
        uniqueVouchers: directVouchers.length,
        incomingWeight: directVouchers.reduce((sum, v) => sum + v.weight, 0),
        scoreState: profile.computedAt
          ? profile.score === 0
            ? "rounded-or-unreachable"
            : "scored"
          : "uncached",
        score:
          "Weighted PageRank starts at trusted seeds. Each completed-trade vouch adds one unit of weight. The highest rank scales to 100. Unreached or unscored accounts have zero.",
        path: path
          ? "Shortest directed chain from you."
          : "No directed vouch path from you.",
        freshness: "Vouches are live. Scores refresh after the batch.",
      },
    };
  }
  @Get("matches")
  async suggest(@Req() req: Request) {
    const viewer = await this.viewer(req);
    const { rows } = await this.db.query<Listing>(`
WITH requests AS (
  SELECT owner,json_agg(json_build_object('id',id,'tags',tags)) AS requests
  FROM listing_cards WHERE status='published' AND type='want' GROUP BY owner
)
SELECT id,owner,title,have,want,lat,lon,score,coalesce(requests,'[]'::json) AS requests
FROM trust_listings LEFT JOIN requests USING(owner)`);
    return matches(viewer, rows);
  }
}
export const edgesSql = `SELECT giver,recipient,sum(weight)::int AS weight FROM skill_vouches
JOIN trust_trades t ON t.id=trade_id AND t.completed
 AND ((t.party_a=giver AND t.party_b=recipient) OR (t.party_b=giver AND t.party_a=recipient))
JOIN trust_accounts a ON a.id=giver JOIN trust_accounts b ON b.id=recipient
GROUP BY giver,recipient ORDER BY giver,recipient`;
@Module({})
export class TrustModule {
  static register(pool: Pool): DynamicModule {
    return {
      module: TrustModule,
      controllers: [TrustController],
      providers: [{ provide: Pool, useValue: pool }],
    };
  }
}
