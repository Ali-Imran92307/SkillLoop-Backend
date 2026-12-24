import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { database } from "./config";

export async function migrate(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(418001)");
    for (const path of [
      "src/accounts.sql",
      "trust/schema.sql",
      "listings/schema.sql",
      "src/trades.sql",
      "src/community.sql",
      "src/extras.sql",
    ]) {
      // The standalone listings script has its own transaction wrapper.
      const sql = readFileSync(path, "utf8")
        .replace(/^\s*BEGIN;/i, "")
        .replace(/COMMIT;\s*$/i, "");
      await client.query(sql);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
if (require.main === module) {
  const pool = database();
  migrate(pool)
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
