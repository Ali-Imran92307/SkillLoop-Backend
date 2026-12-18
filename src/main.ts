import "reflect-metadata";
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
import { googleLookup } from "../listings/src/maps";

export async function createApp(
  pool: Pool,
  config: ReturnType<typeof settings>,
) {
  @Module({
    imports: [
      JwtModule.register({
        secret: config.secret,
        signOptions: { issuer, audience, algorithm: "HS256", expiresIn: 3600 },
      }),
      MarketplaceModule.register(
        pool,
        config.mapsKey ? googleLookup(config.mapsKey) : null,
      ),
    ],
    providers: [
      { provide: Pool, useValue: pool },
      { provide: APP_GUARD, useClass: MemberGuard },
    ],
    controllers: [AuthController, UsersController],
  })
  class AppModule {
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
  return app;
}

async function start() {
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
