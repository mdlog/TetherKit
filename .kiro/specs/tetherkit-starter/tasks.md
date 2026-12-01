# Implementation Plan — tetherkit-starter

Every task ends with `pnpm typecheck && pnpm test && pnpm build` green. Tasks marked **(owner)** need the repository owner. This spec doesn't depend on the other open specs. If it lands first, it creates the minimal CI workflow (task 6.1).

- [ ] 1. Workspace
  - [ ] 1.1 Add `templates/starter` and `examples/*` to `pnpm-workspace.yaml`, and add `examples/README.md` (no `package.json`).
    - _Requirements: 5.5, 9.1_
  - [ ] 1.2 Check that `docker build -f signaling-relay/Dockerfile .` still passes. Note that the next push redeploys the relay (watched workspace and lockfile).
    - _Requirements: 9.2_

- [ ] 2. `ControllerGate` in the UI kit
  - [ ] 2.1 `tetherkit-core/src/react/ControllerGate.tsx` with today's `ControllerApp` behaviour and the `exposeForTests` flag. Export it from `react/index.ts`. Record the `tetherkit-core/react` size before and after (`pnpm size`).
    - _Requirements: 4.3, 4.4_
  - [ ] 2.2 (optional, D3) Migrate tether-deck and phantom-beam `ControllerApp.tsx` to `ControllerGate`. `pnpm test:layout` must stay green, and the production builds must not contain `__tetherController`.
    - _Requirements: 4.3_

- [ ] 3. Template
  - [ ] 3.1 `templates/starter` scaffold:
    - `package.json` (`tetherkit-starter`, private; React, React DOM and `tetherkit-core` only);
    - `tsconfig.json`, `vite.config.ts` with the `create-app` port markers (5180 and 4180), `index.html`;
    - `.env.example`, `public/_headers`, `public/_redirects`, `public/favicon.svg`, `README.md`;
    - `src/main.tsx`, `src/env.ts`, `src/shared/app-protocol.ts`, `src/vite-env.d.ts`.
    - _Requirements: 3.3–3.5_
  - [ ] 3.2 Host: `HostApp.tsx` (pairing card, HUD, emulator, linked burst, counter; action → feedback; connect → sync) and `PoseCard.tsx` (rAF, DOM transform, held highlight).
    - _Requirements: 1_
  - [ ] 3.3 Phone: `ControllerApp.tsx` with `ControllerGate`, the status bar, the touch-mode `TouchPad` and the TAP `HoldButton` (action on press, `primaryHeld` while held). Add `styles.css`.
    - _Requirements: 2.1–2.4_
  - [ ] 3.4 Manual check through the Virtual Phone with `pnpm --filter tetherkit-starter dev` **(owner starts the server)**: link, drag, tap → counter and vibration.
    - _Requirements: 6.2_

- [ ] 4. Line budget
  - [ ] 4.1 `scripts/create-app/lib.mjs`: `countCodeLines()` and `findForbidden()`.
  - [ ] 4.2 `scripts/create-app.test.mjs` with the template-budget case. Add the root scripts `test:scripts` and `test` (`pnpm -r test && pnpm test:scripts`).
    - _Requirements: 3.1, 4.2, 7.5_

- [ ] 5. `create-app`
  - [ ] 5.1 `lib.mjs`: `validateName`, `ensureInWorkspace`, `pickPorts`, and the rewrite table with marker checks. Add their fixture tests to `create-app.test.mjs`.
    - _Requirements: 5.3–5.5, 5.7, 7.3_
  - [ ] 5.2 `scripts/create-app.mjs`:
    - argument parsing (dropping a leading `--`), `--help`, `--dry-run`, `--no-workspace`;
    - the temporary-folder write and rename, and the workspace file written last;
    - exit codes, and the printed summary with next commands.
    - Add the root script `create-app`.
    - _Requirements: 5.1, 5.2, 5.6, 5.8, 5.9_
  - [ ] 5.3 Tests:
    - the CLI rejection cases;
    - generate into the OS temp folder, link `node_modules`, run `tsc` and `vite build`, and check the output;
    - lockfile and workspace hashes unchanged.
    - _Requirements: 7.1–7.4_

- [ ] 6. Browser checks and CI
  - [ ] 6.1 If `.github/workflows/ci.yml` doesn't exist, add the minimal workflow from the design. Otherwise add the `test:starter` step.
    - _Requirements: 9.2_
  - [ ] 6.2 `e2e`: teach `startStack` about `tetherkit-starter`. Add `tests/starter.spec.ts` (`pnpm test:starter`: link, drag → transform changes, TAP → "1 taps" on both sides, the vibration `[30]` received, no console errors). Add the root and `e2e` scripts.
    - _Requirements: 9.4_
  - [ ] 6.3 `layout.spec.ts`: add the starter phone at every size, with main action "TAP".
    - _Requirements: 2.5, 9.3_
  - [ ] 6.4 Update `controller-reliability` tasks 2.6 and 3.5 to include the starter.

- [ ] 7. Documentation
  - [ ] 7.1 `docs/BUILD_YOUR_OWN.md`: steps 1–6, with the feature-map table and file paths.
    - _Requirements: 8.1, 8.3_
  - [ ] 7.2 README "Build your own" section after the app table, with the measured line count.
    - _Requirements: 8.4_

- [ ] 8. Acceptance
  - [ ] 8.1 Time `pnpm create-app demo` and `pnpm install` (and optionally a fresh clone and install in `/tmp`).
    - _Requirements: 10.1, 10.3_
  - [ ] 8.2 **(owner)** Start `pnpm --filter demo dev` in a terminal. Use `RELAY_URL=http://localhost:<free>` here, because 8787 is another local service.
    - _Requirements: 10.1_
  - [ ] 8.3 Playwright MCP (with `--ignore-https-errors`):
    - host → Try Virtual Phone → drag → TAP ×2;
    - a desktop screenshot and a phone (iframe) screenshot;
    - the time to the first acknowledged tap.
    - Report which MCP path was used.
    - _Requirements: 10.2, 10.3_
  - [ ] 8.4 Add the measured times to `docs/BUILD_YOUR_OWN.md`.
    - _Requirements: 8.2, 10.3_
  - [ ] 8.5 Clean up: delete `examples/demo`, run `pnpm install`, and confirm that `git status` shows no lockfile or workspace change.
    - _Requirements: 10.4_
  - [ ] 8.6 Update `.kiro/steering/project-status.md`: plan step 6 done, with the line count and the timings.
