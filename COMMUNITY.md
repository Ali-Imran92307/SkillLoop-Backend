# Community features

Run the normal build and migration before starting the API. The migration adds columns, tables and a derived wallet view while leaving existing balances and exchanges intact. The graph endpoint needs NEO4J_URI, NEO4J_USER and NEO4J_PASSWORD and reads the batch projection. Configure ADMIN_IDS as a comma-separated list of trusted account UUIDs in the server environment. Empty grants no administrator privileges. Never expose these settings to the browser.

## Trade rules

Each member starts with one credit. Booking a published offer locks the learner row and reserves one available credit. Only the learner can release payment by completing an accepted booking. Decline, cancellation or withdrawal frees the reservation. Reciprocal trades do not move credits. Credit bookings do not share an exact meetup location.

Either participant may propose a future one-hour session. A new proposal replaces the old time and requires the other participant to confirm. Confirmation checks both calendars. The UI exports an ICS event with a 15-minute display reminder. Calendar apps control reminder delivery. Each participant may publish one rating and review per completed trade.

## Profiles and moderation

Public details include a resized JPEG, portfolio, learning interests, experience and self-reported certifications. Progress badges are derived from published offers, completed trades, distinct active vouchers and five-star feedback. Reports are visible to admins. Admins can unpublish a listing, resolve reports and suspend or restore a non-admin account. Suspension hides the member and disconnects active chat. Voluntary deactivation is separate.

## Recommendations and graph

The local multinomial Naive Bayes classifier learns word frequencies from starter categories and published offers with matching category labels. Recommendations combine inferred topics, shared terms and trust. Only public data is used. This is an explainable baseline with limited vocabulary and no measured accuracy. Exact reciprocal matching remains available independently.

Signed-in members can inspect directed vouch connections between active members from the most recent Neo4j refresh. The 3D view uses perspective projection with interactive rotation and zoom. Newly registered accounts without vouches may have no connections.

Run tests only with separate TEST_DATABASE_URL and TEST_NEO4J_URI values. For the graph HTTP assertion, set NEO4J_URI to the disposable TEST_NEO4J_URI and use the matching test credentials.

## Verification, password recovery and social sign-in

Run the migration after building. Keep secrets in the backend environment only. Set APP_ORIGIN to the exact address of the frontend. Register separate web clients with Google and GitHub. For local use configure these callback addresses.

- Google uses http://127.0.0.1:3100/api/oauth/google/callback and GOOGLE_CLIENT_ID plus GOOGLE_CLIENT_SECRET.
- GitHub uses http://127.0.0.1:3100/api/oauth/github/callback and GITHUB_CLIENT_ID plus GITHUB_CLIENT_SECRET.

Restart the backend after configuration. Each provider must return a verified email. Sign-in matches the provider account identifier. An existing email with a different login method must use its original method. No automatic account linking occurs.

Set RESEND_API_KEY and EMAIL_FROM for real delivery with a verified sender. For local testing set MAIL_OUTBOX to a private directory outside the repositories. Each message is a text file with a link. Anyone with access to these files could reset passwords. Restrict access and remove expired mail periodically. Local mode requires a loopback origin and is disabled under NODE_ENV=production. Verification is optional for password accounts. Confirmation and reset links expire in 30 minutes and can be used once. A reset revokes previous sessions. Configure rate limits on authorization routes before public deployment.

## Uploads and saved items

Signed-in participants can upload PNG, JPEG, PDF and plain text files up to 5 MiB in active trades. Participants retain read access to history. Files are stored in PostgreSQL and validated by extension and basic content checks. Configure malware scanning, storage quotas and retention before a public rollout. Saved listings are private, and only published, active listings appear in the saved view.

## Ranking evaluation

Run npm run build followed by node dist/test/ranking.test.js. The development set contains 32 synthetic searches across 20 candidate listings. Top-one increased from 26 to 31, and top-three from 27 to 32. The separate 24-query check returned 23 correct first results with both versions. These small hand-written sets use equal trust and one labeled best offer per query. They do not measure user satisfaction or real-world accuracy.
