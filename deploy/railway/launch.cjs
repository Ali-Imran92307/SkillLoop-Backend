const { createApp } = require("./dist/src/main"),
  { database, settings } = require("./dist/src/config");
const { spawn, execFileSync } = require("node:child_process"),
  env = process.env;
async function main() {
  env.TRUST_STORE = "postgres";
  if (!env.APP_ORIGIN?.startsWith("https://")) throw Error("Set APP_ORIGIN");
  const pool = database();
  await require("./dist/src/migrate").migrate(pool);
  execFileSync(process.execPath, ["deploy/seed.cjs"], { stdio: "inherit" });
  const refresh = () =>
    require("./dist/trust/src/batch").refresh(
      pool,
      null,
      (env.TRUST_SEEDS || env.DEMO_ID || "").split(",").filter(Boolean),
    );
  await refresh();
  setInterval(
    () => refresh().catch(() => console.error("Trust refresh failed")),
    60000,
  );
  const app = await createApp(pool, settings());
  const limits = new Map();
  setInterval(() => limits.clear(), 60000);
  app.use((req, res, next) => {
    if (req.method === "POST" && /^\/api\/auth\//i.test(req.path)) {
      const key = String(req.headers["x-client-ip"] || "unknown");
      limits.set(key, (limits.get(key) || 0) + 1);
      if (limits.get(key) > 15)
        return res.status(429).json({ message: "Try again later" });
    }
    next();
  });
  await app.listen(3000, "127.0.0.1");
  const web = spawn(process.execPath, ["server.js"], {
    cwd: "/web",
    stdio: "inherit",
    env: {
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      SKILLLOOP_STANDALONE: "1",
      HOSTNAME: "0.0.0.0",
      PORT: env.PORT,
      SKILLLOOP_PUBLIC_ORIGIN: env.APP_ORIGIN,
      SKILLLOOP_API_URL: "http://127.0.0.1:3000/api",
      MAPBOX_PUBLIC_TOKEN: env.MAPBOX_PUBLIC_TOKEN,
    },
  });
  web.on("exit", () => process.exit(1));
  process.on("SIGTERM", () => {
    web.kill();
    app.close().finally(() => process.exit(0));
  });
}
main().catch((e) => {
  console.error("Startup failed", e.code || e.name);
  process.exit(1);
});
