# Requirements Document — pairing-security

## Introduction

A review on 2026-12-01 verified three bugs in pairing and the relay. This spec fixes them. They are bugs, not feature ideas.

1. **(P0) The pairing token can be reused.** README.md:33 and docs/DEVPOST.md:53 say the QR carries a "one-time token", but it doesn't.
   - In `signaling-relay/src/room-manager.ts`, `joinRoom` lets any join with a valid token replace the connected controller (REPLACED). The same token was used twice and the first phone was kicked off.
   - In tether-deck, anyone who photographs the QR or the room code on the projector can take over the presenter's slides.
   - A typed room code without a token also gets in whenever the controller slot is empty, for example while the presenter's phone screen is locked.
   - The pairing card re-expands the full QR on the projector whenever the phone link drops, which opens exactly that window.
2. **(P1) The per-IP rate limit can be bypassed with a fake header.**
   - `clientIp()` in `signaling-relay/src/server.ts` trusts `Fly-Client-IP`, which any client can send, because the relay runs on Railway, not Fly.
   - It then trusts the first `X-Forwarded-For` entry, which the client controls.
   - On a local relay with `TRUST_PROXY=1`, 40 of 40 spoofed connections passed the 30-per-minute limit with either header.
3. **(P1) Nothing here is reproducible by a judge.** The relay has no automated tests and there is no CI. The browser checks behind `docs/TESTING.md` are not in the repo.

Scope: the relay (`signaling-relay`), the signaling wire types and the pairing logic in `tetherkit-core`, the pairing UI in the UI kit and both apps, the tests, CI, and every doc that describes pairing or the rate limit. The TetherProtocol messages on the DataChannel (`hello`, `ack`, sensor frames and so on) do not change.

## Glossary

- **Pairing code**: the 6-character room code, shown on the host and carried in the QR as `room=`. It is also the room's id on the relay.
- **Pairing token**: the random secret in the QR (`token=`).
- **Pairing window**: the time when a room accepts a new phone. It starts when the room is created or reopened, and ends at the first successful join.
- **Claim**: the first successful join in a pairing window. It consumes the pairing code and token.
- **Claimed room**: a room whose pairing window has ended. Only the claiming phone may join it.
- **Resume secret**: a random secret the relay gives the claiming phone. It is kept in that phone's `sessionStorage`, and only that phone can rejoin with it.
- **Host key**: a random secret the relay gives the host page so that a reload resumes the room. It is separate from the pairing token.
- **Reopen pairing**: the host action "Pair a different phone". It unpairs the current phone and starts a new pairing window with a new code and token.
- **Retired code**: a pairing code replaced by a reopen. The relay still recognizes it, but it never admits anyone.
- **Refusal**: a join that the relay turns down for a room that exists, because the room is claimed, the token is wrong, or the code is retired.
- **Client IP source**: the configured place the relay reads a connection's client address from, used as the rate-limit key.
- **Trusted hop**: a proxy in front of the relay that is configured as trusted and appends to `X-Forwarded-For`.

## Requirements

### Requirement 1 — Single-use pairing

**User Story:** As a presenter, I want the QR and the code on the projector to stop working once my phone has paired, so that nobody in the audience can take over my slides.

#### Acceptance Criteria

1. WHEN a phone joins a room in its pairing window with the correct pairing token, or with the pairing code alone, THE Relay SHALL admit it, claim the room, and end the pairing window.
2. WHEN a room has been claimed, THE Relay SHALL refuse every later join that uses that pairing's token or code, whether or not a phone is currently connected.
3. WHILE a room's pairing window is open, THE Relay SHALL refuse a join that carries a wrong pairing token with `BAD_TOKEN`, and the room SHALL stay open.
4. THE Relay SHALL store only SHA-256 hashes of pairing tokens, resume secrets and host keys, and compare them in constant time.
5. A consumed pairing token SHALL never admit a second device, including after the first phone disconnects, the host reloads, or the relay has been idle until shortly before the room TTL.

### Requirement 2 — Phone resume secret

**User Story:** As a presenter, I want my phone to reconnect by itself after a reload, a locked screen or a network drop, without scanning again.

#### Acceptance Criteria

