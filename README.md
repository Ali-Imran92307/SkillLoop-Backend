# SkillLoop-Backend
NestJS backend for SkillLoop, a peer-to-peer skill barter marketplace with graph-based trust.

[Trust and matching module](trust/README.md)

[Skill listings, search and location services](listings/README.md)
## Run both modules together

Use Node 20.20+ and run `npm ci` at the repository root. The root npm
workspace lockfile pins both modules. Run `npm run build` for the combined
NestJS module. Import `MarketplaceModule.register(pool, lookup)` from
`src/marketplace.module.ts` once in the host. The lookup adapter is optional.
The host supplies the shared PostgreSQL pool, verified JWT identity and
global `api` prefix. See each module's guide for the private routes.

Provide the active account view, then apply `trust/schema.sql` followed by
`listings/schema.sql`. Reapply the listings migration on existing installations
to add title and score to the matching view before deploying the new code.
Provide the trade views for vouching, profile counts and agreed meetups.

A published offer is a candidate. Its owner's published wants supply the
requested tags. Matches include both offer IDs and titles. Listings and
matches use the same active account filter, cached trust and approximate
location. Changes to publication take effect on the next read. Run
`npm run build -w trust` and `npm run batch -w trust` with the environment
described in the trust guide to refresh scores.

## Verification

Run `npm test` at the root for both workspaces and the combined HTTP suite.
Set TEST_DATABASE_URL to a disposable PostgreSQL database with permission
to create schemas. Set TEST_NEO4J_URI and optionally TEST_NEO4J_PASSWORD
for a disposable graph. The batch replaces the trust projection. Tests
requiring missing database settings are skipped.

The combined test publishes offers and wants through HTTP, checks ranking
before and after a real graph refresh, and checks visibility after edits,
deletion and deactivation. It uses fixture accounts and trades and a test
identity middleware until the host authentication and trade modules land.
