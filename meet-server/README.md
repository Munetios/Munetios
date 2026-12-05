# Munetios Meet server

Munetios Meet runs at `/meet/` (home), `/meet/<code>` (pre-join and meeting), and `/api/meet/v1` (API). The server reuses the existing Munetios Accounts sessions (`auth.optionalAccount`) and the shared MySQL pool. Media never passes through this server.

## Architecture

| Part | Where | What it does |
| --- | --- | --- |
| API and real-time | `meet-server/router.js` | Meetings, admission and waiting room, presence, WebRTC signal relay, host controls, chat, attachments, activities, recording status, captions, invitations, preferences, blocked people |
| Activities | `meet-server/activities.js` | Server-authoritative reducers for the 12 activities; notes use operational transform |
| Storage | `meet-server/store.js`, `schema.sql` | MySQL store (in-memory store for tests and for local runs without a database) |
| ICE | `meet-server/ice.js` | STUN and TURN from environment variables, with coturn time-limited credentials |
| Rate limits | `meet-server/limits.js` | Token buckets per IP, account, and participant |
| Client | `meet/` | The app: `js/rtc.js` (WebRTC), `js/sounds.js` (sound engine), `js/meeting.js` (room) |

- **Real-time events** use Server-Sent Events read with `fetch()`, so the per-participant secret travels in the `X-Meet-Participant` header and never in a URL. Clients reconnect automatically. Each reconnect gets a fresh snapshot, and the client reconciles it without replaying sounds.
- **Permissions are enforced on the server.** Every host action, chat restriction, screen-share rule, activity rule, and recording rule is checked in `router.js`. Nobody can turn on someone else's camera or microphone; hosts can only send a request.
- **Live state** (participants, chat during the meeting, activities, recording status) is kept in memory per meeting. A participant who disconnects keeps their seat for `MEET_RECONNECT_GRACE_MS`.
- **Persistent data** (meetings, invitations, history, saved links, preferences, blocked people, recording metadata, and chat logs when the host keeps chat for 30 days) is stored in MySQL. Meeting media and recordings are never stored on the server.
- **Attachments** are written to `MEET_DATA_DIR/attachments/<meeting>` and deleted when the meeting ends. Private-message attachments can be downloaded only by the sender and the recipient.

### Media transport

This build connects participants directly (mesh) through `MeshTransport` in `meet/js/rtc.js`. It uses perfect negotiation, four fixed transceivers per peer (so device changes never renegotiate), ICE restart, per-peer adaptive encodings (from network statistics and the receiver's tile size and visibility), and active-speaker detection.

There's no media server (SFU) on this machine, so none is included. A mesh works well for small meetings, but upload bandwidth grows with each participant. For large meetings, deploy an SFU (for example LiveKit or mediasoup) and add a transport class with the same interface as `MeshTransport`. `/config` reports `transport: "mesh"` and `sfu: null` until then.

Audio and video are encrypted in transit (DTLS-SRTP). This isn't end-to-end encryption through a media server, and the app says so.

## Environment variables

| Variable | Default | Effect |
| --- | --- | --- |
| `MEET_STUN_URLS` | none | Comma-separated `stun:`/`stuns:` URLs of your STUN servers |
| `MEET_TURN_URLS` | none | Comma-separated `turn:`/`turns:` URLs of your TURN servers |
| `MEET_TURN_SECRET` | none | coturn `static-auth-secret`; short-lived credentials are minted per participant |
| `MEET_TURN_USERNAME`, `MEET_TURN_CREDENTIAL` | none | Static TURN credentials (only if `MEET_TURN_SECRET` isn't set) |
| `MEET_TURN_TTL_SECONDS` | `43200` | Lifetime of minted TURN credentials |
| `MEET_ICE_TRANSPORT` | `all` | `relay` forces TURN, which hides participants' IP addresses from each other |
| `MEET_PUBLIC_ORIGIN` | `PUBLIC_ORIGIN` | Origin used in meeting links (for example `https://meet.munetios.com`) |
| `MEET_DATA_DIR` | `meet-server/data` | Attachment storage |
| `MEET_ATTACHMENT_MAX_BYTES` | `26214400` | Largest attachment (25 MB) |
| `MEET_RECONNECT_GRACE_MS` | `30000` | How long a disconnected participant keeps their seat |
| `MEET_ROOM_IDLE_MS` | `60000` | How long an empty meeting stays in memory |
| `MEET_RATE_LIMIT_SCALE` | `1` | Multiplies every rate limit |

The MySQL and session variables are the same as for Munetios Accounts (see `auth/README.md`). Without TURN, people on restrictive networks (symmetric NAT, strict firewalls) may not connect. Use your own coturn server; no third-party STUN or TURN server is used by default.

### Example coturn setup

```
# /etc/turnserver.conf
listening-port=3478
tls-listening-port=5349
use-auth-secret
static-auth-secret=<long random secret>
realm=meet.munetios.com
cert=/etc/ssl/turn.pem
pkey=/etc/ssl/turn.key
no-cli
```

Then set `MEET_TURN_URLS=turn:turn.example.com:3478,turns:turn.example.com:5349` and `MEET_TURN_SECRET` to the same secret.

## Database

`schema.sql` creates the `munetios_meet_*` tables automatically the first time the Meet API needs the database (unless `AUTH_AUTO_MIGRATE=false`, in which case run the file yourself). The tables are new, and no existing table is changed.

## Deployment

1. Set the variables above (at least TURN for production) and keep `PUBLIC_ORIGIN` correct.
2. Serve over HTTPS. Browsers allow camera, microphone, and screen capture only on secure origins.
3. Make sure the reverse proxy doesn't buffer `GET /api/meet/v1/meetings/:code/stream` (the server sends `X-Accel-Buffering: no` and a heartbeat every 20 seconds).
4. Run the checks below, then deploy. Meet keeps live meeting state in one Node process, so run one instance, or route each meeting code to the same instance.

### Cloudflare

The dedicated Meet Worker serves https://meet.munetios.com. The Worker publishes only the Meet frontend and uses the existing Accounts Worker for shared sessions. The Meet Durable Object runs the Express API, keeps live rooms and server-sent events together, and stores persistent meeting data in SQLite. Attachment objects use the Meet prefix in R2 and are deleted when their room ends. An hourly sweep cleans up expired meeting data and abandoned attachments.

From the repository root:

```sh
npx wrangler deploy --config developer-beta/meet.wrangler.toml --dry-run
npx wrangler deploy --config developer-beta/meet.wrangler.toml --keep-vars
```

The optional production Worker secret `MEET_CLOUDFLARE_TURN` is a JSON object with the `key` and `secret` returned by Cloudflare Realtime TURN. Admitted participants receive short-lived relay credentials from the server. If credential generation fails the Worker uses its configured STUN servers for direct connectivity.

## Checks

```sh
npm run test:meet            # API, permissions, and sound-pack fidelity
npm run test:meet:browser    # two Chrome sessions with real WebRTC media (see the file header for setup)
node scripts/validate-meet-locales.cjs
```
