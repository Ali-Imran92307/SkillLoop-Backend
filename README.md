# SkillLoop Backend

NestJS and PostgreSQL API for a peer-to-peer skill barter marketplace.

## Start the API

Use Node 20.20+ and a dedicated PostgreSQL database. From the repository
root, run `npm ci` and `npm run build`. Set these environment variables in
the process environment. Keep credentials outside version control.

| Variable | Purpose |
| --- | --- |
| DATABASE_URL | PostgreSQL connection string. The migration role needs schema creation privileges. |
| JWT_SECRET | Required signing key. Generate at least 32 random bytes with a secure generator and encode as hex. |
| PORT | Optional HTTP port, default 3000. |
| GOOGLE_MAPS_API_KEY | Optional server-side key for location lookup. |

Run `npm run migrate` before `npm start`. The migration serializes concurrent
runs and applies accounts, trust and listings in one transaction. It can
be rerun. Use an empty schema or an existing SkillLoop installation with
compatible views. Keep fixture tables in disposable test schemas.
Use HTTPS and rate-limit registration, login and location lookup at the
gateway before exposing the service. Never log passwords or bearer tokens.

## Account API

All paths start with `/api`. Send JSON. Registration example for
`POST /api/auth/register` (201)

```json
{"displayName":"Sam","email":"sam@example.org","password":"example-only-phrase","bio":"I teach guitar."}
```

Emails are trimmed, lowercased and unique, including after deactivation.
Display names require 1–80 characters after trimming. Optional bios allow
160 characters. Passwords require at least 10 characters and at most 72
UTF-8 bytes for bcrypt. Registration returns id, displayName and bio.
Invalid input returns 400 and duplicate email returns 409.

| Method and route | Access and response |
| --- | --- |
| POST /auth/login | Send email and password. Returns accessToken, tokenType and expiresIn (3600 seconds) or 401. |
| GET /users/:id | Public UUID profile with displayName, bio, trust, totalTrades, completedTrades and published listing summaries. No email, hash or meetup coordinates. Unknown and deactivated users return 404. |
| PATCH /users/me | Bearer token required. Send displayName, bio or both. Returns the updated id, displayName and bio. |
| DELETE /users/me | Bearer token required. Returns 204. Soft deactivation blocks login and old tokens and hides the profile, listings and matches. |

## Integration contracts

Use `Authorization: Bearer <accessToken>`. The global guard verifies HS256,
issuer skillloop-api, audience skillloop, expiry and active membership.
It sets req.user.id from the signed UUID subject. Never trust an identity
header. Routes are private by default. Only registration, login, public
profiles and public listing reads (browse, pins, detail) opt out.

The host shares one pg Pool across accounts and MarketplaceModule.
The trust_accounts view exposes active skill_users.id values as text.
SKILL-3 should replace the empty trust_trades and trade_meetups views
defined in src/accounts.sql with the same column names and types.
Until then counts are zero, vouches cannot be created and exact meetups
are unavailable. The migration preserves existing trade views.

- [Trust, matching, graph refresh and trade contracts](trust/README.md)
- [Listings, location privacy and accepted meetup contracts](listings/README.md)

## Verification

Run `npm test` at the root. Set TEST_DATABASE_URL to a disposable
PostgreSQL database with permission to create schemas. Set TEST_NEO4J_URI
and optionally TEST_NEO4J_PASSWORD for a disposable graph. The batch
replaces the trust projection. Tests skip unavailable database settings.

The account suite runs registration, login, JWT authorization, listing
ownership, profile privacy, matching, vouching and deactivation through
the actual HTTP host with sample trades. The separate graph suite uses
fixture identities to isolate ranking and Neo4j replay.
