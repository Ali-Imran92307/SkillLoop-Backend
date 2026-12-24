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
