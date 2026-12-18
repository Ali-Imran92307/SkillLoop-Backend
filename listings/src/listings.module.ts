import { SetMetadata } from "@nestjs/common";
import {
  Body,
  Controller,
  Delete,
  DynamicModule,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { Pool } from "pg";
import { filters, payload, text } from "./validation";
import { LocationLookup } from "./maps";

type Request = { user?: { id?: string } };
const lookupToken = Symbol("lookup");
const card =
  "id,owner,title,description,type,tags,category,status,lat,lon,trust";
@Controller("listings")
export class ListingsController {
  constructor(
    @Inject(Pool) private db: Pool,
    @Inject(lookupToken) private lookup: LocationLookup | null,
  ) {}
  private async member(req: Request) {
    const id = req.user?.id;
    if (
      !id ||
      typeof id !== "string" ||
      !(await this.db.query("SELECT 1 FROM trust_accounts WHERE id=$1", [id]))
        .rowCount
    )
      throw new UnauthorizedException();
    return id;
  }
  @SetMetadata("skillloop.public", true)
  @Get()
  async browse(@Query() query: unknown) {
    const q = filters(query);
    const { rows } = await this.db.query(
      `
WITH results AS (
 SELECT ${card},created_at,
 CASE WHEN lat IS NOT NULL AND $5::float8 IS NOT NULL THEN
  12742*asin(sqrt(least(1,
    sin(radians(lat-$5)/2)^2 + cos(radians(lat))*cos(radians($5))*
    sin(radians(lon-$6::float8)/2)^2))) END AS km
 FROM listing_cards WHERE status='published'
 AND ($1::text IS NULL OR type=$1)
 AND ($2::text IS NULL OR strpos(lower(concat_ws(' ',title,description,category,array_to_string(tags,' '))),lower($2))>0)
 AND ($3::text IS NULL OR lower(category)=lower($3))
 AND tags @> $4::text[]
)
SELECT ${card},round(km::numeric,2)::float8 AS "distanceKm" FROM results
WHERE ($7::float8 IS NULL OR km<=$7)
ORDER BY CASE WHEN $8::boolean THEN km END NULLS LAST,created_at DESC,id
LIMIT $9 OFFSET $10`,
      [
        q.type,
        q.keyword,
        q.category,
        q.tags,
        q.lat,
        q.lon,
        q.radius,
        q.nearest,
        q.limit,
        q.offset,
      ],
    );
    return rows;
  }
  @SetMetadata("skillloop.public", true)
  @Get("pins")
  async pins(@Query() query: unknown) {
    return (await this.browse(query))
      .filter((r) => r.lat !== null)
      .map(({ id, title, lat, lon }) => ({
        id,
        title,
        position: { lat, lng: lon },
      }));
  }
  @Post("lookup")
  @Header("Cache-Control", "private, no-store")
  async geocode(@Req() req: Request, @Body("address") address: unknown) {
    await this.member(req);
    if (!this.lookup)
      throw new ServiceUnavailableException("Location lookup unavailable");
    return this.lookup(text(address, 250, "address"));
  }
  @Get("mine")
  @Header("Cache-Control", "private, no-store")
  async mine(@Req() req: Request) {
    return (
      await this.db.query(
        "SELECT " +
          card +
          " FROM listing_cards WHERE owner=$1 ORDER BY created_at DESC,id",
        [await this.member(req)],
      )
    ).rows;
  }
  @Get(":id/meetup/:tradeId")
  @Header("Cache-Control", "private, no-store")
  async meetup(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("tradeId") trade: string,
  ) {
    const member = await this.member(req);
    // Only the agreed snapshot may be returned. Later listing edits are private.
    const { rows } = await this.db.query(
      `SELECT lat,lon FROM trade_meetups
 WHERE status='accepted' AND listing_id=$1::uuid::text AND trade_id=$2 AND $3 IN (party_a,party_b)
 AND lat IS NOT NULL AND lon IS NOT NULL`,
      [id, trade, member],
    );
    if (!rows.length) throw new NotFoundException();
    return rows[0];
  }
  @SetMetadata("skillloop.public", true)
  @Get(":id")
  async detail(@Param("id", ParseUUIDPipe) id: string) {
    const { rows } = await this.db.query(
      "SELECT " +
        card +
        " FROM listing_cards WHERE status='published' AND id=$1::uuid::text",
      [id],
    );
    if (!rows.length) throw new NotFoundException();
    return rows[0];
  }
  @Post()
  async create(@Req() req: Request, @Body() body: unknown) {
    const owner = await this.member(req);
    const values = { owner, ...payload(body) };
    // Keys come exclusively from the validation whitelist.
    const columns = Object.keys(values);
    const { rows } = await this.db.query(
      `INSERT INTO skill_listings (${columns.join(",")}) VALUES (${columns.map((_, i) => "$" + (i + 1)).join(",")}) RETURNING id,status`,
      Object.values(values),
    );
    return rows[0];
  }
  @Patch(":id")
  async edit(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const owner = await this.member(req);
    const values = payload(body, true);
    const set = Object.keys(values)
      .map((k, i) => k + "=$" + (i + 3))
      .join(",");
    const { rows } = await this.db.query(
      "UPDATE skill_listings SET " +
        set +
        " WHERE id=$1 AND owner=$2 RETURNING id,status",
      [id, owner, ...Object.values(values)],
    );
    if (!rows.length) throw new ForbiddenException();
    return rows[0];
  }
  @Delete(":id")
  async remove(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    const owner = await this.member(req);
    const { rows } = await this.db.query(
      "DELETE FROM skill_listings WHERE id=$1 AND owner=$2 RETURNING id",
      [id, owner],
    );
    if (!rows.length) throw new ForbiddenException();
    return rows[0];
  }
}
@Module({})
export class ListingsModule {
  static register(
    pool: Pool,
    lookup: LocationLookup | null = null,
  ): DynamicModule {
    return {
      module: ListingsModule,
      controllers: [ListingsController],
      providers: [
        { provide: Pool, useValue: pool },
        { provide: lookupToken, useValue: lookup },
      ],
    };
  }
}
