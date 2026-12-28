import "reflect-metadata";
import neo4j from "neo4j-driver";
import { refresh } from "../trust/src/batch";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { JwtService } from "@nestjs/jwt";
import { settings } from "../src/config";
import { checkPassword, issuer, audience } from "../src/accounts";
import { createApp } from "../src/main";
import { migrate } from "../src/migrate";

test("reject missing signing key and invalid port", () => {
  assert.throws(() => settings({}));
  assert.throws(() => settings({ JWT_SECRET: "a".repeat(32), PORT: "0" }));
});
test("bcrypt input limit uses bytes", () => {
  assert.doesNotThrow(() => checkPassword("é".repeat(36)));
  assert.throws(() => checkPassword("é".repeat(37)));
});
const connectionString = process.env.TEST_DATABASE_URL;
test("account HTTP lifecycle", { skip: !connectionString }, async (t) => {
  const schema = "account_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString });
  const db = new Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  const config = settings({ JWT_SECRET: randomBytes(32).toString("hex") });
  const app = await createApp(db, config);
  t.after(async () => {
    await app.close();
    await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await admin.end();
  });
  await admin.query("CREATE SCHEMA " + schema);
  await migrate(db);
  await migrate(db);
  await app.listen(0, "127.0.0.1");
  const url = (await app.getUrl()) + "/api/";
  async function call(
    path: string,
    status: number,
    method = "GET",
    body?: unknown,
    token?: string,
  ) {
    const response = await fetch(url + path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-test-user": "spoof",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status, method + " " + path);
    if (status !== 204) return response.json();
  }
  const login = { email: "Member@example.org", password: "test-words-123" };
  const user = { ...login, displayName: "Member", bio: "a".repeat(160) };
  await t.test("invalid inputs and extra fields fail", async () => {
    for (const bad of [
      { email: "bad" },
      { password: "a".repeat(9) },
      { bio: "a".repeat(161) },
      { bio: null },
      { displayName: "  " },
      { admin: true },
      { password: "é".repeat(37) },
    ])
      await call("auth/register", 400, "POST", { ...user, ...bad });
  });
  const a = await call("auth/register", 201, "POST", user);
  const other = { ...login, email: "other@example.org" };
  const b = await call("auth/register", 201, "POST", {
    ...other,
    displayName: "Other",
  });
  await t.test(
    "case-insensitive uniqueness, hashed passwords and invalid credentials",
    async () => {
      await call("auth/register", 409, "POST", {
        ...user,
        email: " member@example.org ",
      });
      const { rows } = await db.query(
        "SELECT password_hash FROM skill_users WHERE id=$1",
        [a.id],
      );
      assert.match(rows[0].password_hash, /^\$2[aby]\$12\$/);
      await call("auth/login", 401, "POST", {
        ...login,
        password: "wrong-password",
      });
    },
  );
  const token = (await call("auth/login", 200, "POST", login)).accessToken;
  const otherToken = (await call("auth/login", 200, "POST", other)).accessToken;
  await t.test(
    "check signed subject, reject forged and expired JWTs",
    async () => {
      const jwt = new JwtService({ secret: config.secret });
      assert.equal(jwt.verify(token, { issuer, audience }).sub, a.id);
      for (const bad of [
        undefined,
        token + "x",
        jwt.sign({ sub: a.id }, { issuer, audience, expiresIn: -1 }),
        jwt.sign(
          { sub: a.id },
          { issuer, audience, secret: "wrong", expiresIn: 60 },
        ),
      ]) {
        await call("users/me", 401, "PATCH", { bio: "x" }, bad);
      }
      await call("matches", 401);
      await call("listings/mine", 401);
      await call("trades/t/vouch", 401, "POST");
    },
  );
  await t.test("only the JWT owner can edit their profile", async () => {
    await call("users/me", 400, "PATCH", { id: b.id, bio: "bad" }, token);
    await call("users/me", 400, "PATCH", {}, token);
    await call("users/me", 400, "PATCH", { bio: "a".repeat(161) }, token);
    await call("users/" + b.id, 404, "PATCH", { bio: "bad" }, token);
    await call(
      "users/me",
      200,
      "PATCH",
      { displayName: "New", bio: "Music" },
      token,
    );
    assert.equal((await call("users/" + b.id, 200)).bio, "");
  });
  const listing = {
    type: "offer",
    title: "Art",
    category: "Design",
    description: "Lesson",
    tags: ["art"],
    meetup: { lat: 24.812345, lon: 67.123456 },
    status: "published",
  };
  const { id } = await call("listings", 201, "POST", listing, token);
  await call("listings", 201, "POST", { ...listing, status: "draft" }, token);
  await call(
    "listings",
    201,
    "POST",
    { ...listing, title: "Coding", tags: ["code"] },
    otherToken,
  );
  const want = await call(
    "listings",
    201,
    "POST",
    { ...listing, type: "want" },
    otherToken,
  );
  await t.test(
    "profile exposes only public fields, published cards and trade counts",
    async () => {
      const path = "users/" + a.id;
      const p = await call(path, 200);
      assert.deepEqual(p, {
        id: a.id,
        displayName: "New",
        bio: "Music",
        trust: 0,
        completedTrades: 0,
        totalTrades: 0,
        listings: [
          {
            id,
            title: "Art",
            category: "Design",
            tags: ["art"],
            type: "offer",
          },
        ],
      });
      await call(
        "listings/" + id,
        403,
        "PATCH",
        { title: "other" },
        otherToken,
      );
      const proposal = { offerId: id, wantId: want.id };
      await db.query("UPDATE skill_users SET verified_at=now() WHERE id=$1", [
        a.id,
      ]);
      const trade = await call("trades", 201, "POST", proposal, token);
      await call(
        "trades/" + trade.id + "/accept",
        200,
        "PATCH",
        {},
        otherToken,
      );
      await call("trades/" + trade.id + "/complete", 200, "PATCH", {}, token);
      await call("trades", 201, "POST", proposal, token);
      await migrate(db);
      const updated = await call(path, 200);
      assert.equal(updated.totalTrades, 2);
      assert.equal(updated.completedTrades, 1);
      assert.equal(
        (await call("matches", 200, "GET", undefined, otherToken))[0].partner,
        a.id,
      );
      await call("trades/" + trade.id + "/vouch", 201, "POST", {}, otherToken);
      assert.deepEqual(
        (await call("trust/" + a.id, 200, "GET", undefined, otherToken)).path,
        [b.id, a.id],
      );
    },
  );
  await t.test(
    "completed trade vouch reaches Neo4j, profile and listing",
    { skip: !process.env.TEST_NEO4J_URI },
    async () => {
      const driver = neo4j.driver(
        process.env.TEST_NEO4J_URI!,
        process.env.TEST_NEO4J_PASSWORD
          ? neo4j.auth.basic("neo4j", process.env.TEST_NEO4J_PASSWORD)
          : undefined,
      );
      try {
        await refresh(db, driver, [b.id]);
        const graph = await driver.executeQuery(
          "MATCH (:SkillLoopTrustMember {id:$giver})-[r:VOUCHES]->(:SkillLoopTrustMember {id:$recipient}) RETURN r.weight AS weight",
          { giver: b.id, recipient: a.id },
        );
        assert.equal(graph.records.length, 1);
        const score = (await call("users/" + a.id, 200)).trust;
        assert.ok(score > 0);
        assert.equal((await call("listings/" + id, 200)).trust, score);
      } finally {
        await driver.close();
      }
    },
  );
  await t.test(
    "deactivation revokes login and existing JWTs and hides all listings",
    async () => {
      await call("users/me", 204, "DELETE", undefined, token);
      await call("users/" + a.id, 404);
      await call("auth/login", 401, "POST", login);
      await call("listings/mine", 401, "GET", undefined, token);
      await call("listings/" + id, 404);
      assert.deepEqual(
        await call("matches", 200, "GET", undefined, otherToken),
        [],
      );
      assert.ok(
        (await call("listings", 200)).every((row: any) => row.owner !== a.id),
      );
    },
  );
});
