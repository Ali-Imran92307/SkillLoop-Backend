import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import { Pool } from "pg";
import { ListingsModule } from "../src/listings.module";
import { mapboxLookup } from "../src/maps";
import { payload, filters } from "../src/validation";

test("reject malformed coordinates, unknown fields and oversized tag filters", () => {
  for (const v of [
    { owner: "someone" },
    { tags: ["x", "X"] },
    { meetup: { lat: 0 } },
    { meetup: { lat: 91, lon: 0 } },
    { type: "other" },
    {},
  ])
    assert.throws(() => payload(v, true));
  for (const q of [
    { tags: "a,b,c,d" },
    { radiusKm: "5" },
    { lat: "0", lon: "181" },
    { limit: "-1" },
  ])
    assert.throws(() => filters(q));
});
test("lookup errors omit addresses and credentials", async () => {
  const lookup = mapboxLookup("secret", async () => {
    throw Error("secret");
  });
  await assert.rejects(lookup("private"), {
    message: "Location lookup unavailable",
  });
});
test("Mapbox limits results, handles empty searches and preserves coordinate order", async () => {
  const feature = {
    properties: { name: "City" },
    geometry: { type: "Point", coordinates: [120, -35] },
  };
  const lookup = mapboxLookup("test", async () =>
    Response.json({ features: Array(7).fill(feature) }),
  );
  assert.deepEqual(
    await lookup("City"),
    Array(5).fill({ label: "City", lat: -35, lon: 120 }),
  );
  assert.deepEqual(
    await mapboxLookup("test", async () => Response.json({ features: [] }))(
      "unknown",
    ),
    [],
  );
});
test("Reject bad responses, invalid coordinates and missing credentials", async () => {
  for (const res of [
    new Response("invalid"),
    Response.json({ features: [] }, { status: 429 }),
    Response.json({
      features: [
        {
          geometry: { type: "Point", coordinates: [5, 100] },
          properties: { name: "Invalid" },
        },
      ],
    }),
  ]) {
    await assert.rejects(mapboxLookup("test", async () => res)("address"), {
      message: "Location lookup unavailable",
    });
  }
  await assert.rejects(
    mapboxLookup("", async () => Response.json({ features: [] }))("address"),
    { message: "Location lookup unavailable" },
  );
});
const connectionString = process.env.TEST_DATABASE_URL;
test("PostgreSQL + NestJS listings", { skip: !connectionString }, async (t) => {
  const schema = "listings_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString });
  const db = new Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  const lookup = mapboxLookup("test", async (url) => {
    const target = new URL(String(url));
    assert.equal(
      target.origin + target.pathname,
      "https://api.mapbox.com/search/geocode/v6/forward",
    );
    assert.equal(target.searchParams.get("q"), "A & B");
    assert.equal(target.searchParams.get("access_token"), "test");
    assert.equal(target.searchParams.get("limit"), "5");
    return Response.json({
      features: [
        {
          properties: { full_address: "Place" },
          geometry: { type: "Point", coordinates: [2, 1] },
        },
      ],
    });
  });
  const app = await NestFactory.create(ListingsModule.register(db, lookup), {
    logger: false,
  });
  t.after(async () => {
    await app.close();
    await db.end();
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  });
  await admin.query("CREATE SCHEMA " + schema);
  await db.query(`CREATE TABLE trust_accounts(id text PRIMARY KEY);
INSERT INTO trust_accounts VALUES ('a'),('b'),('c');
CREATE TABLE trade_meetups(trade_id text,listing_id text,status text,party_a text,party_b text,lat float8,lon float8);`);
  await db.query(readFileSync("../trust/schema.sql", "utf8"));
  await db.query("INSERT INTO skill_scores(member,score) VALUES('a',74)");
  await db.query(readFileSync("schema.sql", "utf8"));
  // Only test fixtures trust this header. The host uses its verified JWT subject.
  app.use((req: any, _: unknown, next: () => void) => {
    req.user = { id: req.headers["x-test"] };
    next();
  });
  app.setGlobalPrefix("api");
  await app.listen(0, "127.0.0.1");
  const base = (await app.getUrl()) + "/api/listings";
  async function call(
    path = "",
    method = "GET",
    user = "",
    body?: unknown,
    status = 200,
  ) {
    const r = await fetch(base + path, {
      method,
      headers: { "x-test": user, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await r.json();
    assert.equal(r.status, status, JSON.stringify(result));
    return result;
  }
  const meetup = { lat: 24.86123456, lon: 67.01234567 };
  const offer = {
    type: "offer",
    category: "Music",
    tags: ["Jazz", "Guitar"],
    title: "Lessons",
    description: "Learn rhythm",
    meetup,
    status: "published",
  };
  const { id } = await call("", "POST", "a", offer, 201);
  const path = "/" + id;
  await t.test("owner writes, validation, drafts and publication", async () => {
    await call("", "POST", "", offer, 401);
    await call("", "POST", "a", { ...offer, tags: ["a", "b", "c", "d"] }, 400);
    await call("", "POST", "a", { ...offer, owner: "b" }, 400);
    await call(path, "PATCH", "b", { title: "changed" }, 403);
    await call(path, "DELETE", "b", undefined, 403);
    await call(path, "PATCH", "a", { status: "draft" });
    await call(path, "GET", "", undefined, 404);
    assert.deepEqual(await call(), []);
    assert.equal((await call("/mine", "GET", "a"))[0].id, id);
    await call(path, "PATCH", "a", {
      title: "Guitar lessons",
      status: "published",
    });
    assert.equal((await call(path)).title, "Guitar lessons");
  });
  const far = await call(
    "",
    "POST",
    "a",
    { ...offer, type: "want", tags: ["Art"], meetup: { lat: 25, lon: 67 } },
    201,
  );
  await call("", "POST", "b", { ...offer, category: "Art", meetup: null }, 201);
  await t.test("filter combinations, trust and matching view", async () => {
    const list = await call(
      "?type=offer&keyword=RHYTHM&category=music&tags=jazz,Guitar",
    );
    assert.deepEqual(
      list.map((r: any) => r.id),
      [id],
    );
    assert.equal(list[0].trust, 74);
    assert.equal((await call("?type=want"))[0].id, far.id);
    assert.deepEqual(await call("?tags=jazz,art"), []);
    const row = (await db.query("SELECT * FROM trust_listings WHERE owner='a'"))
      .rows[0];
    assert.deepEqual(row.want, ["art"]);
    assert.deepEqual(row.have, ["jazz", "guitar"]);
    assert.equal(row.lat, list[0].lat);
  });
  await t.test("nearest-first, radius, pins and public privacy", async () => {
    const origin = "?lat=24.86&lon=67.01&sort=nearest";
    const list = await call(origin);
    assert.equal(list[0].id, id);
    assert.equal(list[1].id, far.id);
    assert.equal(list[2].distanceKm, null);
    assert.ok(list[0].distanceKm < list[1].distanceKm);
    assert.equal((await call(origin + "&radiusKm=1")).length, 1);
    const pins = await call("/pins" + origin);
    assert.equal(pins.length, 2);
    assert.deepEqual(pins[0].position, { lat: list[0].lat, lng: list[0].lon });
    for (const result of [
      list,
      pins,
      await call(path),
      await call("/mine", "GET", "a"),
    ]) {
      for (const n of Object.values(meetup))
        assert.ok(!JSON.stringify(result).includes(String(n)));
    }
  });
  await t.test(
    "exact meetup requires accepted trade, listing and participant",
    async () => {
      const url = path + "/meetup/t";
      await db.query(
        "INSERT INTO trade_meetups VALUES ('t',$1,'pending','a','b',$2,$3)",
        [id, meetup.lat, meetup.lon],
      );
      await call(url, "GET", "b", undefined, 404);
      await db.query("UPDATE trade_meetups SET status='accepted'");
      await call(url, "GET", "", undefined, 401);
      await call(url, "GET", "c", undefined, 404);
      await call("/" + far.id + "/meetup/t", "GET", "b", undefined, 404);
      await call(path, "PATCH", "a", { meetup: null });
      assert.deepEqual(await call(url, "GET", "b"), meetup);
      await db.query("UPDATE trade_meetups SET status='cancelled'");
      await call(url, "GET", "a", undefined, 404);
    },
  );
  await t.test("authenticated lookup, deactivation and deletion", async () => {
    await call("/lookup", "POST", "", { address: "A & B" }, 401);
    assert.deepEqual(
      await call("/lookup", "POST", "b", { address: "A & B" }, 201),
      [{ label: "Place", lat: 1, lon: 2 }],
    );
    await db.query("DELETE FROM trust_accounts WHERE id='b'");
    assert.equal((await call()).length, 2);
    await call(path, "DELETE", "a");
    await call(path, "GET", "", undefined, 404);
  });
});
