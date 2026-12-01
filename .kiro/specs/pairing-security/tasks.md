# Implementation Plan — pairing-security

Order: the P0 fix first (tasks 1–8), then the client IP work, then tests, CI and docs. Tasks marked **(owner)** need the repository owner: a Railway setting or an explicit go-ahead for production checks.

- [x] 0. Prerequisite: land the phone-layout work (commit and push), so it doesn't mix with this spec. It is blocked on `.kiro/settings/mcp.json`.

- [x] 1. Protocol spec first
  - [x] 1.1 `.kiro/specs/tether-protocol/requirements.md`:
    - Rewrite Req 1: single-use pairing, the resume secret, claimed rooms, reopen, refusal notices, the host key.
    - Rewrite Req 10.2: the client IP source, and the IPv6 /64 key.
    - Rewrite Req 10.4: hash every secret.
    - _Requirements: 9.1_
  - [x] 1.2 `.kiro/specs/tether-protocol/design.md`:
    - The signaling contract: the new and changed messages and error codes.
    - The controller fatal codes, Error Handling (reconnect with the resume secret), the Correctness Properties rows P12–P15, and the Testing Strategy (relay suite, pairing e2e, CI).
    - _Requirements: 9.1, 10.1_
  - [x] 1.3 Let the spec-sync hook run, then reconcile and report `pnpm test:pbt` and `pnpm typecheck`.
    - _Requirements: 9.1_

- [x] 2. Wire types (`tetherkit-core/src/transport/signal-types.ts`)
  - [x] 2.1 Add `PairingState`, `PairingRefusal`, `ROOM_CLAIMED`, `UNPAIRED`, `reopen_pairing`, `pairing_opened`, `pairing_claimed` and `pairing_refused`.
  - [x] 2.2 Change `register_host.resume` to `{roomId, hostKey}`, add `join_room.resume`, and add `room_created.{hostKey, pairing}` (with an optional `token`) and `joined.resume`.
  - [x] 2.3 Keep the file DOM-free.
    - _Requirements: 9.1, 9.2_

- [x] 3. Make the relay testable in-process
  - [x] 3.1 Add `vitest` and `fast-check` (the same versions as core), a `test` script and `tests/` in the relay's tsconfig.
    - _Requirements: 11.1_
  - [x] 3.2 Split `server.ts` into `config.ts`, `relay.ts` (`createRelay`, with `listen` and `close`) and a thin entry point. The esbuild entry and the Dockerfile stay unchanged.
    - _Requirements: 11.2_
  - [x] 3.3 `rate-limiter.test.ts` (fake clock).
    - _Requirements: 11.1_

- [x] 4. Pairing in the relay
  - [x] 4.1 `pairing.ts` `decideJoin()`, the pure decision table.
    - _Requirements: 1.1–1.3, 2.4, 3.1, 4.4_
  - [x] 4.2 `RoomManager`:
    - the code map with retired codes (at most 8), the host key, pairing open or claimed, and the resume secret;
    - `reopenPairing()`, the `pairing_*` notices, and `UNPAIRED` to the attached phone;
    - a failed join keeps the peer's current room;
    - all secrets hashed and compared in constant time.
    - _Requirements: 1, 2.1, 2.4, 2.5, 3, 4.2–4.4, 4.6, 5.1, 5.2, 7_
  - [x] 4.3 `relay.ts`: validate and route `join_room.resume`, `register_host.resume.hostKey` and `reopen_pairing` (host only, counted as a room operation).
    - _Requirements: 4.6, 7.2_
  - [x] 4.4 `room-manager.test.ts`: one example for each decision-table row, plus host resume, grace, sweep and the `REPLACED` reload case.
    - _Requirements: 11.1_
  - [x] 4.5 `pairing.pbt.test.ts`: P12–P14 as a model-based `fc.commands` test (at least 200 runs) with non-vacuity counters.
    - _Requirements: 10.1–10.3_

- [x] 5. Host (`tetherkit-core/src/host.ts`)
  - [x] 5.1 Storage `{roomId, hostKey, token?}`, and resume with the host key.
    - _Requirements: 7.1, 7.2_
  - [x] 5.2 `HostState.pairing` and `refusals`. `joinUrl` is null while claimed. Handle `pairing_claimed`, `pairing_opened` and `pairing_refused`.
    - _Requirements: 4.5, 5.3, 6_
  - [x] 5.3 `reopenPairing()`.
    - _Requirements: 4.2_

- [x] 6. Phone (`tetherkit-core/src/controller.ts`)
  - [x] 6.1 Store the resume secret under `tetherkit:pair:<roomId>` and send it on every join, reconnect and return to the foreground.
    - _Requirements: 2.2, 2.3_
  - [x] 6.2 `FATAL_ERRORS` entries for `ROOM_CLAIMED` and `UNPAIRED`, and delete the stored secret on `UNPAIRED`, `ROOM_NOT_FOUND` and `ROOM_EXPIRED`.
    - _Requirements: 2.6, 3.3, 4.3_
  - [x] 6.3 `pnpm size`: core below 25 KB. Record the before and after sizes.
    - _Requirements: 9.3_

- [x] 7. Pairing UI (`tetherkit-core/src/react/PairingCard.tsx`)
  - [x] 7.1 The states in the design table:
    - no QR, code or "Show QR" while claimed;
    - never re-expand on disconnect;
    - "Show QR" kept for the open room with a Virtual Phone.
    - _Requirements: 6.1–6.4_
  - [x] 7.2 "Pair a different phone" with an inline confirmation, and the refusal notice (`role="status"`, SVG icons only).
    - _Requirements: 4.1, 5.4_
  - [x] 7.3 Check tether-deck and phantom-beam on the projector-sized host view (Playwright MCP) and fix anything broken.
    - _Requirements: 6.5_

