# SkillLoop trust and matching (SKILL-4)

The root NestJS application registers this module with the shared PostgreSQL
pool. Follow the [host setup](../README.md) to build, migrate and start it.
Use the login token as a Bearer token on all three routes. The host guard
validates the token and active account before setting req.user.id.

## Integration contracts

The listings migration supplies trust_listings. The host supplies the
account and trade views. Cast identifiers to text.

| View | Required columns and semantics |
| --- | --- |
| trust_accounts | id text, one row per active member |
| trust_trades | id text unique, party_a text, party_b text, completed boolean. Completed trades and participants are immutable. |
| trust_listings | id text unique, owner text, title text, score integer, have text[], want text[], lat and lon double precision. Only visible active listings. Use approximate public area centers or null, never private coordinates. Combine a member's tags into the applicable arrays for each possible offer. |

The graph and score refresh use only vouches whose endpoints are active
and match both parties of a completed trade. Matching uses listing_cards
to select a specific published want for each proposal.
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
  The explanation includes uniqueVouchers and incomingWeight from live
  edges. scoreState is uncached before the first stored score, scored for a
  positive score or rounded-or-unreachable for a cached zero.
  Unknown or inactive subjects return 404. Vouches and paths use live SQL.
- `GET /api/matches` returns one suggestion per partner, including listing,
  bestOffer (your listing ID), listingTitle, bestOfferTitle, reciprocal, rank, trust and rounded distanceKm.
  When your offer matches a published want, proposal contains offerId and
  wantId. Send that object to [POST /api/trades](../TRADES.md) to propose
  the exchange. The partner's offer ID in listing is for display only.
  The want with the highest fraction of tags covered wins, with ties broken
  by ID. A receive-only suggestion has a null proposal. The trade endpoint
  rechecks listing availability and ownership.
  At least one tag must match. Two-way fit takes precedence. Each direction
  contributes up to 35% based on the fraction of wanted tags covered, trust
  contributes up to 20%, and proximity up to 10% with half credit at 25 km.
  Missing locations get zero proximity credit. No coordinates are returned.
- Missing or inactive viewer identities return 401 on every route.

## Batch and recovery

Set DATABASE_URL, NEO4J_URI, NEO4J_USER, NEO4J_PASSWORD and TRUST_SEEDS
(comma-separated IDs of vetted active accounts) in the job environment.
Build with `npm run build -w trust` and schedule `npm run batch -w trust` from the repository root. Start with hourly runs and rerun
after seed changes. If no configured seed is active, the job fails without replacing scores.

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
and score reads. Never point tests at a shared graph. Each test creates and drops
an isolated SQL schema. The integration suite signs in five test members,
submits a match as a trade, completes it, races duplicate vouches and
checks weighted edges after replay. A separate two-member ring must
score zero. The suite also checks directed paths, ranking and deactivation.
