import {
  Controller,
  Get,
  Post,
  Delete,
  Inject,
  Req,
  Param,
  ParseUUIDPipe,
  NotFoundException,
} from "@nestjs/common";
import { Pool } from "pg";
type Request = { user: { id: string } };
@Controller("saved")
export class Saved {
  constructor(@Inject(Pool) private db: Pool) {}
  @Get() async list(@Req() r: Request) {
    return (
      await this.db.query(
        "SELECT c.* FROM skill_saved s JOIN listing_cards c ON c.id=s.listing::text WHERE s.member=$1 AND c.status='published' ORDER BY s.created_at DESC",
        [r.user.id],
      )
    ).rows;
  }
  @Post(":id") async add(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    const result = await this.db.query(
      "INSERT INTO skill_saved(member,listing) SELECT $1,id::uuid FROM listing_cards WHERE id=$2 AND status='published' ON CONFLICT(member,listing) DO UPDATE SET listing=excluded.listing",
      [r.user.id, id],
    );
    if (!result.rowCount) throw new NotFoundException();
    return { saved: true };
  }
  @Delete(":id") async remove(
    @Req() r: Request,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.db.query(
      "DELETE FROM skill_saved WHERE member=$1 AND listing=$2",
      [r.user.id, id],
    );
    return { saved: false };
  }
}
