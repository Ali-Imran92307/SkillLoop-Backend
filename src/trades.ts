import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  DynamicModule,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import {
  IsString,
  IsUUID,
  MaxLength,
  Matches,
  ValidateIf,
} from "class-validator";
import { Pool, PoolClient } from "pg";
import { EventEmitter } from "node:events";

class Proposal {
  @IsUUID() offerId!: string;
  @IsUUID() wantId!: string;
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/^[^\x00]*$/)
  @MaxLength(1000)
  note?: string;
}
class Chat {
  @IsString() body!: string;
}
type Request = { user: { id: string } };
const fields =
  "id,sender,recipient,offer_id,want_id,offer_title,want_title,note,status,created_at,updated_at,credit,starts_at,proposed_by,confirmed";
type Trade = {
  credit: boolean;
  starts_at: Date | null;
  proposed_by: string | null;
  confirmed: boolean;
  id: string;
  sender: string;
  recipient: string;
  status: string;
  offer_id: string;
  want_id: string;
  offer_title: string;
  want_title: string;
};
const rules = new Map([
  ["accept", ["pending", "recipient", "accepted"]],
  ["decline", ["pending", "recipient", "declined"]],
  ["withdraw", ["pending", "sender", "withdrawn"]],
  ["cancel", ["accepted", "either", "cancelled"]],
  ["complete", ["accepted", "either", "completed"]],
]);
function cursor(v: unknown) {
  if (v === undefined) return "0";
  if (
    typeof v !== "string" ||
    !/^\d{1,19}$/.test(v) ||
    BigInt(v) > 9223372036854775807n
  )
    throw new BadRequestException("Invalid cursor");
  return v;
}
@Injectable()
export class Trades extends EventEmitter {
  constructor(@Inject(Pool) private db: Pool) {
    super();
  }
  async find(id: string, user: string, client?: PoolClient) {
    const {
      rows: [trade],
    } = await (client ?? this.db).query<Trade>(
      "SELECT " +
        fields +
        " FROM skill_trades WHERE id=$1 AND $2 IN (sender,recipient)" +
        (client ? " FOR UPDATE" : ""),
      [id, user],
    );
    if (!trade) throw new NotFoundException();
    return trade;
  }
  async list(user: string, box: string) {
    const where = new Map([
      ["incoming", "recipient=$1 AND status='pending'"],
      ["sent", "sender=$1 AND status='pending'"],
      ["active", "status='accepted'"],
      ["history", "status NOT IN ('pending','accepted')"],
      ["all", "true"],
    ]).get(box);
    if (!where) throw new BadRequestException();
    return (
      await this.db.query(
        "SELECT " +
          fields +
          " FROM skill_trades WHERE $1 IN (sender,recipient) AND " +
          where +
          " ORDER BY updated_at DESC,id",
        [user],
      )
    ).rows;
  }
  // Commit both the change and its durable notification before publishing.
  private async change(
    user: string,
    work: (
      db: PoolClient,
    ) => Promise<{ trade: Trade; message?: { id: string }; kind?: string }>,
  ) {
    const db = await this.db.connect();
    try {
      await db.query("BEGIN");
      const { trade, message, kind } = await work(db);
      const peer = trade.sender === user ? trade.recipient : trade.sender;
      // Serialize notification IDs per recipient across concurrent trades.
      // Otherwise a later ID can commit first and hide an older event on replay.
      await db.query("SELECT pg_advisory_xact_lock(418003,hashtext($1))", [
        peer,
      ]);
      const {
        rows: [notice],
      } = await db.query(
        "INSERT INTO skill_notifications(member,trade_id,kind,message_id) VALUES($1,$2,$3,$4) RETURNING *",
        [
          peer,
          trade.id,
          message ? "message" : (kind ?? trade.status),
          message?.id,
        ],
      );
      await db.query("COMMIT");
      this.emit("change", { trade, message, notice });
      return message ?? trade;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  }
  book(user: string, offer: string) {
    return this.change(user, async (db) => {
      await db.query("SELECT id FROM skill_users WHERE id=$1 FOR UPDATE", [
        user,
      ]);
      if (
        (await db.query("SELECT balance FROM skill_wallet WHERE id=$1", [user]))
          .rows[0].balance < 1
      )
        throw new ConflictException("No available credits");
      const {
        rows: [trade],
      } = await db.query<Trade>(
        `INSERT INTO skill_trades(sender,recipient,offer_id,want_id,offer_title,want_title,credit)
      SELECT $1::uuid,owner::uuid,id::uuid,gen_random_uuid(),title,'1 skill credit',true FROM listing_cards WHERE id=$2 AND type='offer' AND status='published' AND owner<>$1::uuid::text
      ON CONFLICT DO NOTHING RETURNING ${fields}`,
        [user, offer],
      );
      if (!trade)
        throw new ConflictException("Unavailable offer or duplicate booking");
      return { trade };
    });
  }
  schedule(user: string, id: string, when: string, confirm: boolean) {
    return this.change(user, async (db) => {
      const t = await this.find(id, user, db);
      if (t.status !== "accepted" || !(Date.parse(when) > Date.now()))
        throw new ConflictException("Choose a future time for an active trade");
      if (
        confirm &&
        (t.confirmed ||
          !t.proposed_by ||
          t.proposed_by === user ||
          t.starts_at?.getTime() !== Date.parse(when))
      )
        throw new ConflictException("Only the partner can confirm this time");
      await db.query("SELECT pg_advisory_xact_lock(418005)");
      const clash = await db.query(
        "SELECT 1 FROM skill_trades WHERE id<>$1 AND status='accepted' AND confirmed AND (sender IN ($2,$3) OR recipient IN ($2,$3)) AND abs(extract(epoch from (starts_at-$4::timestamptz)))<3600",
        [id, t.sender, t.recipient, when],
      );
      if (clash.rowCount)
        throw new ConflictException("Session overlaps a confirmed booking");
      const {
        rows: [trade],
      } = await db.query<Trade>(
        "UPDATE skill_trades SET starts_at=$2,proposed_by=$3,confirmed=$4,updated_at=now() WHERE id=$1 RETURNING " +
          fields,
        [id, when, confirm ? t.proposed_by : user, confirm],
      );
      return { trade, kind: confirm ? "confirmed" : "scheduled" };
    });
  }
  propose(user: string, p: Proposal) {
    return this.change(user, async (db) => {
      const {
        rows: [trade],
      } = await db.query<Trade>(
        `
INSERT INTO skill_trades(sender,recipient,offer_id,want_id,offer_title,want_title,note)
SELECT $1::uuid,w.owner::uuid,o.id,w.id,o.title,w.title,$4
FROM skill_listings o,skill_listings w
WHERE o.id=$2 AND w.id=$3 AND o.owner=$1::uuid::text AND o.type='offer' AND w.type='want'
AND w.owner<>o.owner AND w.owner IN (SELECT id FROM trust_accounts)
AND o.status='published' AND w.status='published'
ON CONFLICT DO NOTHING RETURNING ${fields}`,
        [user, p.offerId, p.wantId, p.note ?? ""],
      );
      if (!trade)
        throw new ConflictException("Unavailable or duplicate listing pair");
      return { trade };
    });
  }
  transition(id: string, user: string, action: string) {
    const rule = rules.get(action);
    if (!rule) throw new NotFoundException();
    return this.change(user, async (db) => {
      const current = await this.find(id, user, db);
      const [from, role, status] = rule;
      if (role !== "either" && current[role as "sender" | "recipient"] !== user)
        throw new ForbiddenException();
      if (current.status !== from)
        throw new ConflictException("Invalid transition");
      let point;
      if (current.credit && status === "completed" && user !== current.sender)
        throw new ForbiddenException();
      if (current.credit && status === "accepted") {
        if (
          !(
            await db.query(
              "SELECT id FROM listing_cards WHERE id=$1 AND title=$2 AND owner=$3 AND status='published' AND type='offer'",
              [current.offer_id, current.offer_title, user],
            )
          ).rowCount
        )
          throw new ConflictException();
      } else if (status === "accepted") {
        // The accepting member authorizes their own want location only.
        point = (
          await db.query(
            `SELECT w.latitude,w.longitude FROM skill_listings w,skill_listings o
WHERE w.id=$1 AND o.id=$2 AND w.status='published' AND o.status='published'
AND w.title=$3 AND o.title=$4 AND o.owner IN (SELECT id FROM trust_accounts)
AND w.owner=$5 AND o.owner=$6 FOR SHARE OF w,o`,
            [
              current.want_id,
              current.offer_id,
              current.want_title,
              current.offer_title,
              user,
              current.sender,
            ],
          )
        ).rows[0];
        if (!point)
          throw new ConflictException("Listing changed or unavailable");
      }
      const {
        rows: [trade],
      } = await db.query<Trade>(
        "UPDATE skill_trades SET status=$2,updated_at=clock_timestamp(),lat=$3,lon=$4 WHERE id=$1 RETURNING " +
          fields,
        [id, status, point?.latitude, point?.longitude],
      );
      return { trade };
    });
  }
  async history(id: string, user: string, after?: string) {
    const trade = await this.find(id, user);
    if (!["accepted", "completed", "cancelled"].includes(trade.status))
      throw new ConflictException();
    return (
      await this.db.query(
        "SELECT * FROM skill_messages WHERE trade_id=$1 AND id>$2 ORDER BY id LIMIT 100",
        [id, cursor(after)],
      )
    ).rows;
  }
  send(id: string, user: string, body: unknown) {
    if (
      typeof body !== "string" ||
      !body.trim() ||
      body.includes("\0") ||
      body.length > 2000
    )
      throw new BadRequestException();
    return this.change(user, async (db) => {
      const trade = await this.find(id, user, db);
      if (trade.status !== "accepted")
        throw new ConflictException("Chat closed");
      const {
        rows: [message],
      } = await db.query(
        "INSERT INTO skill_messages(trade_id,sender,body) VALUES($1,$2,$3) RETURNING *",
        [id, user, body.trim()],
      );
      return { trade, message };
    });
  }
  async feed(user: string, after?: string) {
    return (
      await this.db.query(
        "SELECT * FROM skill_notifications WHERE member=$1 AND id>$2 ORDER BY id LIMIT 100",
        [user, cursor(after)],
      )
    ).rows;
  }
  async unread(user: string) {
    return (
      await this.db.query(
        "SELECT count(*)::int AS unread FROM skill_notifications WHERE member=$1 AND read_at IS NULL",
        [user],
      )
    ).rows[0];
  }
  async read(user: string, id: string) {
    const {
      rows: [notice],
    } = await this.db.query(
      "UPDATE skill_notifications SET read_at=coalesce(read_at,now()) WHERE member=$1 AND id=$2 RETURNING *",
      [user, cursor(id)],
    );
    if (!notice) throw new NotFoundException();
    this.emit("read", notice);
    return notice;
  }
}

@Controller("trades")
class TradeController {
  constructor(private trades: Trades) {}
  @Post() propose(@Req() r: Request, @Body() p: Proposal) {
    return this.trades.propose(r.user.id, p);
  }
  @Get() list(@Req() r: Request, @Query("box") box = "all") {
    return this.trades.list(r.user.id, box);
  }
  @Get(":id") detail(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.trades.find(id, r.user.id);
  }
  @Get(":id/messages") history(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("after") after?: string,
  ) {
    return this.trades.history(id, r.user.id, after);
  }
  @Post(":id/messages") send(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() msg: Chat,
  ) {
    return this.trades.send(id, r.user.id, msg.body);
  }
  @Patch(":id/:action") @HttpCode(200) transition(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("action") action: string,
  ) {
    return this.trades.transition(id, r.user.id, action);
  }
}
@Controller("notifications")
class Notifications {
  constructor(private trades: Trades) {}
  @Get() feed(@Req() r: Request, @Query("after") after?: string) {
    return this.trades.feed(r.user.id, after);
  }
  @Get("unread") unread(@Req() r: Request) {
    return this.trades.unread(r.user.id);
  }
  @Patch(":id/read") read(@Req() r: Request, @Param("id") id: string) {
    return this.trades.read(r.user.id, id);
  }
}
@Module({})
export class TradesModule {
  static register(pool: Pool): DynamicModule {
    return {
      module: TradesModule,
      providers: [Trades, { provide: Pool, useValue: pool }],
      controllers: [TradeController, Notifications],
      exports: [Trades],
    };
  }
}
