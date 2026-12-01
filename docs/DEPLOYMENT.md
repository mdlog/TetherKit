# Deployment

The Devpost "Working App URL" needs to be public **HTTPS**, because phones block motion sensors and Wake Lock on plain HTTP. There are three deployables:

| Piece | Where | Notes |
| --- | --- | --- |
| `signaling-relay` | Fly.io (or Railway / Render / any Docker host) | Needs WebSockets. Rooms are in memory, so run **exactly one instance** |
| `tether-deck` | Vercel or Cloudflare Pages | Static Vite build; `/control` rewrite included |
| `phantom-beam` | Vercel or Cloudflare Pages | Same as above |

## 1. Relay on Fly.io

```bash
# from the repository root (the Dockerfile needs tetherkit-core's wire types)
fly launch --no-deploy --copy-config --config signaling-relay/fly.toml --dockerfile signaling-relay/Dockerfile
fly deploy --config signaling-relay/fly.toml --dockerfile signaling-relay/Dockerfile
fly scale count 1
curl https://<your-relay>.fly.dev/healthz     # {"ok":true,...}
```

Environment variables (all optional):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | 8787 (8080 in Docker) | Listen port |
| `SIGNAL_PATH` | `/tether-signal` | WebSocket path (`/` also works) |
| `ALLOWED_ORIGINS` | *(any)* | Comma-separated app origins. **Set this in production.** |
| `CLIENT_IP_SOURCE` | `socket` | Where the rate-limit address comes from: `socket`, `x-real-ip`, `x-forwarded-for` or `fly-client-ip` (see below) |
| `TRUSTED_PROXY_HOPS` | 1 | Only for `x-forwarded-for`: proxies in front of the relay that append to the header (1–10) |
| `MAX_ROOMS` | 200 | Active room cap |
| `ROOM_TTL_MIN` | 15 | Inactivity TTL |
| `RATE_CONNECTIONS_PER_MIN` | 30 | New sockets per client per minute |
| `RATE_ROOM_OPS_PER_MIN` | 30 | `register_host` / `join_room` / `reopen_pairing` per client per minute |

`TRUST_PROXY` was removed, because it trusted `Fly-Client-IP` and the leftmost `X-Forwarded-For` entry, which any client can forge. A relay started with `TRUST_PROXY` but without `CLIENT_IP_SOURCE` refuses to start and says what to set. With both set, `TRUST_PROXY` is ignored and a warning is logged.

### Client IP source (rate limits)

The relay reads the client address from exactly one place and ignores every other forwarding header. If that header is missing, malformed or has too few entries, the relay uses the socket address.

