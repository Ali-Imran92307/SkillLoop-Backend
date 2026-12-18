# Trades, private chat and notifications

Run the root build and `npm run migrate` before starting the API. The migration
replaces SKILL-1's empty trade views with projections of skill_trades.
All routes below require a current bearer token. Prefix paths with /api.

## REST

- POST /trades takes `{"offerId":"<uuid>","wantId":"<uuid>","note":"Saturday?"}`.
  The sender owns the published offer. Another active member owns the published
  want and becomes the recipient. The optional note allows 1,000 characters.
  Returns 201 with a pending trade. Only one open trade per pair is allowed.
  The listing titles and IDs remain in history even if a listing is deleted.
- GET /trades?box=incoming or sent lists pending requests. Use active for
  accepted exchanges, history for terminal states, or all (default).
  GET /trades/:id returns the participant's copy of the trade.
- PATCH /trades/:id/:action takes no body and returns the updated trade.
  Each action locks the row and checks the current state.

| Action | Required state | Role | Result |
| --- | --- | --- | --- |
| accept | pending | recipient | accepted |
| decline | pending | recipient | declined |
| withdraw | pending | sender | withdrawn |
| cancel | accepted | either | cancelled |
| complete | accepted | either | completed |

The recipient agrees to share the current meetup on their want when
accepting. Both listings must still be published with the original titles.
GET /listings/:wantId/meetup/:tradeId returns the agreed point only during
acceptance and only to the two participants. Subsequent listing edits do
not change it. No point yields 404. Ending the trade clears the point.
Only completed trades support POST /trades/:id/vouch.

- POST /trades/:id/messages accepts `{"body":"Hello"}` during acceptance.
  Returns 201 with the saved message. Text must be nonblank and at most
  2,000 UTF-16 code units. GET /trades/:id/messages?after=0 returns ascending
  history. Completed and cancelled conversations remain readable.
- GET /notifications?after=0 returns the caller's persisted events.
  GET /notifications/unread returns `{"unread":3}`. PATCH /notifications/:id/read
  marks one owned event read and is safe to repeat.
- History and notification pages return up to 100 items. Use the last
  decimal string ID as the next exclusive cursor. Keep IDs as strings.
  Trade IDs are UUIDs. Invalid input returns 400, missing identity 401,
  wrong participant role 403, hidden or absent records 404 and invalid
  state or listing pair 409.

## Socket.IO 4

Connect to the API origin on the default /socket.io path with
`auth: {token: accessToken}` using the raw JWT. Invalid tokens trigger
connect_error. Expiry or account deactivation disconnects the socket.
Each connection joins its private member room. The server controls room
names. Use an acknowledgement callback for both client events.

| Client event | Payload | Acknowledgement |
| --- | --- | --- |
| join | tradeId, optional after string | trade, history (first page after cursor) |
| send | tradeId, body | message |

Only accepted participants can join or send. Failed requests acknowledge
with an error field containing the HTTP status number. REST and socket
writes share the same transaction and permissions.

| Server event | Payload and recipients |
| --- | --- |
| trade | Updated trade to both members after a proposal or transition |
| message | Saved message with id, trade_id, sender, body and created_at to joined participants |
| notification | Event with id, member, trade_id, kind, message_id, created_at and read_at to the other member on changes and to the owner on reads |
| unread | Current unread count on connect, new notifications and reads |

On reconnect, authenticate again, refetch the trade list and unread count,
and replay notifications from the saved cursor. Rejoin accepted chats with
the last saved message ID. Fetch further pages over REST. Merge by ID to
deduplicate live messages received during replay. Use REST for closed chats.
PostgreSQL holds the durable history. Live delivery assumes a single API
process. Multiple replicas need a shared room adapter and event distribution.