1. WHEN a phone claims a room, THE Relay SHALL send that phone a new random resume secret (at least 128 bits) in the `joined` message, and send it to no other connection.
2. WHEN the Controller receives a resume secret, THE Controller SHALL store it in `sessionStorage` under a key that includes the room code, and SHALL keep it in memory for automatic reconnects.
3. WHEN the Controller joins or rejoins a room for which it holds a resume secret, THE Controller SHALL send that secret. This covers a page reload, a signaling reconnect and a return to the foreground.
4. WHEN a join carries the resume secret of the room's claiming phone, THE Relay SHALL admit it. IF another socket still holds that room's controller slot, THEN THE Relay SHALL close the older socket with `REPLACED`. This keeps the reload case that the old replace logic existed for.
5. THE Relay SHALL admit a join by resume secret only for the room and the phone it was issued to. A secret from another room, a pairing token, a pairing code, a host key or any guessed string SHALL NOT admit a device.
6. WHEN the Controller is told it was unpaired (Requirement 4.3), or that the room no longer exists, THE Controller SHALL delete its stored resume secret for that room.

### Requirement 3 — Claimed rooms refuse other devices

**User Story:** As a presenter, I want my room to stay mine while my phone is briefly away, so that a locked screen doesn't let someone else in.

#### Acceptance Criteria

1. WHILE a room is claimed, THE Relay SHALL refuse every join that doesn't carry the claiming phone's resume secret, with the new error code `ROOM_CLAIMED`. This applies whether the join carries the code alone or the code and the old token.
2. WHEN the claiming phone disconnects, THE room SHALL stay claimed until the host reopens pairing or the room expires.
3. WHEN the Controller receives `ROOM_CLAIMED`, THE Controller SHALL stop retrying and show: "This desktop is already paired with another phone. To use this phone, choose 'Pair a different phone' on the desktop and scan the new code."
4. THE Relay SHALL keep the existing room TTL (15 minutes without activity) and host grace period (30 s) for claimed rooms.

### Requirement 4 — Reopen pairing ("Pair a different phone")

**User Story:** As a presenter whose phone died, I want to pair a different phone in two taps, and the old code must stop working.

#### Acceptance Criteria

1. THE host pairing UI SHALL offer a "Pair a different phone" control whenever the room is claimed. Activating it SHALL ask for confirmation, because it disconnects the current phone.
2. WHEN the host confirms, THE Host SHALL send `reopen_pairing`. THE Relay SHALL then generate a new pairing code and a new pairing token, retire the old code, revoke the current resume secret, and reply `pairing_opened` with the new code and token.
3. WHEN pairing is reopened while the claiming phone is connected, THE Relay SHALL send that phone the new error `UNPAIRED` and close its socket. THE Controller SHALL stop retrying and show: "The desktop paired a different phone. Scan the new code to reconnect this one."
4. AFTER a reopen, THE Relay SHALL refuse the old code (it is retired: `ROOM_NOT_FOUND`), the old token used with the new code (`BAD_TOKEN`), and the revoked resume secret.
5. WHEN `pairing_opened` arrives, THE Host SHALL show the new QR and code, and SHALL persist them so that a host reload shows the same new QR.
6. THE Relay SHALL accept `reopen_pairing` only from the room's host connection, and SHALL count it against the per-IP room-operation limit.

### Requirement 5 — Host is told about refused devices

**User Story:** As a presenter, I want to know when someone tried to join my room, so that I can tell whether my own phone is the one being refused.

#### Acceptance Criteria

1. WHEN the Relay refuses a join for an existing room (`ROOM_CLAIMED`, `BAD_TOKEN`, or a retired code of that room), THE Relay SHALL send the room's host `pairing_refused` with the reason. The message SHALL NOT include the refused device's IP address or any secret.
2. THE refused device SHALL receive only its own error code. For a retired code it SHALL get `ROOM_NOT_FOUND`, so that it learns nothing about the room.
3. THE Host SHALL keep a count of refused joins since the last pairing, and the time of the last one.
4. THE pairing UI SHALL show a refusal notice in both its compact and full layouts, for example "1 device was refused · just now", next to the "Pair a different phone" control.

### Requirement 6 — The projector shows no valid pairing secret after pairing

**User Story:** As a presenter, I don't want my room code on the projector for the whole talk.

#### Acceptance Criteria

1. WHEN the room is claimed, THE pairing UI SHALL hide the QR, the pairing code and "Copy link", and show a compact bar with the link state and the "Pair a different phone" control.
2. WHILE the room is claimed and the phone is disconnected, THE pairing UI SHALL stay compact and show "Phone disconnected, waiting for it to reconnect". It SHALL NOT re-expand the QR.
3. WHILE the room is claimed, THE pairing UI SHALL NOT offer "Show QR". Its QR could no longer pair a phone anyway.
4. WHILE the pairing window is open, THE pairing UI SHALL behave as today: the full QR and code, "Copy link", and the Virtual Phone button. WHILE a Virtual Phone (emulator) link is active, the compact bar SHALL keep "Show QR", because the room is still open for a real phone.
5. THIS behaviour SHALL apply to both tether-deck and phantom-beam through the shared `PairingCard`.

