# Skill listings and location services (SKILL-2)

Run `npm ci` and `npm run build -w listings` at the repository root with Node 20.20 or later.
Run `npm test` with TEST_DATABASE_URL pointing to a disposable PostgreSQL
database where the user can create schemas. The suite uses an isolated
schema, the real trust score migration, fixture accounts and trade records,
and a simulated Google Geocoding response. Without the URL only validation
and provider error tests run.

## Connect to the host

1. Provide the same `trust_accounts(id text)` view of active users used by
   the trust module. Apply `../trust/schema.sql` then `schema.sql`.
   The latter supplies the trust_listings view for matching. Each published
   offer carries its owner's published want tags. Only approximate locations
   enter matching. The score defaults to zero until the trust batch runs.
2. Import `ListingsModule.register(pool, googleLookup(key))` in the NestJS
   host. Use the shared pg Pool, a server-side Google Geocoding API key,
   and the global prefix `api`. The lookup adapter is optional. Without it,
   lookup returns 503. Authenticate private routes with the host JWT guard
   and attach the verified string subject to req.user.id. Never trust a
   client-supplied identity header. Rate-limit lookup and avoid logging
   addresses, coordinates, credentials or request bodies.
3. The trades module must expose `trade_meetups` with text columns
   trade_id, listing_id (canonical UUID text), party_a, party_b and status,
   plus float8 lat and lon. Use one row per trade/listing with the agreed
   coordinates captured at acceptance. Reflect cancellation immediately.
   Never derive the agreed location from subsequent listing edits.
   This view is required for the private meetup route.

## Routes under /api/listings

| Method and path | Behavior |
| --- | --- |
| POST / | Active member creates a listing. Returns id and status. |
| GET / | Public published cards with owner ID, trust, tags, approximate lat and lon and optional distanceKm. |
| GET /:id | Public detail for one published listing. Drafts and inactive owners return 404. |
| GET /mine | Signed-in owner's cards including drafts. |
| PATCH /:id | Owner updates one or more creation fields. Set meetup to null to clear it. |
| DELETE /:id | Owner deletes the listing. Returns id. |
| GET /pins | Same search page, omitting unlocated cards. Bind position.lat and position.lng to Google Maps markers. |
| POST /lookup | Signed-in address lookup. Sends only the submitted address to Google and returns up to five label, lat and lon candidates. |
| GET /:id/meetup/:tradeId | Exact agreed lat and lon only for a participant in the corresponding accepted trade. Otherwise 401 or 404. |

Example creation body

```json
{
  "type": "offer",
  "title": "Beginner guitar",
  "category": "Music",
  "description": "Learn chords and rhythm",
  "tags": ["guitar", "jazz"],
  "status": "published",
  "meetup": { "lat": 24.86, "lon": 67.01 }
}
```

Type must be offer or want. Title, category and description are required
with limits of 120, 64 and 3000 characters. Supply up to three distinct
case-insensitive tags of at most 40 characters each. Status defaults to
draft. Location is optional. Invalid input returns 400, missing identity
returns 401, and edits or deletes without ownership return 403.

Example search

`GET /api/listings?type=offer&keyword=chords&category=music&tags=guitar,jazz&lat=24.86&lon=67.01&radiusKm=5&sort=nearest`

All requested tags must match. Keyword is a literal case-insensitive
substring. Supply both origin coordinates for radius or nearest ordering.
Default sort is recent without an origin and nearest with one. Unlocated
cards sort last by distance and are excluded by a radius. Limit defaults
to 50 (maximum 100) and offset defaults to zero.

Public locations use centers of roughly 500 m grid cells. Radius and
distance are computed from those same centers, so boundaries are
approximate. Keep exact addresses out of public free text.
