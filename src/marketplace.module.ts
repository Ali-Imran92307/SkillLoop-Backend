import { DynamicModule, Module } from "@nestjs/common";
import { Pool } from "pg";
import { ListingsModule } from "../listings/src/listings.module";
import { LocationLookup } from "../listings/src/maps";
import { TrustModule } from "../trust/src/trust.module";

/** The host supplies authentication, the API prefix and pool lifecycle. */
@Module({})
export class MarketplaceModule {
  static register(
    pool: Pool,
    lookup: LocationLookup | null = null,
  ): DynamicModule {
    return {
      module: MarketplaceModule,
      imports: [
        ListingsModule.register(pool, lookup),
        TrustModule.register(pool),
      ],
    };
  }
}
