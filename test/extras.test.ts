import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Pool } from "pg";
import { createApp } from "../src/main";
import { settings } from "../src/config";
import { migrate } from "../src/migrate";
import { issue } from "../src/mail";
import { setTimeout as delay } from "node:timers/promises";
const connectionString = process.env.TEST_DATABASE_URL;
test("Private account actions", { skip: !connectionString }, async (t) => {
  const out = await mkdtemp(join(tmpdir(), "skill-mail-"));
  delete process.env.RESEND_API_KEY;
  Object.assign(process.env, {
    NODE_ENV: "test",
    MAIL_OUTBOX: out,
    APP_ORIGIN: "http://127.0.0.1:3100",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
  });
  const schema = "extras_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString });
  const pool = new Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  const app = await createApp(pool, settings({ JWT_SECRET: randomUUID() }));
  t.after(async () => {
    await app.close();
    await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await admin.end();
    await rm(out, { recursive: true, force: true });
  });
  await admin.query("CREATE SCHEMA " + schema);
  await migrate(pool);
  await app.listen(0, "127.0.0.1");
  const base = (await app.getUrl()) + "/api/";
  const request = async (
    path: string,
    status: number,
    data?: unknown,
    token?: string,
    method = data ? "POST" : "GET",
  ) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(data),
    });
    assert.equal(res.status, status, path);
    return res.json();
  };
  const email = "sample@example.org",
    password = randomUUID();
  const { id } = await request("auth/register", 201, {
    email,
    password,
    displayName: "Sample",
  });
  const { accessToken } = await request("auth/login", 200, { email, password });
  async function token(purpose: string) {
    for (let i = 0; i < 60; i++) {
      const files = (await readdir(out))
        .filter((x) => x.includes(purpose))
        .sort();
      if (files.length) {
        const content = await readFile(join(out, files.at(-1)!), "utf8");
        const key = content.match(/=([a-f0-9]{64})/);
        if (key) return key[1];
      }
      await delay(30);
    }
    throw Error("Missing local mail");
  }
  await t.test(
    "Verification works once and never exposes an address publicly",
    async () => {
      const body = { token: await token("verify"), purpose: "verify" };
      await request("auth/finish", 201, body);
      await request("auth/finish", 400, body);
      assert.equal(
        (await request("auth/status", 200, undefined, accessToken)).verified,
        true,
      );
      assert.equal((await request("users/" + id, 200)).email, undefined);
    },
  );
  await t.test(
    "Reset expiry, one-time use and session invalidation",
    async () => {
      assert.deepEqual(
        await request("auth/forgot", 202, { email: "none@example.org" }),
        await request("auth/forgot", 202, { email }),
      );
      const key = await token("reset");
      await pool.query(
        "UPDATE skill_email_links SET issued=now()-interval '1 hour'",
      );
      const fresh = randomUUID();
      await request("auth/finish", 400, {
        purpose: "reset",
        token: key,
        password: fresh,
      });
      await issue(pool, email, "reset");
      const body = {
        purpose: "reset",
        token: await token("reset"),
        password: fresh,
      };
      await request("auth/finish", 201, body);
      await request("auth/finish", 400, body);
      await request("auth/status", 401, undefined, accessToken);
      await request("auth/login", 401, { email, password });
      await request("auth/login", 200, { email, password: fresh });
    },
  );
  await t.test("Resend sends reset links and retires failed deliveries", async () => {
    const original = global.fetch;
    const previous = process.env.EMAIL_FROM;
    process.env.RESEND_API_KEY = "test-only";
    process.env.EMAIL_FROM = "SkillLoop <mail@example.org>";
    const requests: { url: string; options?: RequestInit }[] = [];
    global.fetch = async (url, options) => {
      requests.push({ url: String(url), options });
      return requests.length === 1
        ? new Response(null, { status: 403 })
        : Response.json({ id: "mock" });
    };
    try {
      await assert.rejects(issue(pool, email, "reset"), /Delivery failed/);
      await issue(pool, email, "reset");
      assert.equal(requests.length, 2);
      const { url, options } = requests[1];
      assert.equal(url, "https://api.resend.com/emails");
      assert.equal(options?.method, "POST");
      assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer test-only");
      const message = JSON.parse(String(options?.body));
      assert.deepEqual(message.to, [email]);
      assert.equal(message.from, process.env.EMAIL_FROM);
      assert.ok(message.text.includes("http://127.0.0.1:3100/access#reset="));
    } finally {
      global.fetch = original;
      delete process.env.RESEND_API_KEY;
      if (previous === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = previous;
    }
  });
  await t.test(
    "OAuth requires verified emails, binds provider IDs and refuses implicit linking",
    async () => {
      const original = global.fetch;
      let verified = false,
        account = email;
      global.fetch = async (url, opts) => {
        const target = String(url);
        if (target.startsWith(base)) return original(url, opts);
        if (target.includes("token"))
          return Response.json({ access_token: "stub" });
        if (target.endsWith("/emails"))
          return Response.json([{ primary: true, verified, email: account }]);
        return Response.json({
          id: 42,
          sub: "subject",
          name: "Demo",
          email: account,
          email_verified: verified,
        });
      };
      try {
        for (const provider of ["google", "github"]) {
          const payload = { provider, code: "mock", verifier: "a".repeat(48) };
          account = email;
          verified = false;
          await request("auth/oauth", 401, payload);
          verified = true;
          await request("auth/oauth", 409, payload);
          account = provider + "@example.org";
          const session = await request("auth/oauth", 201, payload);
          assert.equal(
            (await request("auth/status", 200, undefined, session.accessToken))
              .email,
            account,
          );
          await request("auth/oauth", 201, payload);
        }
      } finally {
        global.fetch = original;
      }
    },
  );
});