- [x] 8. End-to-end pairing
  - [x] 8.1 e2e helpers:
    - the new storage shape in `openHost`;
    - a `reopenPairing(host)` helper;
    - a fixture that fails on page and console errors;
    - the CI timeouts and workers;
    - the `WebRtcHideLocalIpsWithMdns` launch flag.
    - _Requirements: 12_
  - [x] 8.2 `layout.spec.ts`: reopen pairing before the relay-only phone joins.
    - _Requirements: 12.2_
  - [x] 8.3 `pairing.spec.ts`, the four steps in Req 12.1, and the `test:pairing` scripts (root and `e2e`).
    - _Requirements: 12.1_

- [x] 9. Client IP
  - [x] 9.1 `client-ip.ts`:
    - `clientIp()` with the four sources, the right-to-left hop count, `net.isIP` validation and the socket fallback;
    - `rateLimitKey()` (IPv4-mapped → IPv4, IPv6 → /64).
    - _Requirements: 8.1–8.4, 8.7_
  - [x] 9.2 `config.ts`:
    - `CLIENT_IP_SOURCE` and `TRUSTED_PROXY_HOPS`;
    - `TRUST_PROXY` alone makes the relay refuse to start, and together with `CLIENT_IP_SOURCE` it is ignored with a warning;
    - a startup log and the platform warning.
    - _Requirements: 8.5, 8.6_
  - [x] 9.3 `client-ip.test.ts`, `client-ip.pbt.test.ts` (P15) and `config.test.ts`.
    - _Requirements: 10.1_
  - [x] 9.4 `relay.test.ts` on a random port:
    - the origin check, the frame cap and the signal size cap, and `/healthz`;
    - the claim → refuse → reopen flow over sockets;
    - 40 spoofed connections in each mode, with connections 31–40 getting 429.
    - _Requirements: 11.1, 11.3_

- [x] 10. CI
  - [x] 10.1 `.github/workflows/ci.yml`:
    - install, typecheck, test, build, size, `test:layout`, `test:pairing` and the relay `docker build`;
    - read-only permissions, and an artifact upload on failure;
    - action majors checked against their release pages.
    - _Requirements: 13.1–13.3, 13.5_
  - [x] 10.2 Add the CI badge to README.md. Push a `pairing-security` branch and get CI green there before `main`.
    - _Requirements: 13.4_

- [ ] 11. Reproducible `docs/TESTING.md`
  - [ ] 11.1 `e2e/tests/flows.spec.ts` (`pnpm test:flows`): the deck and phantom-beam rows mapped in the design table. **Deferred** (2026-12-01): these rows are labelled "manual" in `docs/TESTING.md`.
    - _Requirements: 14.1_
  - [ ] 11.2 `phantom-beam/scripts/balance.ts` (`pnpm --filter phantom-beam sim`) and `tetherkit-core/scripts/filter-compare.ts` (`pnpm --filter tetherkit-core bench:filter`). Regenerate both tables from their output. **Deferred** (2026-12-01): these rows are labelled "manual" in `docs/TESTING.md`.
    - _Requirements: 14.1_
  - [x] 11.3 `e2e/scripts/probe-relay.ts --url --origin`, owner-run.
    - _Requirements: 16.2_
  - [x] 11.4 Rewrite `docs/TESTING.md`:
    - a command for every result, with the measured numbers;
    - remove the reuse-bug row;
    - move positional voice to the manual list;
    - add the relay suite and the pairing e2e.
    - _Requirements: 14.1–14.3_

- [x] 12. Docs and deployment config
  - [x] 12.1 README.md and docs/DEVPOST.md describe pairing exactly, and each security claim points to its test.
    - _Requirements: 15.1, 15.3_
  - [x] 12.2 ARCHITECTURE.md: fix the pairing and relay statements (`join_room` validation, `sessionToken`, nanoid, rate-limit wording).
    - _Requirements: 15.2_
  - [x] 12.3 docs/DEPLOYMENT.md:
    - the client IP section with the Railway and Fly sources, and the variables for each platform;
    - the rollout order;
    - remove `TRUST_PROXY`.
    - In `fly.toml`, set `CLIENT_IP_SOURCE=fly-client-ip`.
    - _Requirements: 8.8, 15.2_

- [x] 13. Rollout and production acceptance
  - [x] 13.1 **(owner)** In Railway, add `CLIENT_IP_SOURCE=x-real-ip` and keep `TRUST_PROXY=1` until 13.4.
    - _Requirements: 8.8_
  - [x] 13.2 Fast-forward `main`, then wait for the Pages deploy and the Railway deploy, and check `/healthz`.
  - [x] 13.3 **(owner go-ahead)** Run against production:
    - `pnpm test:pairing` with `E2E_DECK_URL` and `E2E_PHANTOM_URL`, to check that a reused QR URL is refused and the host shows it;
    - `probe-relay.ts` with 40 connections and spoofed `X-Forwarded-For` and `Fly-Client-IP` headers, expecting limits after 30.
    - Report the numbers and record them in `docs/TESTING.md`.
    - _Requirements: 16.1–16.4_
  - [x] 13.4 **(owner)** Remove `TRUST_PROXY` from Railway.
    - _Requirements: 8.5_
  - [x] 13.5 Update `.kiro/steering/project-status.md`: the P0 and P1 issues closed, with the evidence.
