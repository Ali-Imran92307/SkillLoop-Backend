import "reflect-metadata";
import { createApp } from "../src/main";
import { Pool } from "pg";
import neo4j from "neo4j-driver";
import { migrate } from "../src/migrate";
import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { settings } from "../src/config";
import { refresh } from "../trust/src/batch";

test(
  "Marketplace HTTP + PostgreSQL with live listings and JWT accounts and trades",
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const connectionString = process.env.TEST_DATABASE_URL;
    const schema = "test_" + randomUUID().replaceAll("-", "");
    const admin = new Pool({ connectionString });
    const db = new Pool({
      connectionString,
      options: "-c search_path=" + schema,
    });

    const app = await createApp(db, settings({ JWT_SECRET: randomUUID() }));
    t.after(async () => {
      await app.close();
      await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
      await admin.end();
    });
    await admin.query("CREATE SCHEMA " + schema);
    await migrate(db);
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const tokens = new Map<string, string>();
    const call = (path: string, user: string, method = "GET", body?: unknown) =>
      fetch(base + "/api/" + path, {
        method,
        headers: {
          "content-type": "application/json",
          ...(user
            ? { authorization: "Bearer " + (tokens.get(user) ?? "invalid") }
            : {}),
        },
        body: JSON.stringify(body),
      });
    async function request(
      path: string,
      user: string,
      method = "GET",
      body?: unknown,
      status = method === "POST" ? 201 : 200,
    ) {
      const response = await call(path, user, method, body);
      assert.equal(response.status, status, method + " " + path);
      if (status !== 204) return response.json();
    }
    async function member(name: string): Promise<string> {
      const credentials = {
        email: name + "@example.org",
        password: randomUUID(),
      };
      const { id } = await request("auth/register", "", "POST", {
        ...credentials,
        displayName: name,
      });
      const { accessToken } = await request(
        "auth/login",
        "",
        "POST",
        credentials,
        200,
      );
      tokens.set(name, accessToken);
      await db.query("UPDATE skill_users SET verified_at=now() WHERE id=$1", [
        id,
      ]);
      return id;
    }
    const a = await member("a"),
      b = await member("b"),
      c = await member("c");
    const write = (
      user: string,
      path: string,
      method: string,
      body?: unknown,
    ) => request("listings" + path, user, method, body);
    const vouch = (user: string, id: string) =>
      call("trades/" + id + "/vouch", user, "POST");
    const trade = async (
      sender: string,
      recipient: string,
      proposal: { offerId: string; wantId: string },
    ) => {
      const { id } = await request("trades", sender, "POST", proposal);
      await request("trades/" + id + "/accept", recipient, "PATCH");
      assert.equal((await vouch(sender, id)).status, 409);
      await request("trades/" + id + "/complete", sender, "PATCH");
      return id as string;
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
    const myWant = await publish("a", "want", "Art");
    const far = await publish("b", "offer", "Art", 1);
    const want = await publish("b", "want", "JS");
    const near = await publish("c", "offer", "Art", 0.01);
    const nearWant = await publish("c", "want", "JS");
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
        assert.deepEqual(results[1].proposal, { offerId: mine, wantId: want });
        assert.deepEqual(results[0].proposal, {
          offerId: mine,
          wantId: nearWant,
        });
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
        assert.equal((await getMatches())[1].proposal, null);
        await write("b", "/" + want, "PATCH", { status: "published" });
      },
    );

    await t.test(
      "match to completed trade, participant checks and concurrent vouch deduplication",
      async () => {
        const suggestion = (await getMatches()).find(
          (r: any) => r.partner === b,
        );
        const first = await trade("a", "b", suggestion.proposal);
        assert.equal((await vouch("", first)).status, 401);
        assert.equal((await vouch("inactive", first)).status, 401);
        assert.equal((await vouch("a", randomUUID())).status, 404);
        assert.equal((await vouch("c", first)).status, 403);
        const results = await Promise.all([
          vouch("a", first),
          vouch("a", first),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
        assert.equal((await vouch("b", first)).status, 201);
        const second = await trade("a", "b", suggestion.proposal);
        assert.equal((await vouch("a", second)).status, 201);
        const profile = await request("trust/" + b, "a");
        assert.deepEqual(profile.path, [a, b]);
        assert.deepEqual(profile.directVouchers, [{ giver: a, weight: 2 }]);
        assert.equal(profile.completedTrades, 2);
        assert.equal(profile.explanation.incomingWeight, 2);
        assert.equal(profile.explanation.uniqueVouchers, 1);
        assert.equal((await request("trust/" + b, "c")).path, null);
      },
    );
    const x = await member("x"),
      y = await member("y");
    await t.test(
      "isolated reciprocal vouches are disconnected from the seed",
      async () => {
        const offerId = await publish("x", "offer", "Writing");
        const wantId = await publish("y", "want", "Writing");
        const ring = await trade("x", "y", { offerId, wantId });
        assert.equal((await vouch("x", ring)).status, 201);
        assert.equal((await vouch("y", ring)).status, 201);
        assert.deepEqual((await request("trust/" + x, "y")).path, [y, x]);
        assert.equal((await request("trust/" + x, "a")).path, null);
      },
    );
    await t.test(
      "PostgreSQL graph and trust refresh without Neo4j",
      async (ctx) => {
        const old = process.env.TRUST_STORE;
        process.env.TRUST_STORE = "postgres";
        ctx.after(() => {
          if (old === undefined) delete process.env.TRUST_STORE;
          else process.env.TRUST_STORE = old;
        });
        await refresh(db, null, [a]);
        const graph = await request("community/graph", "a");
        assert.ok(
          graph.edges.some(
            (e: { a: string; b: string; weight: number }) =>
              e.a === a && e.b === b && e.weight === 2,
          ),
        );
        assert.ok((await request("trust/" + b, "a")).score > 0);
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
          await refresh(db, driver, [a]);
          await refresh(db, driver, [a]);
          const result = await driver.executeQuery(
            "MATCH (:SkillLoopTrustMember {id:$a})-[r:VOUCHES]->(:SkillLoopTrustMember {id:$b}) RETURN r.weight AS w",
            { a, b },
          );
          assert.equal(result.records.length, 1);
          if (process.env.NEO4J_URI === process.env.TEST_NEO4J_URI) {
            const graph = await request("community/graph", "a");
            assert.ok(
              graph.edges.some(
                (edge: any) =>
                  edge.a === a && edge.b === b && edge.weight === 2,
              ),
            );
          }
          assert.equal(result.records[0].get("w").toNumber(), 2);
          assert.equal((await request("trust/" + b, "a")).score, 85);
          assert.equal((await request("users/" + b, "")).trust, 85);
          for (const subject of [x, y]) {
            const profile = await request("trust/" + subject, "a");
            assert.ok(profile.computedAt);
            assert.equal(profile.score, 0);
          }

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
      "live multi-hop paths respect direction and exclude deactivated members",
      async () => {
        const id = await trade("c", "a", { offerId: near, wantId: myWant });
        assert.equal((await vouch("c", id)).status, 201);
        assert.deepEqual((await request("trust/" + b, "c")).path, [c, a, b]);
        assert.equal((await request("trust/" + c, "b")).path, null);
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
        await request("users/me", "c", "DELETE", undefined, 204);
        assert.equal((await call("trust/" + b, "c")).status, 401);
        assert.equal((await call("trust/" + c, "a")).status, 404);
        assert.deepEqual((await request("trust/" + a, "b")).directVouchers, [
          { giver: b, weight: 1 },
        ]);
        assert.deepEqual(
          (await getMatches()).map((r: any) => r.listing),
          [far],
        );
        await write("b", "/" + far, "DELETE");
        assert.deepEqual(await getMatches(), []);
      },
    );
    await t.test(
      "Credit race, calendar, reviews, ML suggestions, badges and moderation",
      async () => {
        const offer = await publish("b", "offer", "Photography");
        const alt = await publish("b", "offer", "Camera");
        const post = (
          path: string,
          user: string,
          body: unknown = {},
          status = 201,
        ) => request("community/" + path, user, "POST", body, status);
        const home = (user: string) => request("community/home", user);
        await post("profile", "a", {
          photo: "",
          interests: "portrait lighting",
          experience: "Beginner",
          credentials: "",
          portfolio: "https://example.org",
        });
        assert.ok(
          (await request("community/suggestions", "a")).some(
            (x: any) => x.id === offer,
          ),
        );
        await post("book/" + offer, "b", {}, 409);
        const race = await Promise.all(
          [offer, alt].map((x) => call("community/book/" + x, "a", "POST", {})),
        );
        assert.deepEqual(race.map((x) => x.status).sort(), [201, 409]);
        const first = await race.find((x) => x.status === 201)!.json();
        await request("trades/" + first.id + "/withdraw", "a", "PATCH");
        assert.equal((await home("a")).balance, 1);
        const { id } = await post("book/" + offer, "a");
        assert.equal((await home("a")).balance, 0);
        const action = (name: string, user: string, status = 200) =>
          request(
            "trades/" + id + "/" + name,
            user,
            "PATCH",
            undefined,
            status,
          );
        await action("accept", "b");
        const when = new Date(Date.now() + 3600000).toISOString();
        await post("schedule/" + id, "a", { when, confirm: false });
        await post("schedule/" + id, "a", { when, confirm: true }, 409);
        assert.equal(
          (await post("schedule/" + id, "b", { when, confirm: true }))
            .confirmed,
          true,
        );
        const other = await post("book/" + mine, "b");
        await request("trades/" + other.id + "/accept", "a", "PATCH");
        await post("schedule/" + other.id, "a", { when, confirm: false }, 409);
        await request("trades/" + other.id + "/cancel", "b", "PATCH");
        const review = { stars: 5, feedback: "A useful lesson" };
        await post("review/" + id, "a", review, 409);
        await action("complete", "b", 403);
        await action("complete", "a");
        assert.equal((await home("b")).balance, 2);
        await post("review/" + id, "a", review);
        await post("review/" + id, "a", review, 409);
        await post("review/" + id, "x", review, 409);
        const p = await request("community/profile/" + b, "");
        assert.equal(p.reviews[0].stars, 5);
        assert.ok(
          p.badges.find((x: any) => x.title === "Five-star feedback").count,
        );
        const old = process.env.ADMIN_IDS;
        try {
          process.env.ADMIN_IDS = a;
          await request("community/admin", "b", "GET", undefined, 403);
          await post("report/" + b, "a", { reason: "Test report" });
          const admin = await request("community/admin", "a");
          await post("admin/" + admin.reports[0].id, "a", {
            action: "resolve",
          });
          await post("admin/" + offer, "a", { action: "unpublish" });
          await post("admin/" + b, "a", { action: "suspend" });
          assert.equal((await call("community/home", "b")).status, 401);
          await post("admin/" + b, "a", { action: "restore" });
          assert.equal((await home("b")).balance, 2);
        } finally {
          if (old === undefined) delete process.env.ADMIN_IDS;
          else process.env.ADMIN_IDS = old;
        }
      },
    );
  },
);
