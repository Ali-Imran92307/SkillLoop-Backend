# SkillLoop trust and matching (SKILL-4)

This NestJS module plugs into the host app. It has no independent public server.
Run `npm ci` and `npm run build -w trust` at the repository root with Node 20.20+.
Apply `schema.sql` to PostgreSQL using the app migration process. Import
`TrustModule.register(pool)` from `./src/trust.module` in the host's imports,
passing a shared pg Pool. The host owns pool shutdown, sets the global
prefix to `api` and must authenticate all three routes with its JWT guard,
setting `req.user.id` to the verified member ID as a string. Never populate
this from an unverified header. The test middleware is for fixtures only.

## Integration contracts

The listings migration supplies trust_listings. The host supplies the
account and trade views. Cast identifiers to text.

| View | Required columns and semantics |
| --- | --- |
| trust_accounts | id text, one row per active member |
| trust_trades | id text unique, party_a text, party_b text, completed boolean. Completed trades and participants are immutable. |
| trust_listings | id text unique, owner text, title text, score integer, have text[], want text[], lat and lon double precision. Only visible active listings. Use approximate public area centers or null, never private coordinates. Combine a member's tags into the applicable arrays for each possible offer. |

The account suite uses real accounts, JWTs and listings with sample trades. The graph suite isolates ranking with fixture identities.
Review visibility rules with the host before deployment. Direct voucher IDs
and intermediate active member IDs are visible to signed-in members.

## HTTP API

- `POST /api/trades/:id/vouch` takes no body. The server selects the other
  participant and assigns unit weight. Returns 201 with trade_id, giver,
  recipient, weight and created_at. Returns 403 for an outsider, 404 for
  an unknown trade and 409 for an incomplete trade, unavailable partner
  or repeat vouch. The primary key arbitrates concurrent writes.
- `GET /api/trust/:userId` returns score (0–100), computedAt, completedTrades,
  directVouchers with giver and aggregated weight, explanation and path.
  The path is an ordered array from viewer to subject or null when unreachable.
  Unknown or inactive subjects return 404. Vouches and paths use live SQL.
- `GET /api/matches` returns one suggestion per partner, including listing,
  bestOffer (your listing ID), listingTitle, bestOfferTitle, reciprocal, rank, trust and rounded distanceKm.
  At least one tag must match. Two-way fit takes precedence. Each direction
  contributes up to 35% based on the fraction of wanted tags covered, trust
  contributes up to 20%, and proximity up to 10% with half credit at 25 km.
  Missing locations get zero proximity credit. No coordinates are returned.
- Missing or inactive viewer identities return 401 on every route.

## Batch and recovery

Set DATABASE_URL, NEO4J_URI, NEO4J_USER, NEO4J_PASSWORD and TRUST_SEEDS
(comma-separated IDs of vetted active accounts) in the job environment.
Schedule `npm run batch` after building. Start with hourly runs and rerun
after seed changes. A missing active seed fails the job without replacing scores.

Use a dedicated Neo4j database. The job replaces every SkillLoopTrustMember
node and its relationships in a single graph transaction. Each VOUCHES edge
sums directed trade weights. PostgreSQL remains authoritative. Rerun after
a failure to reconcile stores. An advisory lock serializes refreshes.
The walk follows weighted links with probability 0.85 and otherwise restarts
uniformly at seeds. Dangling nodes also restart there. Scores are relative
to the top rank and default to zero before scoring. Only active accounts
participate. Paths scan the active graph and matching scans active listings,
so benchmark both before scaling beyond the demo dataset.

## Tests

Run `npm test` at the repository root for the build and algorithm tests. Set TEST_DATABASE_URL to
a disposable PostgreSQL database with schema creation rights to include the
HTTP tests. Add TEST_NEO4J_URI and optionally TEST_NEO4J_PASSWORD for a
disposable Neo4j test instance (user neo4j) to verify repeated projection
and score reads. Never point tests at a shared graph. The SQL fixture
creates and drops a random isolated schema. The host's real JWT, account,
listing and trade implementations still need end-to-end verification.