| Platform | Header its proxy sets | Variables |
| --- | --- | --- |
| Railway | `X-Real-IP` (documented in [Railway: Specs & Limits](https://docs.railway.com/networking/public-networking/specs-and-limits)) | `CLIENT_IP_SOURCE=x-real-ip` |
| Fly.io | `Fly-Client-IP` ([Fly: Request headers](https://docs.fly.io/networking/request-headers)) | `CLIENT_IP_SOURCE=fly-client-ip` (set in `fly.toml`) |
| nginx or another proxy that appends to `X-Forwarded-For` (n hops) | `X-Forwarded-For` | `CLIENT_IP_SOURCE=x-forwarded-for`, `TRUSTED_PROXY_HOPS=n` |
| Local, or reached directly | none | nothing (`socket`) |

- In `x-forwarded-for` mode the relay takes the entry `TRUSTED_PROXY_HOPS` from the **right**. That is the address your outermost trusted proxy appended. Anything a client writes into the header ends up further left and is never read.
- Railway staff answers disagree on whether its edge overwrites or appends to `X-Forwarded-For`. Read from the right with one hop, it gives the client address either way. So if the production probe below shows that `X-Real-IP` can be forged, switch the relay to `CLIENT_IP_SOURCE=x-forwarded-for`.
- When the relay detects Railway or Fly with the `socket` source, it logs a warning, because every client would then share the proxy's address.

Check a deployment from your own machine. It opens about 45 connections, and this machine is rate-limited for a minute afterwards:

```bash
pnpm --filter signaling-relay probe --url wss://<relay>/tether-signal --origin https://<one of ALLOWED_ORIGINS>
```

It expects a reused QR token to be refused with `ROOM_CLAIMED` and the host to be told. It also expects 40 connections with random forged `X-Forwarded-For`, `X-Real-IP` and `Fly-Client-IP` headers to be limited after 30, counting the 3 connections the pairing check used.

Generic Docker: `docker build -f signaling-relay/Dockerfile -t tetherkit-relay . && docker run -p 8080:8080 tetherkit-relay`.

### Railway alternative (auto-deploy from GitHub)

Railway's `railway.json` config as code is deprecated, so these settings live on the service itself.

1. Create a project and an empty service, for example `relay`. Leave **Root Directory** empty, because the Docker build context must be the repository root.
2. Service settings:
   - **Dockerfile path:** `signaling-relay/Dockerfile`
   - **Healthcheck path:** `/healthz`
   - **Replicas:** 1
   - **Serverless / app sleeping:** off
   - **Watch paths:** `/signaling-relay/**`, `/tetherkit-core/src/transport/signal-types.ts`, `/package.json`, `/pnpm-lock.yaml`, `/pnpm-workspace.yaml`. With these, pushing app-only changes does not redeploy the relay and reset its in-memory rooms.
3. Variables: `PORT=8080`, `CLIENT_IP_SOURCE=x-real-ip` and `RAILWAY_DOCKERFILE_PATH=signaling-relay/Dockerfile`. After the apps are deployed, add `ALLOWED_ORIGINS`.
   - **Upgrading a relay that still has `TRUST_PROXY=1`:**
     1. Add `CLIENT_IP_SOURCE=x-real-ip` first. The old code ignores it.
     2. Deploy the new code. It ignores `TRUST_PROXY` when `CLIENT_IP_SOURCE` is set.
     3. Run the probe above.
     4. Remove `TRUST_PROXY`.
   - If step 1 is skipped, the new relay refuses to start. The `/healthz` healthcheck fails and Railway keeps serving the previous deployment.
   - The apps and the relay deploy from the same push, so either can go live first:
     - A new app page against the old relay still shows its QR, though it can't resume its room after a reload. This is tested in `tetherkit-core/tests/host.test.ts`.
     - An old app page against the new relay still pairs, though an old desktop page gets a new room after a reload. A phone still on the old page that reconnects is refused with `ROOM_CLAIMED`, because the old page has no resume secret. To pair it again, choose "Pair a different phone" and scan the new code.
   - Changing a variable redeploys the relay, and that wipes its in-memory rooms. Do it between talks.
4. Connect the GitHub repo (branch `main`). Every push to `main` that touches a watched path redeploys the relay.
5. Generate a Railway domain, then check `curl https://<relay>.up.railway.app/healthz`.

## 2. Apps on Vercel

Create **two Vercel projects** from the same GitHub repo:

| Project | Root Directory | Env vars |
| --- | --- | --- |
| tether-deck | `tether-deck` | `VITE_SIGNALING_URL=wss://<relay>/tether-signal`, `VITE_SIBLING_URL=https://<phantom-beam-url>/` |
| phantom-beam | `phantom-beam` | `VITE_SIGNALING_URL=wss://<relay>/tether-signal`, `VITE_SIBLING_URL=https://<tether-deck-url>/` |

Keep "Include source files outside of the Root Directory" enabled (the default), because both apps import `tetherkit-core` from the workspace. Vercel detects pnpm and Vite. Each `vercel.json` adds the `/control` rewrite, a `Permissions-Policy` for sensors and `Referrer-Policy: no-referrer`, which keeps the room token out of referrers.

Then set `ALLOWED_ORIGINS=https://<tether-deck-url>,https://<phantom-beam-url>` on the relay and redeploy it.

### Cloudflare Pages alternative
Create one Pages project per app from the GitHub repo (Workers & Pages → Create → "Continue to Pages" → Import a Git repository). Leave the root directory empty.

| Setting | tether-deck | phantom-beam |
| --- | --- | --- |
| Build command | `pnpm --filter tether-deck build` | `pnpm --filter phantom-beam build` |
| Build output directory | `tether-deck/dist` | `phantom-beam/dist` |
| Env vars | `VITE_SIGNALING_URL`, `VITE_SIBLING_URL`, `PNPM_VERSION=12.6.0` | same |

- `public/_redirects` rewrites `/control` to `/`. Don't point it at `/index.html`: Pages turns that into a 308 redirect to `/`, and the phone would load the desktop view.
- `public/_headers` sets the same headers as `vercel.json`.

## 3. Smoke test (incognito, ~2 minutes)

1. Open each app URL in an incognito window. A room code should appear within a second and the signaling dot should turn green.
2. Click **Try Virtual Phone (Split-View)**. The HUD shows `EMULATOR`. Drag the pad, hold Space, change slides, and play one phantom-beam hunt.
3. Scan the QR code with a phone on mobile data (not Wi-Fi). Expect `P2P`, or `RELAY` after about 4 s on strict NATs.
4. iPhone: the **Connect & Enable Sensors** button must show the motion permission prompt. With it denied, the touch trackpad must still work.
5. Open the QR link from inside WhatsApp or Instagram. The in-app browser banner must appear and the touch trackpad must work.

## Optional: TURN

Phones on mobile data are often behind strict NATs where P2P fails. Some corporate networks block UDP entirely. The relay fallback covers both, but every frame then makes the round trip through the relay. A TURN server keeps those links P2P through a nearby relay hop.

**Never put TURN credentials in `VITE_*`.** Every `VITE_*` value is compiled into the public bundle, and anyone can extract a static TURN password from it and spend your quota. `VITE_ICE_SERVERS` is for STUN only. Instead, the signaling relay holds the provider secret and mints short-lived credentials for each room. It sends them as `iceServers` with `room_created` (to the desktop) and `joined` (to the phone). The apps add them after the configured servers. A leaked credential expires with its TTL.

Set these on the **relay** (in Railway: the relay service → Variables), not on the apps:

| Variable | Provider | Meaning |
| --- | --- | --- |
| `TURN_PROVIDER` | both | `cloudflare` or `coturn`. Unset = no TURN (the default) |
| `TURN_KEY_ID` | cloudflare | The TURN key's id |
| `TURN_KEY_API_TOKEN` | cloudflare | The TURN key's API token (secret) |
| `TURN_URLS` | coturn | Comma-separated `turn:`/`turns:` URLs, 1–10, with no credentials in them, e.g. `turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349` |
| `TURN_SHARED_SECRET` | coturn | The `static-auth-secret` from `turnserver.conf` (secret) |
| `TURN_TTL_SEC` | both | Credential lifetime in seconds, 60–86400, default 3600. Make it longer than your longest session |

**Cloudflare Realtime TURN.**
1. Create a TURN key in the Realtime section of the Cloudflare dashboard ([dashboard link](https://dash.cloudflare.com/?to=/:account/calls)), or through the API.
2. Copy its id and API token into `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`, and set `TURN_PROVIDER=cloudflare`.
3. The relay calls `POST https://rtc.live.cloudflare.com/v1/turn/keys/<id>/credentials/generate-ice-servers` with `{"ttl": TURN_TTL_SEC}`. It drops the port-53 URLs, which time out in browsers ([Cloudflare: generate credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)).

Cloudflare's anycast network puts the TURN hop near each user, for example in Jakarta or Singapore for users in Indonesia.

**coturn** (your own server):
- Enable the TURN REST API scheme in `turnserver.conf` with `use-auth-secret` and `static-auth-secret=<secret>`.
- Set `TURN_PROVIDER=coturn`, `TURN_URLS` and `TURN_SHARED_SECRET`.
- The relay computes each credential locally, with no API call: `username = "<expiry>:<room>"` and `credential = base64(HMAC-SHA1(secret, username))`.

**What the relay does with it:**
- It mints one set per room when the desktop registers, and caches it until 5 minutes before it expires. A phone that joins gets the same set.
- A call to Cloudflare gives up after 2 s.
- On any failure it sends no `iceServers`, and pairing works exactly as without TURN.
- Log lines name only the provider, a status code or an error kind, never a secret.

**Check that it works:**
1. The relay's startup line ends with `TURN: cloudflare, 3600 s credentials` (or `coturn`). `TURN: off` plus a `warning:` line means a variable is missing or wrong.
2. Pair a phone on mobile data, then open **details** in the desktop HUD.
   - **ICE servers** should read `… · N from the relay`.
   - When the link actually goes through TURN, **Transport** reads `P2P · via TURN (relay, udp)`. A direct link reads `P2P · direct (srflx ↔ srflx, udp)`: TURN is only used when no direct path exists.
   - If the link still falls back to `RELAY`, the **Hint** row says why.

**Where the relay runs matters as much as TURN.** On a `RELAY` link, every frame goes phone → relay → desktop and back. HUD latency is half that round trip.
- With the relay in US West, users in Indonesia cross the Pacific twice in each direction. We saw about 266 ms. No code change can bring that under 110 ms.
- Railway offers US West, US East, EU West and Southeast Asia (Singapore) ([Railway: deployment regions](https://docs.railway.com/reference/deployment-regions)). A relay in Singapore helps users in Southeast Asia but adds latency for users in the US.
- This project keeps the relay in US West, where judges are likely to be, and relies on TURN (whose hop is regional) for everyone else.
