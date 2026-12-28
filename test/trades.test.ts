import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { io, Socket } from "socket.io-client";
import { settings } from "../src/config";
import { createApp } from "../src/main";
import { migrate } from "../src/migrate";

const connectionString = process.env.TEST_DATABASE_URL;
test(
  "trade lifecycle and live chat",
  { skip: !connectionString, timeout: 60000 },
  async (t) => {
    const schema = "trade_" + randomUUID().replaceAll("-", "");
    const admin = new Pool({ connectionString });
    const db = new Pool({
      connectionString,
      options: "-c search_path=" + schema,
    });
    const app = await createApp(
      db,
      settings({ JWT_SECRET: randomBytes(32).toString("hex") }),
    );
    const clients: Socket[] = [];
    t.after(async () => {
      clients.forEach((s) => s.disconnect());
      await app.close();
      await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
      await admin.end();
    });
    await admin.query("CREATE SCHEMA " + schema);
    await migrate(db);
    await app.listen(0, "127.0.0.1");
    const url = await app.getUrl();
    async function call(
      token: string,
      path: string,
      status = 200,
      method = "GET",
      body?: unknown,
    ) {
      const r = await fetch(url + "/api/" + path, {
        method,
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, status, method + " " + path);
      if (status !== 204) return r.json();
    }
    async function member(name: string) {
      const credentials = {
        email: name + "@example.org",
        password: "a sample pass",
      };
      await call("", "auth/register", 201, "POST", {
        ...credentials,
        displayName: name,
      });
      return (await call("", "auth/login", 200, "POST", credentials))
        .accessToken as string;
    }
    const a = await member("sender"),
      b = await member("recipient"),
      c = await member("outside");
    const meetup = { lat: 24.81234, lon: 67.00123 };
    const listing = {
      title: "Music",
      description: "Lesson",
      category: "Art",
      tags: ["music"],
      status: "published",
    };
    const offer = await call(a, "listings", 201, "POST", {
      ...listing,
      type: "offer",
    });
    const want = await call(b, "listings", 201, "POST", {
      ...listing,
      type: "want",
      meetup,
    });
    const propose = (token = a, status = 201) =>
      call(token, "trades", status, "POST", {
        offerId: offer.id,
        wantId: want.id,
        note: "Saturday?",
      });
    function client(token: string) {
      const socket = io(url, {
        auth: { token },
        autoConnect: false,
        forceNew: true,
        reconnection: false,
        transports: ["websocket"],
      });
      clients.push(socket);
      return socket;
    }
    function next(s: Socket, event: string): Promise<any> {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("Missing " + event)), 5000);
        s.once(event, (data) => {
          clearTimeout(timer);
          resolve(data);
        });
      });
    }
    async function connect(token: string) {
      const s = client(token),
        ready = next(s, "unread");
      s.connect();
      await ready;
      return s;
    }
    const alice = await connect(a),
      bob = await connect(b),
      outside = await connect(c);
    const leaks: string[] = [];
    outside.onAny((event) => leaks.push(event));
    const action = (token: string, id: string, key: string, status = 200) =>
      call(token, "trades/" + id + "/" + key, status, "PATCH", {});
    await t.test(
      "unverified senders cannot propose or reserve credits",
      async () => {
        const blocked = await propose(a, 403);
        assert.match(blocked.message, /Verify your email/);
        const booking = await call(
          b,
          "community/book/" + offer.id,
          403,
          "POST",
          {},
        );
        assert.equal(booking.message, blocked.message);
        assert.equal((await call(b, "community/home")).balance, 1);
        assert.deepEqual(await call(a, "trades"), []);
        assert.equal(
          (await db.query("SELECT 1 FROM skill_notifications")).rowCount,
          0,
        );
      },
    );
    await db.query(
      "UPDATE skill_users SET verified_at=now() WHERE email IN ('sender@example.org','outside@example.org')",
    );
    await t.test("wrong roles, duplicates, decline and withdraw", async () => {
      await propose(c, 409);
      const notified = next(bob, "notification");
      const first = await propose();
      assert.equal((await notified).kind, "pending");
      await propose(a, 409);
      assert.equal((await call(b, "trades?box=incoming"))[0].id, first.id);
      assert.equal((await call(a, "trades?box=sent"))[0].id, first.id);
      assert.deepEqual(await call(c, "trades"), []);
      await action(a, first.id, "accept", 403);
      await action(b, first.id, "withdraw", 403);
      await action(c, first.id, "accept", 404);
      await action(a, first.id, "complete", 409);
      await action(b, first.id, "decline");
      await action(b, first.id, "accept", 409);
      await action(a, (await propose()).id, "withdraw");
      assert.equal((await call(a, "trades?box=history")).length, 2);
    });
    await t.test("competing transitions have exactly one winner", async () => {
      const { id } = await propose();
      const results = await Promise.all(
        ["accept", "decline"].map((key) =>
          fetch(url + "/api/trades/" + id + "/" + key, {
            method: "PATCH",
            headers: { authorization: "Bearer " + b },
          }),
        ),
      );
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      if ((await call(b, "trades/" + id)).status === "accepted")
        await action(a, id, "cancel");
    });
    const { id } = await propose(),
      path = "trades/" + id,
      location = "listings/" + want.id + "/meetup/" + id;
    const join = (s: Socket, after = "0") =>
      s.timeout(5000).emitWithAck("join", { tradeId: id, after });
    await t.test(
      "JWT, participation and acceptance gate rooms and coordinates",
      async () => {
        const bad = client("bad"),
          failed = next(bad, "connect_error");
        bad.connect();
        assert.equal((await failed).message, "Unauthorized");
        await call(a, location, 404);
        await call(a, path + "/messages", 409);
        await call(b, path + "/messages", 409, "POST", { body: "too early" });
        assert.equal((await join(alice)).error, 409);
        const changed = next(alice, "trade");
        await action(b, id, "accept");
        assert.equal((await changed).status, "accepted");
        await call(b, "listings/" + want.id, 200, "PATCH", { meetup: null });
        assert.deepEqual(await call(a, location), meetup);
        assert.ok(!JSON.stringify(await call(a, path)).includes("24.81234"));
        await call(c, location, 404);
        await call(c, path, 404);
        await call(c, path + "/messages", 404);
        await call(c, path + "/messages", 404, "POST", { body: "bad" });
        assert.equal((await join(outside)).error, 404);
        assert.equal(
          (
            await outside
              .timeout(5000)
              .emitWithAck("send", { tradeId: id, body: "blocked" })
          ).error,
          404,
        );
        await call(a, path + "/vouch", 409, "POST", {});
      },
    );
    await t.test(
      "REST and socket messages persist, notify and recover after reconnect",
      async () => {
        assert.deepEqual((await join(alice)).history, []);
        await join(bob);
        const incoming = next(bob, "message"),
          notice = next(bob, "notification");
        await call(a, path + "/messages", 400, "POST", { body: "  " });
        const first = await call(a, path + "/messages", 201, "POST", {
          body: "hello",
        });
        assert.deepEqual(await incoming, first);
        const n = await notice;
        assert.equal(n.message_id, first.id);
        const before = (await call(b, "notifications/unread")).unread;
        await call(c, "notifications/" + n.id + "/read", 404, "PATCH");
        await call(b, "notifications/" + n.id + "/read", 200, "PATCH");
        assert.equal(
          (await call(b, "notifications/unread")).unread,
          before - 1,
        );
        bob.disconnect();
        const { message } = await alice
          .timeout(5000)
          .emitWithAck("send", { tradeId: id, body: "offline" });
        const ready = next(bob, "unread");
        bob.connect();
        assert.equal((await ready).unread, before);
        assert.deepEqual((await join(bob, first.id)).history, [message]);
        assert.equal(
          (await call(b, "notifications?after=" + n.id))[0].message_id,
          message.id,
        );
        assert.deepEqual(await call(b, path + "/messages"), [first, message]);
        assert.deepEqual(leaks, []);
      },
    );
    await t.test(
      "completion closes chat and meetup, enables one vouch per participant",
      async () => {
        await action(a, id, "complete");
        await action(b, id, "cancel", 409);
        await call(a, location, 404);
        await call(b, path + "/messages", 409, "POST", { body: "closed" });
        assert.equal((await call(b, path + "/messages")).length, 2);
        await call(a, path + "/vouch", 201, "POST", {});
        await call(a, path + "/vouch", 409, "POST", {});
        await call(b, path + "/vouch", 201, "POST", {});
      },
    );
    await t.test(
      "cancelled trades cannot be completed or vouched, deactivation closes sockets",
      async () => {
        const trade = await propose();
        await action(b, trade.id, "accept");
        await action(b, trade.id, "cancel");
        await action(a, trade.id, "complete", 409);
        await call(b, "trades/" + trade.id + "/vouch", 409, "POST", {});
        const closed = next(bob, "disconnect");
        await call(b, "users/me", 204, "DELETE");
        await closed;
        assert.deepEqual(leaks, []);
      },
    );
  },
);
