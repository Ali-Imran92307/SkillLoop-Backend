import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Pool } from "pg";
import neo4j from "neo4j-driver";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { MarketplaceModule } from "../src/marketplace.module";
import { refresh } from "../trust/src/batch";

test(
  "Marketplace HTTP + PostgreSQL with live listings and fixture accounts and trades",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const connectionString = process.env.TEST_DATABASE_URL;
    const schema = "test_" + randomUUID().replaceAll("-", "");
    const admin = new Pool({ connectionString });
    const db = new Pool({
      connectionString,
      options: "-c search_path=" + schema,
    });
    const app = await NestFactory.create(MarketplaceModule.register(db), {
      logger: false,
    });
    t.after(async () => {
      await app.close();
      await db.end();
      await admin.query("DROP SCHEMA " + schema + " CASCADE");
      await admin.end();
    });
    await admin.query("CREATE SCHEMA " + schema);
    await db.query(readFileSync("trust/schema.sql", "utf8"));
    await db.query(`
CREATE TABLE trust_accounts(id text PRIMARY KEY);
INSERT INTO trust_accounts VALUES ('a'),('b'),('c');
CREATE TABLE trust_trades(id text PRIMARY KEY,party_a text,party_b text,completed boolean);
INSERT INTO trust_trades VALUES ('t','a','b',true),('u','a','c',false),('v','a','b',true);
`);
    await db.query(readFileSync("listings/schema.sql", "utf8"));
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

    const write = async (
      user: string,
      path: string,
      method: string,
      body?: unknown,
    ) => {
      const response = await fetch(base + "/api/listings" + path, {
        method,
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, method === "POST" ? 201 : 200);
      return response.json();
    };
    const publish = async (
      owner: string,
      type: string,
      tag: string,
      lon = 0,
      status = "published",
    ) => {
      const result = await write(owner, "", "POST", {
        type,
        title: tag + " class",
        category: "Skills",
        description: "Group lesson",
        tags: [tag],
        meetup: { lat: 0.12345678, lon },
        status,
      });
      return result.id as string;
    };
    const getMatches = async () => {
      const response = await call("matches", "a");
      assert.equal(response.status, 200);
      return response.json();
    };
    const mine = await publish("a", "offer", "JS");
    await publish("a", "offer", "SQL");
    await publish("a", "want", "Art");
    const far = await publish("b", "offer", "Art", 1);
    const want = await publish("b", "want", "JS");
    const near = await publish("c", "offer", "Art", 0.01);
    await publish("c", "want", "JS");
    await publish("b", "offer", "Art", 0, "draft");
    await t.test(
      "matching uses published listings, approximate distance and best reciprocal offer",
      async () => {
        assert.equal((await call("matches", "")).status, 401);
        const results = await getMatches();
        assert.deepEqual(
          results.map((r: any) => r.listing),
          [near, far],
        );
        assert.ok(results[0].distanceKm < results[1].distanceKm);
        assert.equal(results[1].bestOffer, mine);
        assert.equal(results[1].bestOfferTitle, "JS class");
        assert.equal(results[1].listingTitle, "Art class");
        assert.equal(results[1].reciprocal, true);
        assert.equal(results[1].trust, 0);
        assert.ok(!JSON.stringify(results).includes("0.12345678"));
        assert.ok(
          results.every(
            (r: any) => !("lat" in r || "lon" in r || "meetup" in r),
          ),
        );
        await write("b", "/" + want, "PATCH", { status: "draft" });
        assert.equal((await getMatches())[1].reciprocal, false);
        await write("b", "/" + want, "PATCH", { status: "published" });
      },
    );
    await t.test(
      "Neo4j replay updates listing cards, profile and match order",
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

          const ranked = await getMatches();
          assert.equal(ranked[0].listing, far);
          assert.equal(ranked[0].trust, 85);
          const detail = await (await call("listings/" + far, "")).json();
          assert.equal(detail.trust, 85);
          const cards = await (await call("listings?type=offer", "")).json();
          assert.equal(cards.find((r: any) => r.id === far).trust, 85);
        } finally {
          await driver.close();
        }
      },
    );

    await t.test(
      "withdrawal, deactivation and deletion remove stale suggestions",
      async () => {
        await write("b", "/" + far, "PATCH", { status: "draft" });
        assert.deepEqual(
          (await getMatches()).map((r: any) => r.listing),
          [near],
        );
        await write("b", "/" + far, "PATCH", { status: "published" });
        await db.query("DELETE FROM trust_accounts WHERE id='c'");
        assert.deepEqual(
          (await getMatches()).map((r: any) => r.listing),
          [far],
        );
        await write("b", "/" + far, "DELETE");
        assert.deepEqual(await getMatches(), []);
      },
    );
  },
);
