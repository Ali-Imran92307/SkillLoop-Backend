import { Pool } from "pg";
import neo4j, { Driver } from "neo4j-driver";
import { pageRank, Edge } from "./graph";
import { edgesSql } from "./trust.module";

export async function refresh(
  db: Pool,
  driver: Driver | null,
  seeds: string[],
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(418004)");
    const { rows: active } = await client.query(
      "SELECT id FROM trust_accounts WHERE id=ANY($1::text[])",
      [seeds],
    );
    const { rows: edges } = await client.query<Edge>(edgesSql);
    const scores = pageRank(
      active.map((a) => a.id),
      edges,
    );
    // This label is reserved for the rebuildable projection. A retry repairs
    // divergence if the SQL commit fails after the graph transaction commits.
    if (driver) {
      const session = driver.session();
      try {
        await session.executeWrite(async (tx) => {
          await tx.run("MATCH (n:SkillLoopTrustMember) DETACH DELETE n");
          await tx.run(
            "UNWIND $scores AS s CREATE (:SkillLoopTrustMember {id:s.member, score:toInteger(s.score)})",
            { scores },
          );
          await tx.run(
            `UNWIND $edges AS e
MATCH (a:SkillLoopTrustMember {id:e.giver}), (b:SkillLoopTrustMember {id:e.recipient})
CREATE (a)-[:VOUCHES {weight:toInteger(e.weight)}]->(b)`,
            { edges },
          );
        });
      } finally {
        await session.close();
      }
    }
    await client.query("DELETE FROM skill_scores");
    await client.query(
      "INSERT INTO skill_scores(member,score) SELECT member,score FROM jsonb_to_recordset($1::jsonb) AS s(member text,score int)",
      [JSON.stringify(scores)],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
function required(key: string) {
  const value = process.env[key];
  if (!value) throw new Error("Missing " + key);
  return value;
}
async function main() {
  const db = new Pool({ connectionString: required("DATABASE_URL") });
  const driver = neo4j.driver(
    required("NEO4J_URI"),
    neo4j.auth.basic(required("NEO4J_USER"), required("NEO4J_PASSWORD")),
  );
  try {
    await refresh(
      db,
      driver,
      required("TRUST_SEEDS")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  } finally {
    await Promise.all([db.end(), driver.close()]);
  }
}
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
