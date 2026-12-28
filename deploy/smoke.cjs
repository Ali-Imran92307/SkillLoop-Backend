// Read-only smoke check, apart from creating and closing a login session.
const assert = require("node:assert/strict");
async function check() {
  const origin = "http://127.0.0.1:" + (process.env.WEB_PORT || 3200);
  let cookie = "";
  async function api(path, body) {
    const response = await fetch(origin + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    assert.ok(response.ok, path + " returned " + response.status);
    if (path === "login")
      cookie = response.headers.get("set-cookie").split(";")[0];
    return response.json();
  }
  assert.ok(Array.isArray(await api("listings?limit=1")));
  if (!process.env.DEMO_PASSWORD) return;
  await api("login", {
    email: "local@skillloop.test",
    password: process.env.DEMO_PASSWORD,
  });
  try {
    assert.equal((await api("auth/status")).verified, true);
    const matches = await api("matches");
    assert.ok(matches.some((m) => m.reciprocal && m.proposal));
    await api("community/graph");
    console.log("Demo login, verification, reciprocal match and Neo4j passed.");
  } finally {
    await api("logout", {});
  }
}
check().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