### Requirement 7 — Host credential separate from the pairing token

**User Story:** As a presenter, I want a reload of the desktop page to keep my room and my paired phone.

#### Acceptance Criteria

1. WHEN a room is created, THE Relay SHALL issue a host key with `room_created`. THE Host SHALL store it in `sessionStorage` together with the pairing code and, while pairing is open, the pairing token.
2. WHEN the host page reloads within the tab session, THE Host SHALL send `register_host` with `resume: { roomId, hostKey }`. THE Relay SHALL reattach it to the same room in the same pairing state (open or claimed), and reply `room_created` with `resumed: true` and `pairing: 'open' | 'claimed'`.
3. A pairing token SHALL NOT work as a host key, and a host key SHALL NOT work as a pairing token or resume secret.
4. THE Relay SHALL match a host resume only against the room's current code, never a retired one.

### Requirement 8 — Client IP for rate limits

**User Story:** As the relay operator, I want the per-IP limits keyed on an address the client can't forge, so that the limits hold in production.

#### Acceptance Criteria

1. THE Relay SHALL read the client IP source from `CLIENT_IP_SOURCE`, with one of these values:
   - `socket` (the default): the TCP peer address.
   - `x-real-ip`: the `X-Real-IP` header.
   - `x-forwarded-for`: the `X-Forwarded-For` header, read from the right by `TRUSTED_PROXY_HOPS`.
   - `fly-client-ip`: the `Fly-Client-IP` header.
2. WHEN the source is `x-forwarded-for`, THE Relay SHALL take the entry at position `TRUSTED_PROXY_HOPS` counted from the right (default 1). That is the address the outermost trusted proxy appended. Entries to its left SHALL be ignored, because the client controls them.
3. THE Relay SHALL read `Fly-Client-IP` only when `CLIENT_IP_SOURCE=fly-client-ip`, and `X-Real-IP` only when `CLIENT_IP_SOURCE=x-real-ip`. Every other forwarding header SHALL be ignored.
4. IF the configured header is missing, has fewer entries than the hop count, or doesn't parse as an IPv4 or IPv6 address, THEN THE Relay SHALL use the socket address.
5. IF the removed variable `TRUST_PROXY` is set while `CLIENT_IP_SOURCE` is not, or `CLIENT_IP_SOURCE` or `TRUSTED_PROXY_HOPS` is invalid, THEN THE Relay SHALL refuse to start and log what to set instead. On Railway, the failed healthcheck then keeps the previous deployment serving. IF both `TRUST_PROXY` and `CLIENT_IP_SOURCE` are set, THEN THE Relay SHALL ignore `TRUST_PROXY` and log a warning, so the rollout can switch variables without downtime (see design).
6. WHEN the Relay starts, it SHALL log the client IP source in use (never client addresses). WHEN it detects a Railway or Fly environment while the source is `socket`, it SHALL log a warning.
7. THE rate-limit key for an IPv6 client SHALL be its /64 prefix, so that one client cannot rotate addresses inside its own /64 to bypass the limit. An IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) SHALL count as the IPv4 address.
8. `docs/DEPLOYMENT.md` SHALL state which header each platform sets, cite the Railway and Fly sources, and give the exact variables for each platform. The Railway deployment SHALL use `CLIENT_IP_SOURCE=x-real-ip`, the header Railway documents for the client's IP (see design).

### Requirement 9 — Protocol, compatibility and size

#### Acceptance Criteria

1. THE signaling changes SHALL be specified in `.kiro/specs/tether-protocol/requirements.md` and `design.md` before `transport/signal-types.ts` changes.
2. `transport/signal-types.ts` SHALL stay DOM-free and remain the only file the relay imports from `tetherkit-core`.
3. THE minified, gzipped `tetherkit-core` entry SHALL stay below 25 KB (`pnpm size`).
4. A client or relay from before this change SHALL fail safe against the new counterpart. It SHALL never admit a second device, and at worst the old client gets a fresh room or must rescan. The design lists each combination.
5. THE TetherProtocol DataChannel messages SHALL NOT change.

### Requirement 10 — Correctness properties

