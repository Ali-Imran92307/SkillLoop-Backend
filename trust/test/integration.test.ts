import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Pool } from "pg";
import neo4j from "neo4j-driver";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { TrustModule } from "../src/trust.module";
import { refresh } from "../src/batch";

test(
  "HTTP + PostgreSQL account, listing and trade contracts",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const connectionString = process.env.TEST_DATABASE_URL;
    const schema = "test_" + randomUUID().replaceAll("-", "");
    const admin = new Pool({ connectionString });
    const db = new Pool({
      connectionString,
      options: "-c search_path=" + schema,
    });
    const app = await NestFactory.create(TrustModule.register(db), {
      logger: false,
    });
    t.after(async () => {
      await app.close();
      await db.end();
      await admin.query("DROP SCHEMA " + schema + " CASCADE");
      await admin.end();
    });
    await admin.query("CREATE SCHEMA " + schema);
    await db.query(readFileSync("schema.sql", "utf8"));
    await db.query(`
CREATE TABLE trust_accounts(id text PRIMARY KEY);
INSERT INTO trust_accounts VALUES ('a'),('b'),('c');
CREATE TABLE trust_trades(id text PRIMARY KEY,party_a text,party_b text,completed boolean);
INSERT INTO trust_trades VALUES ('t','a','b',true),('u','a','c',false),('v','a','b',true);
CREATE TABLE trust_listings(id text,owner text,have text[],want text[],lat float8,lon float8);
INSERT INTO trust_listings VALUES ('1','a','{js}','{art}',0,0),('2','b','{art}','{js}',0,0),('3','inactive','{art}','{js}',0,0);`);
    // Test-only substitute for the host JWT guard.
    app.use((req: any, _: unknown, next: () => void) => {
      req.user = { id: req.headers["x-test-user"] };
      next();
    });
    app.setGlobalPrefix("api");
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const call = (path: string, user: string, method = "GET") =>
      fetch(base + "/api/" + path, {
        method,
        headers: { "x-test-user": user },
      });
    const vouch = (user: string, id = "t") =>
      call("trades/" + id + "/vouch", user, "POST");
    assert.equal((await vouch("")).status, 401);
    assert.equal((await vouch("inactive")).status, 401);
    assert.equal((await vouch("a", "missing")).status, 404);
    assert.equal((await vouch("c")).status, 403);
    assert.equal((await vouch("a", "u")).status, 409);
    const results = await Promise.all([vouch("a"), vouch("a")]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await vouch("b")).status, 201);
    assert.equal((await vouch("a", "v")).status, 201);
    const profile = await (await call("trust/b", "a")).json();
    assert.deepEqual(profile.path, ["a", "b"]);
    assert.deepEqual(profile.directVouchers, [{ giver: "a", weight: 2 }]);
    assert.equal(profile.completedTrades, 2);
    assert.equal((await (await call("trust/b", "c")).json()).path, null);
    const suggestions = await (await call("matches", "a")).json();
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].bestOffer, "1");
    assert.equal(suggestions[0].listing, "2");
    assert.ok(!("lat" in suggestions[0]));
    await t.test(
      "Neo4j replay and score cache",
      { skip: !process.env.TEST_NEO4J_URI },
      async () => {
        const driver = neo4j.driver(
          process.env.TEST_NEO4J_URI!,
          process.env.TEST_NEO4J_PASSWORD
            ? neo4j.auth.basic("neo4j", process.env.TEST_NEO4J_PASSWORD)
            : undefined,
        );
        try {
          await refresh(db, driver, ["a"]);
          await refresh(db, driver, ["a"]);
          const result = await driver.executeQuery(
            "MATCH (:SkillLoopTrustMember {id:'a'})-[r:VOUCHES]->(:SkillLoopTrustMember {id:'b'}) RETURN r.weight AS w",
          );
          assert.equal(result.records.length, 1);
          assert.equal(result.records[0].get("w").toNumber(), 2);
          assert.equal((await (await call("trust/b", "a")).json()).score, 85);
          assert.equal(
            (await (await call("matches", "a")).json())[0].trust,
            85,
          );
        } finally {
          await driver.close();
        }
      },
    );
  },
);
