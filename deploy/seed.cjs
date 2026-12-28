// Optional development fixtures. Never reset or grant access to existing accounts.
const { randomUUID, randomBytes } = require("node:crypto");
const { hash } = require("bcryptjs");
const { database } = require("../dist/src/config");

async function seed() {
  const pass = process.env.DEMO_PASSWORD;
  if (!pass) return;
  const id = process.env.DEMO_ID;
  if (!id || Buffer.byteLength(pass) < 12 || Buffer.byteLength(pass) > 72)
    throw new Error("Set DEMO_ID and a demo password of 12 to 72 bytes");
  const pool = database();
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(418004)");
    if ((await db.query("SELECT 1 FROM skill_users LIMIT 1")).rowCount) {
      await db.query("COMMIT");
      return;
    }
    const peer = randomUUID();
    const members = [
      [id, "local@skillloop.test", pass, "Local Demo"],
      [
        peer,
        "mentor@skillloop.test",
        process.env.MENTOR_PASSWORD || randomBytes(24).toString("hex"),
        "Demo Mentor",
      ],
    ];
    for (const [key, email, password, name] of members) {
      await db.query(
        "INSERT INTO skill_users(id,email,password_hash,display_name,verified_at) VALUES($1,$2,$3,$4,now())",
        [key, email, await hash(password, 12), name],
      );
    }
    for (const [owner, type, title, tag] of [
      [id, "offer", "Build a React dashboard", "react"],
      [id, "want", "Learn Figma prototyping", "figma"],
      [peer, "offer", "Design a clickable Figma prototype", "figma"],
      [peer, "want", "Learn React components", "react"],
    ]) {
      await db.query(
        "INSERT INTO skill_listings(owner,type,title,description,category,tags,status,latitude,longitude) VALUES($1,$2,$3,$4,$5,$6,'published',$7,$8)",
        [
          owner,
          type,
          title,
          title + " in a 45-minute session.",
          tag === "react" ? "Development" : "Design",
          [tag],
          owner === id ? 33.68 : 33.71,
          73.05,
        ],
      );
    }
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
    await pool.end();
  }
}
seed().catch((e) => {
  console.error("Demo initialization failed", e.code || e.message);
  process.exitCode = 1;
});