#### Acceptance Criteria

1. THE following properties SHALL be implemented with fast-check and run by `pnpm test`:
   - **P12** A consumed pairing token never admits a second device.
   - **P13** A resume secret admits only the device it was issued to.
   - **P14** Reopening pairing invalidates the old code, the old token and the old resume secret.
   - **P15** For any spoofed header prefix, the derived client IP equals the proxy-appended address. In `x-real-ip` and `fly-client-ip` modes it equals the configured header, and in `socket` mode the socket address, whatever else the client sends.
2. P12–P14 SHALL run against the real `RoomManager` with a model of the expected pairing state (model-based testing), across random sequences of joins, disconnects, host reloads and reopens.
3. EACH property SHALL include a non-vacuity guard: it asserts that the random runs really exercised claims, refusals and reopens.

### Requirement 11 — Relay test suite

#### Acceptance Criteria

1. `pnpm test` SHALL run a `signaling-relay` test suite covering the room manager, tokens and resume, the rate limiter, client IP, the origin check and the relay frame cap.
2. THE relay SHALL be testable in-process. Building it SHALL not listen, start timers or install signal handlers until asked, so tests can start it on a random port and stop it.
3. THE suite SHALL include a socket-level test that opens 40 connections with spoofed headers in each client IP mode and checks that connections 31–40 are refused with HTTP 429.

### Requirement 12 — Pairing end-to-end test

#### Acceptance Criteria

1. `pnpm test:pairing` SHALL run a Playwright test in `e2e/` against a local relay and app that checks, in order:
   1. A host and a phone link.
   2. A second phone context that opens the same QR URL is refused with the `ROOM_CLAIMED` message, and the host shows a refusal notice.
   3. The first phone reloads, taps Connect and rejoins without scanning.
   4. "Pair a different phone" unpairs the first phone, which shows the `UNPAIRED` message. A new phone with the new QR URL links, and a context that uses the old QR URL is refused.
2. THE existing `pnpm test:layout` SHALL keep passing. Where it reused a QR URL for a second phone, it SHALL now reopen pairing first.

### Requirement 13 — Continuous integration

#### Acceptance Criteria

1. `.github/workflows/ci.yml` SHALL run on every push to `main` and every pull request. In order, it runs `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm size`, `pnpm test:layout` and `pnpm test:pairing`.
2. THE workflow SHALL use read-only repository permissions and no secrets.
3. WHEN a Playwright step fails, THE workflow SHALL upload the Playwright results and screenshots as an artifact.
4. README.md SHALL show the workflow's status badge.
5. THE workflow SHALL also build `signaling-relay/Dockerfile`, because Railway deploys from it and the relay's dependencies change in this spec. (Addition to the requested steps; see design decision D5.)

### Requirement 14 — Reproducible test results

#### Acceptance Criteria

1. EVERY result in `docs/TESTING.md` SHALL name the exact command that reproduces it, and that command SHALL be in the repo.
2. A result that cannot be reproduced by a repo command SHALL be removed, or moved to the manual device checklist and labelled manual.
3. THE pairing and rate-limit results SHALL come from `pnpm test`, `pnpm test:pairing`, and the production check in Requirement 16.

### Requirement 15 — Docs describe pairing exactly

#### Acceptance Criteria

1. README.md and docs/DEVPOST.md SHALL describe pairing as implemented, with no claim the code doesn't back:
   - single-use code and token;
   - the phone's resume secret;
   - claimed rooms and "Pair a different phone";
   - refusal notices;
   - the client IP source.
2. ARCHITECTURE.md and docs/DEPLOYMENT.md SHALL drop the statements this spec makes false: `join_room` "validates the session token", `TRUST_PROXY`, and "Fly-Client-IP / X-Forwarded-For for rate limits".
3. EVERY security claim in these docs SHALL point to the test that backs it (P12–P15, the relay suite, or the pairing e2e).

### Requirement 16 — Production acceptance

#### Acceptance Criteria

1. AFTER deploying, a QR URL reused on a second device SHALL be refused by the production relay, and the host SHALL show the refusal.
2. AFTER deploying, 40 WebSocket connections from one machine to the production relay, with random spoofed `X-Forwarded-For` and `Fly-Client-IP` headers, SHALL be limited after 30.
3. THE measured numbers SHALL be reported, and recorded in `docs/TESTING.md` with the command used.
4. THE production checks SHALL run only with the repository owner's explicit go-ahead at that time, against the owner's own deployment.
