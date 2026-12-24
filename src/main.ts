import "reflect-metadata";
import { Access } from "./access";
import { Saved } from "./saved";
import { Community } from "./community";
import { existsSync } from "node:fs";
import { TradesModule } from "./trades";
import { attachChat } from "./realtime";
import { Module, ValidationPipe } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { Pool } from "pg";
import {
  AuthController,
  UsersController,
  MemberGuard,
  issuer,
  audience,
} from "./accounts";
import { database, settings } from "./config";
import { MarketplaceModule } from "./marketplace.module";
import { mapboxLookup } from "../listings/src/maps";

export async function createApp(
  pool: Pool,
  config: ReturnType<typeof settings>,
) {
  let sockets: ReturnType<typeof attachChat>;
  @Module({
    imports: [
      JwtModule.register({
        secret: config.secret,
        signOptions: { issuer, audience, algorithm: "HS256", expiresIn: 3600 },
      }),
      TradesModule.register(pool),
      MarketplaceModule.register(
        pool,
        config.mapboxToken ? mapboxLookup(config.mapboxToken) : null,
      ),
    ],
    providers: [
      { provide: Pool, useValue: pool },
      MemberGuard,
      { provide: APP_GUARD, useExisting: MemberGuard },
    ],
    controllers: [Access, Saved, AuthController, UsersController, Community],
  })
  class AppModule {
    beforeApplicationShutdown() {
      sockets.disconnectSockets(true);
      sockets.engine.close();
    }
    async onApplicationShutdown() {
      await pool.end();
    }
  }
  const app = await NestFactory.create(AppModule, {
    abortOnError: false,
    logger: ["error", "warn"],
  });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      validationError: { target: false, value: false },
    }),
  );
  sockets = attachChat(app);
  return app;
}

async function start() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const config = settings(),
    pool = database();
  try {
    await pool.query("SELECT 1 FROM trust_accounts LIMIT 1");
    const app = await createApp(pool, config);
    app.enableShutdownHooks();
    await app.listen(config.port);
    console.log("SkillLoop API listening on port " + config.port);
  } catch (error) {
    await pool.end();
    throw error;
  }
}
if (require.main === module)
  start().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
