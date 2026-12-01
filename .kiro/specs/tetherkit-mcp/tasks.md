# Implementation Plan — tetherkit-mcp

Every task ends with `pnpm typecheck && pnpm test && pnpm build` green, and adds no failing or skipped tests. Tasks marked **(owner)** need the repository owner. It depends on `pairing-security`, which provides claimed rooms and the resume secret: tasks 1–12 can be built before it, but 13 and 15 assume it.

- [ ] 1. Protocol spec first
  - [ ] 1.1 `.kiro/specs/tether-protocol/requirements.md` Req 3: a controller without WebRTC, or with `relayOnly`, requests the relay on `peer_ready` (this describes today's behaviour plus the option). Req 11: the controller runs headless in Node 22.
    - _Requirements: 3.3, 2_
  - [ ] 1.2 `design.md` Components: `createWebSocket`, `storage`, `relayOnly`, `WebSocketLike`, `KeyValueStore`. Let the spec-sync hook run, and confirm that no TetherProtocol or signaling type changes. Report `pnpm test:pbt` and `pnpm typecheck`.
    - _Requirements: 3.3_

- [ ] 2. Core: an injectable WebSocket
  - [ ] 2.1 `SignalingClient`: numeric ready states, and an optional `createWebSocket` constructor argument. Add a unit test with a fake `WebSocketLike`.
    - _Requirements: 2.1_
  - [ ] 2.2 Pass `createWebSocket` through `TetherControllerOptions` (and `TetherHostOptions`, for symmetry).
    - _Requirements: 2.1_

- [ ] 3. Core: `relayOnly`
  - [ ] 3.1 On `peer_ready`, call `activateRelay(true, 'relay-only')`. Add a unit test with the fake socket: `use_relay` is sent with that reason.
    - _Requirements: 2.4_

- [ ] 4. Core: storage and Node guards
  - [ ] 4.1 `storage` option (`KeyValueStore`): sessionStorage when it exists, otherwise memory. It is used for the resume secret from `pairing-security`.
    - _Requirements: 2.2_
  - [ ] 4.2 Guard every browser global on the controller path.
    - _Requirements: 2.3_
  - [ ] 4.3 `tests/headless-controller.test.ts` (vitest `node` environment): link over the fake relay, then send one action. Run `pnpm size`, which must stay below 25 KB.
    - _Requirements: 2.5, 2.6_

- [ ] 5. Package scaffold
  - [ ] 5.1 `tetherkit-mcp/`:
    - `package.json` (Node ≥ 22.12, ESM; scripts `build`, `typecheck`, `test`, `start`), `tsconfig.json`, and the esbuild bundle to `dist/server.mjs`;
    - add it to `pnpm-workspace.yaml`;
    - dependencies `@modelcontextprotocol/server` 2.x, `zod` 4 and `ws` 8.
    - _Requirements: 1.1, 1.2, 1.4_
  - [ ] 5.2 `src/server.ts` with one tool, `get_status`, which returns "not joined". Logs go to stderr only. A test starts `dist/server.mjs` over stdio with the client SDK and calls `get_status`.
    - _Requirements: 1.5, 1.6_
  - [ ] 5.3 Add the new dependencies to `THIRD_PARTY_NOTICES.md`.
    - _Requirements: 15.2_

- [ ] 6. Signals
  - [ ] 6.1 `paths.ts`: the grammar, the parser and `resolvePath`, safe against prototype keys.
    - _Requirements: 7_
  - [ ] 6.2 `signals.ts`:
    - the ring buffer (1000), the merged `sync`, the counters and subscriptions;
    - `since`, `limit`, `kinds` and `sync` filtering, with changed-keys-only events.
    - _Requirements: 6, 5.7_
  - [ ] 6.3 `signals.pbt.test.ts` (P22).
    - _Requirements: 12.4_

- [ ] 7. Tool wrapper
  - [ ] 7.1 `wrap.ts`:
    - `safeTool` (`safeParse` → readable issues; try/catch → `isError`);
    - `redact()`;
    - the compact one-line-plus-JSON output.
    - Check whether the SDK pre-validates and returns JSON-RPC errors, and choose the registration mode the design describes.
    - _Requirements: 11.1, 11.2, 11.3_
  - [ ] 7.2 Set up `validation.pbt.test.ts` (P21) with the `get_status` schema. Each later tool task adds its schema to this property.
    - _Requirements: 12.3_

- [ ] 8. Session, join and leave
  - [ ] 8.1 `session.ts`:
    - relay URL and Origin resolution;
    - pairing URL and code parsing (core `normalizeRoomCode`);
    - the `ws` factory with Origin and handshake-status capture;
    - the in-memory store;
    - link waiting with `linkedMs`, and the error mapping table.
    - Add units with a fake controller.
    - _Requirements: 4.1–4.6, 4.8_
  - [ ] 8.2 Tools `join_room` (with the single-use description), `leave_room` and the full `get_status`. Add their schemas to P21.
    - _Requirements: 4.7, 5.1, 5.6_

- [ ] 9. Low-level input tools
  - [ ] 9.1 `set_pose`, `set_primary` (with `forMs`), `recenter`.
    - _Requirements: 5.2, 5.3, 5.5_
  - [ ] 9.2 `send_action`: the action-name rule and the 2 KB payload limit. It reports sent, queued or not sent, and uses `ActionResult` when `controller-reliability` is present.
    - _Requirements: 5.4_
  - [ ] 9.3 `get_feedback`. Add every schema to P21.
    - _Requirements: 5.7, 12.3_

- [ ] 10. Motion runner
  - [ ] 10.1 `runner.ts`: the drift-corrected 60 Hz loop, the mutex ("busy" with the remaining time), abort through `extra.signal`, `link-lost`, and releasing primary on every stop. Add units with fake timers.
    - _Requirements: 10_

- [ ] 11. `sweep_pose`
  - [ ] 11.1 `planSweep` (pure) and `sweep.pbt.test.ts` (P19).
    - _Requirements: 8.3, 12.1_
  - [ ] 11.2 The `sweep_pose` tool: trace capture tagged with the pose, max-preserving downsampling to 120 points, and peaks. Add its schema to P21.
    - _Requirements: 8.1, 8.2_

- [ ] 12. `seek_signal`
  - [ ] 12.1 `createSeeker` (a pure reducer: scan, climb, hold, done; the fresh-sample rule; re-measuring the best pose; clamping to the box) and `seek.pbt.test.ts` (P20) with non-vacuity counters.
    - _Requirements: 9.1–9.6, 12.2_
  - [ ] 12.2 The `seek_signal` tool and its summary. Add its schema to P21.
    - _Requirements: 9.7_

- [ ] 13. End to end and CI
  - [ ] 13.1 e2e global setup exports `E2E_RELAY_URL`. Add `@modelcontextprotocol/client` to `e2e` dev dependencies.
    - _Requirements: 14.1_
  - [ ] 13.2 `e2e/tests/mcp.spec.ts` follows Req 14.1: the deck, join, a link within 1 s, `slide_next` → 2/5, the feedback (`slideIndex`, vibration `[14]`), one `isError` call, and leave. Add `test:mcp` scripts (root and `e2e`).
    - _Requirements: 3.2, 14.1_
  - [ ] 13.3 Add a CI step `pnpm test:mcp` after `pnpm build`.
    - _Requirements: 14.2_

- [ ] 14. Registration in Kiro
  - [ ] 14.1 **(owner)** Add `tetherkit` to `.kiro/settings/mcp.json` next to `playwright`. This is `command: node`, `args: ["tetherkit-mcp/dist/server.mjs"]`, `env.TETHERKIT_RELAY_URL: ws://localhost:8797/tether-signal`. The agent's write to this path is blocked by a permission rule. Then check under Output → "Kiro - MCP Logs" that the tools appear.
    - _Requirements: 13_

- [ ] 15. Acceptance runs and docs
  - [ ] 15.1 **(owner)** Start the relay (8797), phantom-beam (5174) and tether-deck (5183) dev servers with the commands in the design.
  - [ ] 15.2 tether-deck run: slide 3 by actions, the laser aimed and held, and the Playwright MCP confirming `3/5` and lit pixels on `canvas.laser-overlay`. Record the numbers.
    - _Requirements: 16.2_
  - [ ] 15.3 phantom-beam run: the agent hunts using only phone-side signals and banishes at least one ghost. Afterwards, the Playwright MCP confirms the result. Tune and freeze the seek defaults (D6), and record the numbers listed in Req 16.1.
    - _Requirements: 16.1_
  - [ ] 15.4 `docs/MCP.md` (under one page: setup, tools, both runs with numbers) and a README link.
    - _Requirements: 15.1, 15.3, 16.3_
  - [ ] 15.5 Update `.kiro/steering/project-status.md`. Plan step 4 is done, and the Kiro write-up now has MCP evidence.
