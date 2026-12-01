# Design Document — tetherkit-starter

## Overview

| Piece | What it is |
| --- | --- |
| `templates/starter/` | A workspace package, `tetherkit-starter`. It is the two existing apps with everything app-specific removed: one pose object, one counter, one button. About 107 lines of app code (estimate below; the budget is 120) |
| `ControllerGate` | A new `tetherkit-core/react` component. It absorbs the 47-line controller entry that both apps duplicate today. Without it, the starter would spend about 15 of its lines on boilerplate |
| `scripts/create-app.mjs` | Plain Node ESM with no dependencies. It copies the template, rewrites names and ports, and makes sure the app is in the workspace. Its pure helpers live in `scripts/create-app/lib.mjs` so they can be tested |
| `scripts/create-app.test.mjs` | `node:test`, run by the root `pnpm test`. It generates an app into the OS temp folder, then typechecks and builds it without touching the lockfile |
| `e2e/tests/starter.spec.ts` | `pnpm test:starter`: the Virtual Phone round trip. The starter also joins `pnpm test:layout` |
| Docs | `docs/BUILD_YOUR_OWN.md` and a README "Build your own" section |

## The template

### Files

| File | Counts toward the budget | Estimate (code lines) |
| --- | --- | --- |
| `src/main.tsx`: role split, lazy roles (copied from the apps) | yes | 11 |
| `src/env.ts`: `SIGNALING_URL`, `ICE_SERVERS`, `CONTROLLER_URL` (same as the apps) | yes | 5 |
| `src/shared/app-protocol.ts`: `APP_ID`, `APP_TITLE`, `StarterAction`, `StarterSync`, `initialSync` | yes | 9 |
| `src/host/HostApp.tsx`: host, counter, action → feedback, connect → sync, layout | yes | 40 |
| `src/host/PoseCard.tsx`: the pose object, driven in a rAF loop | yes | 18 |
| `src/controller/ControllerApp.tsx`: `ControllerGate`, status bar, trackpad, big button | yes | 24 |
| **Total** | | **≈ 107 / 120** |
| `src/styles.css`: layout of both roles and the pose card | CSS budget | ≈ 35 / 40 |
| `src/vite-env.d.ts`, `index.html`, `vite.config.ts`, `package.json`, `tsconfig.json`, `.env.example`, `public/_headers`, `public/_redirects`, `public/favicon.svg`, `README.md` | setup, listed only | — |

- No `vercel.json` (Req 3.5).
- The protocol file is named `app-protocol.ts` rather than `<name>-protocol.ts`, so the generator never renames files. It still matches the steering pattern `src/shared/*-protocol.ts`.

### Host sketch (the shape, not final code)

```tsx
export default function HostApp() {
  const { host, state } = useTetherHost({ app: APP_ID, signalingUrl: SIGNALING_URL, controllerUrl: CONTROLLER_URL, iceServers: ICE_SERVERS });
  const [taps, setTaps] = useState(0);
  const tapsRef = useRef(0);
  // Action in → state change → feedback out (same pattern as tether-deck's handleAction).
  useEffect(() => host.onAction((action) => {
    if (action.action !== StarterAction.tap) return;
    tapsRef.current += 1;
    setTaps(tapsRef.current);
    host.sendFeedback({ vibratePattern: [30], syncState: { taps: tapsRef.current } });
  }), [host]);
  // Full state on every (re)connect.
  useEffect(() => host.onConnect(() => host.sendFeedback({ syncState: { taps: tapsRef.current } })), [host]);
  const emulatorOpen = state.emulatorUrl !== null;
  return (
    <div className="st-host">
      <header className="st-bar"><strong>{APP_TITLE}</strong><TelemetryHud state={state} /></header>
      <main className="st-stage">
        <PoseCard host={host} />
        <p className="st-count" aria-live="polite">{taps} taps</p>
        <PairingCard state={state} emulatorOpen={emulatorOpen}
          onToggleEmulator={() => (emulatorOpen ? host.stopEmulator() : void host.startEmulator())} />
      </main>
      <VirtualPhoneEmulator src={state.emulatorUrl} onClose={() => host.stopEmulator()} />
      <LinkedBurst state={state} />
    </div>
  );
}
```

`PoseCard` follows the tech rule against per-frame React state:

```tsx
export function PoseCard({ host }: { host: TetherHost }) {
  const ref = useRef<HTMLDivElement>(null);
  useAnimationFrame(() => {
    const frame = host.getLatestFrame();
    const live = host.isConnected;
    const el = ref.current;
    if (!el) return;
    el.style.transform = live ? `rotateY(${frame.nx * 45}deg) rotateX(${frame.ny * 35}deg) rotateZ(${frame.roll * -30}deg)` : '';
    el.classList.toggle('is-held', live && frame.primaryHeld);
  });
  return <div ref={ref} className="st-pose" aria-label="Phone pose"><span>{APP_TITLE}</span></div>;
}
```

- A CSS 3D card with `perspective` on its parent. It has no Three.js (decision D4).
- Its `transform` is what `pnpm test:starter` reads to see the pose move.

### Phone sketch

```tsx
export default function ControllerApp() {
  const { controller, state } = useTetherController({ signalingUrl: SIGNALING_URL, iceServers: ICE_SERVERS });
  const sync = useSyncState(controller, initialSync);
  return (
    <ControllerGate controller={controller} state={state} appName={APP_TITLE} exposeForTests={import.meta.env.DEV}>
      <div className="st-phone">
        <ControllerStatusBar controller={controller} state={state} />
        {state.inputSource === 'touch' && (
          <TouchPad controller={controller} trackpad className="st-pad" label="Aim trackpad"><PoseDot controller={controller} /></TouchPad>
        )}
        <HoldButton className="st-button" label="TAP" sublabel={`${sync.taps} taps`} hotkey=" "
          onHoldChange={(held) => { controller.setPrimaryHeld(held); if (held) controller.sendAction(StarterAction.tap); }} />
      </div>
    </ControllerGate>
  );
}
```

- One press sends one discrete action, and holding sets `primaryHeld` in the sensor frames. One button therefore teaches both kinds of upstream input.
- It is the shared `HoldButton`, so it has the Space hotkey and pointer capture.
- The `TouchPad` appears only in touch mode (Req 2.3). That covers the Virtual Phone, gyro denied, and in-app browsers.

## `ControllerGate` (`tetherkit-core/src/react/ControllerGate.tsx`)

```ts
export interface ControllerGateProps {
  controller: TetherController;
  state: ControllerState;
  appName: string;
  tagline?: string;
  logo?: ReactNode;
  /** LinkedFlash label; default "Linked!". */
  linkedLabel?: string;
  /** EdgeGlow colour; default the theme accent. */
  glowColor?: string;
  /** Sets window.__tetherController (pass import.meta.env.DEV; never true in production builds). */
  exposeForTests?: boolean;
  /** The controller UI, shown once a connection attempt has started. */
  children: ReactNode;
}
```

- Its behaviour is exactly today's `ControllerApp` in both apps:
  - `TetherController.targetFromSearch()` is read once;
  - for an emulator target, it runs `connectFromGesture` and unlocks audio on the first `pointerdown`;
  - `showConnect = status === 'idle' || (status === 'error' && target?.kind !== 'emulator')`;
  - it renders `EdgeGlow` and `LinkedFlash`, plus either `ConnectScreen` or `children`.
- **Dev-only hook.** The core stays free of `import.meta.env`: the app passes the flag. A production build of the starter must not contain `__tetherController`, which the same check used for the two apps verifies (grep of `dist`).
- **The two apps (D3).** Migrating tether-deck and phantom-beam to `ControllerGate` is a separate, optional task. It removes about 70 duplicated lines and must keep `pnpm test:layout` green. phantom-beam keeps its own `useTetherController` options (pipeline ranges), its glow colour and its "EMF LINKED" label.

## `pnpm create-app`

### CLI

```
pnpm create-app <name> [--dir <dir>] [--no-workspace] [--dry-run] [--help]
```

- The root script is `"create-app": "node scripts/create-app.mjs"`.
- `--dir` defaults to `examples`. It is relative to the repo root, or absolute.
- A literal `--` in `argv` is dropped.

### Steps

1. **Parse and validate** (`lib.mjs`):
   - `validateName(name, existingPackageNames)` checks the pattern `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` with 2–40 characters.
   - Reserved names: `tetherkit-core`, `signaling-relay`, `tether-deck`, `phantom-beam`, `e2e`, `tetherkit-mcp`, `tetherkit-starter`, `templates`, `examples`, `scripts`, `docs`, `node_modules`, `test`.
   - Names already used by a package in any workspace folder are also rejected.
   - The relay accepts any app id matching `^[\w.-]{1,64}$`, so every valid name is a valid app id.
2. **Resolve the target** `<dir>/<name>`, and reject (exit 2, nothing written) when:
   - it exists;
   - a path segment is `node_modules` or `.git`;
   - it is outside the repo root and `--no-workspace` is not given.
3. **Pick ports** with `pickPorts({ claimed, isFree })`:
   - `claimed` holds every number found by `/\b(?:port|PORT)\b[^\n]*?\b(\d{4,5})\b/g` in the workspace packages' `vite.config.ts` files, plus 5173, 5174, 4173, 4174.
   - `isFree(p)` binds `0.0.0.0:p` and releases it, because Vite runs with `host: true`.
   - The dev port is the first free one in 5180–5299. The preview port is `dev − 1000` if free, otherwise the first free one in 4180–4299.
4. **Copy and rewrite** the template into `<dir>/.<name>.tmp-<random>`:
   - Walk the template's files, skipping `node_modules`, `dist`, `.vite`, `.env*` except `.env.example`, `*.local` and symlinks.
   - Rewrite exact markers, so each rewrite is checked:

   | File | Rewrite |
   | --- | --- |
   | `package.json` | `name`, and `description` set to "TetherKit app generated from templates/starter" |
   | `src/shared/app-protocol.ts` | the `APP_ID = 'tetherkit-starter'` and `APP_TITLE = 'TetherKit Starter'` lines (the title becomes the name) |
   | `index.html` | `<title>` |
   | `vite.config.ts` | the two lines ending in `// create-app: dev-port` and `// create-app: preview-port` |
   | `tsconfig.json` | `extends`, set to `path.relative(target, repoRoot/tsconfig.base.json)` |
   | `README.md` | the name, plus one "Generated from templates/starter" line |

   - A missing marker is a template bug. The generator exits 1 and removes the temporary folder, and the test catches this.
5. **Workspace** (`ensureInWorkspace(yamlText, relPath)`):
   - Parse only the `packages:` list (lines `  - <pattern>`).
   - Matching: a pattern equal to `relPath`, `<parent>/*` for one level, or `<prefix>/**`.
   - If it matches, nothing changes. Otherwise insert `  - <relPath>` after the last list item and return the new text; every other line stays byte-identical.
   - It is skipped with `--no-workspace`.
6. **Rename** the temporary folder to the target. Write the workspace file last, and only if it changed.
7. **Print:**

```
Created examples/my-app (13 files). You own 107 lines of app code and 35 lines of CSS.

Next:
  pnpm install
  pnpm --filter my-app dev        → https://localhost:5181/   (click "Try Virtual Phone")

Real phone: run `pnpm --filter signaling-relay dev` in another terminal (if port 8787 is taken,
use PORT=<p> there and RELAY_URL=http://localhost:<p> for the app), then open the app through
your LAN IP or an HTTPS tunnel. See docs/BUILD_YOUR_OWN.md, step 6.
```

**Exit codes:** 0 success; 2 usage or rejection (one line `create-app: <reason>`, plus the rule); 1 unexpected error.

### Workspace layout (D2)

- `pnpm-workspace.yaml` gains `templates/starter` and `examples/*` once, in this spec. Apps generated into the default `examples/` then need no workspace edit.
- `examples/README.md` says that folder is for generated apps. It has no `package.json`, so pnpm ignores it.
- This changes `pnpm-workspace.yaml` and `pnpm-lock.yaml`, both watched paths on Railway, so the first push redeploys the relay and clears its in-memory rooms. That happens once.

## Line budget (`scripts/create-app/lib.mjs` `countCodeLines(dir)`)

- A line counts unless, after trimming, it is empty or comment-only:
  - it starts with `//`, `/*`, `*` or `*/`;
  - it is a JSX comment `{/* … */}`.
- Files counted: `src/**/*.ts`, `src/**/*.tsx` (not `*.d.ts`). CSS is counted separately in `src/**/*.css`.
- The result is `{ code, css, files: [{ path, lines }] }`.
- Comment lines are free on purpose: the starter is also documentation.
- Forbidden identifiers (Req 4.2) are found with a word-boundary regex over the same files.

## Tests

### `scripts/create-app.test.mjs` (`node --test`)

| Case | How |
| --- | --- |
| Template budget | `countCodeLines('templates/starter')`: code ≤ 120, CSS ≤ 40, no forbidden identifiers |
| Name rules | A table of valid names (`ab`, `my-app`, `a1-b2`) and invalid ones (`A`, `-a`, `a-`, `a--b`, `my_app`, `a/b`, `..`, 41 characters, `tether-deck`, `examples`) |
| Workspace edit | Fixtures for: already matched by `examples/*` (unchanged); not matched (one line added, other lines byte-equal); applied twice (idempotent); a file with `allowBuilds:` and other sections (untouched) |
| Ports | `pickPorts` with an injected `isFree` and claimed sets: skips claimed and busy ports, falls back for preview, fails clearly when the range is exhausted |
| Rejections | Run the CLI on: an existing folder, `--dir node_modules/x`, an outside `--dir` without `--no-workspace`, and a bad name. Each exits 2, with no new files and no temporary folder left behind |
| Generate and build | `create-app demo-app --dir <os.tmpdir()/tk-…> --no-workspace`. Then symlink `node_modules` to `templates/starter/node_modules` (`tetherkit-core` resolves through the template's workspace link). Run that `node_modules/.bin/tsc -p tsconfig.json` and `vite build` in the app. Assert `dist/index.html`, the budget, no `tetherkit-starter` (except the README line), the rewritten `APP_ID`, the ports and `extends`, and no `node_modules` or `dist` copied from the template |
| Repo untouched | SHA-256 of `pnpm-lock.yaml` and `pnpm-workspace.yaml` before and after the whole file |

- Root scripts:
  - `"test": "pnpm -r test && pnpm test:scripts"`
  - `"test:scripts": "node --test scripts/"`
- Expected runtime is 10–15 s, mostly `tsc` over the template and core sources.

### `e2e/tests/starter.spec.ts` (`pnpm test:starter`)

1. `startStack(['tetherkit-starter'])`. `startStack` learns that this app lives in `templates/starter`; it already starts apps by package name.
2. Open the host and click "Try Virtual Phone". Use `frameLocator('iframe[title="TetherKit virtual phone controller"]')`.
3. Wait for the phone's status-bar badge to show EMULATOR, and the host HUD to show EMULATOR.
4. Read `.st-pose`'s computed transform. Drag the phone's trackpad 80 px to the right with the mouse. The transform must change.
5. Install a feedback spy through the dev hook: `frame.evaluate(() => window.__tetherController.onFeedback(…))`. Press TAP. The host must show "1 taps", the phone button "1 taps", and the spy must hold `vibratePattern` `[30]`.
6. Fail on any page error or console error.

`pnpm test:layout` gains a starter test: QR pairing over P2P, main action "TAP", all six phone sizes (landscape once `controller-reliability` adds it).

## CI

- `.github/workflows/ci.yml` is created by `pairing-security` task 10. If this spec lands first, it adds a minimal workflow with:
  - `actions/checkout`, `pnpm/action-setup` and `actions/setup-node` (Node 22, pnpm cache);
  - `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm size`;
  - `pnpm test:layout` and `pnpm test:starter`, with Chrome from the runner.
- The other spec extends it later.
- **Relay Docker image.** The `pnpm install --frozen-lockfile --filter signaling-relay...` step in `signaling-relay/Dockerfile` must still pass with two more workspace entries. On 2026-12-01 it passed with `e2e` in the workspace, and `e2e`'s manifest was not copied. This is rechecked with `docker build` in task 1.2.

## Docs

### `docs/BUILD_YOUR_OWN.md` (about 1.5 pages)

1. **Create** (1 min): `pnpm create-app my-app`, then `pnpm install`.
2. **Run** (1 min): `pnpm --filter my-app dev`, open the URL, accept the self-signed certificate, click "Try Virtual Phone", drag, press TAP.
3. **Read the pose** (2 min): edit `PoseCard.tsx`, for example map `nx` to `translateX`. Explain `getLatestFrame()` and why it isn't React state.
4. **Send an action** (2 min): add a `reset` action to `app-protocol.ts`, a button on the phone, and a case in `onAction`.
5. **Send feedback** (2 min): change the pattern, add `audioCue: 'tick'`, and explain the iOS fallback and `syncState`.
6. **Pair a real phone** (2 min): run the relay, then open through the LAN IP or a tunnel (`DEV_ALLOWED_HOSTS`, `DEV_HTTPS=0` behind a tunnel). Explain single-use pairing and "Pair a different phone" once `pairing-security` lands.
7. **Measured on this machine**: the acceptance timings (Req 10.3).
8. **Feature map**:

| Skeleton feature | Core API | Starter | tether-deck | phantom-beam |
| --- | --- | --- | --- | --- |
| Pairing card, QR, room code | `useTetherHost`, `PairingCard` | `src/host/HostApp.tsx` | `src/host/HostApp.tsx` | `src/host/HostApp.tsx` ("Pair your EMF reader") |
| Virtual Phone | `host.startEmulator()`, `VirtualPhoneEmulator` | `HostApp.tsx` | `HostApp.tsx` | `HostApp.tsx` |
| Connect flow | `ControllerGate` (`ConnectScreen`, `LinkedFlash`, `EdgeGlow`) | `src/controller/ControllerApp.tsx` | `src/controller/ControllerApp.tsx` | `src/controller/ControllerApp.tsx` |
| Read the pose | `host.getLatestFrame()` in rAF | `src/host/PoseCard.tsx` | `src/host/LaserOverlay.tsx`, `src/host/ThreeInspector.tsx` | `readInput` in `src/host/HostApp.tsx` → `CorridorEngine` |
| Hold input | `HoldButton` → `setPrimaryHeld` → `frame.primaryHeld` | TAP held → card highlight | HOLD TO LASER / ORBIT | HOLD: UV SURGE |
| Discrete action | `controller.sendAction` → `host.onAction` | `StarterAction.tap` | `DeckAction` (`src/shared/deck-protocol.ts`) | `PhantomAction` (`src/shared/phantom-protocol.ts`) |
| Haptic and audio feedback | `host.sendFeedback({ vibratePattern, audioCue })` → `FeedbackDispatcher` | `[30]` per tap | `[14]` per slide, `[40,40,40]` at the end | banish `[60,40,140]`, scares |
| State sync | `sendFeedback({ syncState })` + `useSyncState` | `{ taps }` | `DeckSync` | `PhantomSync` |
| Continuous downstream values | `FeedbackThrottle` (≤ 15 Hz) | — | — | EMF in `src/host/HostApp.tsx` |
| Status bar | `ControllerStatusBar` | yes | yes | yes, plus haptic test and mute |
| Touch fallback | `TouchPad trackpad` | yes | yes | yes |
| HUD | `TelemetryHud` | yes | yes | yes |

### README

A section right after the app table and the Virtual Phone note:

```md
## Build your own

pnpm create-app my-app && pnpm install && pnpm --filter my-app dev

One command gives you `examples/my-app`: a host page with the pairing card and a card that follows your phone,
and a phone page with one button that the desktop answers with a vibration. You own about 110 lines;
everything else comes from `tetherkit-core`. Walkthrough: [docs/BUILD_YOUR_OWN.md](docs/BUILD_YOUR_OWN.md).
```

The line count shown in the README is the measured one, filled in at implementation time.

## Acceptance procedure (Req 10)

1. **Time** `pnpm create-app demo` and `pnpm install`. Optionally also time a fresh `git clone` and `pnpm install` into `/tmp`, labelling the pnpm store warm or cold.
2. **The owner starts** `pnpm --filter demo dev` in a terminal. The steering rule is that agents don't start dev servers. On this machine port 8787 is another service, so the Vite proxy to the default relay URL gets an unrelated reply. The Virtual Phone doesn't need the relay, but the terminal will show proxy errors. Either ignore them or start with `RELAY_URL=http://localhost:<free port>`.
3. **Playwright MCP.** Start it with `--ignore-https-errors`, because the dev server uses a self-signed certificate. Use the workspace `mcp.json` entry if the owner added that flag, otherwise a stdio client, and report which. Then:
   1. Navigate to the host and click "Try Virtual Phone".
   2. Drag the pad in the iframe and press TAP twice.
   3. Take a full-page screenshot of the desktop (the card turned, "2 taps", and the Virtual Phone panel).
   4. Take an element screenshot of the iframe (the phone: status bar, "2 taps").
   5. Record the time from page load to the first tap acknowledged on the host.
4. **Clean up.** Delete `examples/demo` (generated in this run) and run `pnpm install` again, which removes the importer. Check that `git status` shows no lockfile change.

## Size

| Bundle | Change |
| --- | --- |
| Core entry | Unchanged (`ControllerGate` is React only) |
| `tetherkit-core/react` | About +0.3 KB gzip. Reported before and after |
| Starter production build | Reported (phone chunk and host chunk) as a "lean" data point in the doc |

## Interplay with the other specs

- **`pairing-security`.** The starter has no pairing code. The new `PairingCard` states and the claimed-room behaviour arrive through core. `e2e` helpers read the host room through `openHost`, which that spec updates once for all apps.
- **`controller-reliability`:**
  - Queued actions apply to `sendAction` with no change.
  - Its rule "hold buttons are disabled until linked" also applies to the starter's TAP button. A tap made while linking is then refused visibly instead of being queued.
  - Its landscape layouts and `test:layout` landscape sizes must include the starter. Its tasks 2.6 and 3.5 are updated to say so.
- **`tetherkit-mcp`.** The generated app is a ready target for the MCP server and the playtester's "any other app" procedure.

## Decisions to confirm

| # | Decision | Why | Alternative |
| --- | --- | --- | --- |
| D1 | The template is a workspace package (`tetherkit-starter`) | `typecheck`, `build`, `test:layout` and `test:starter` cover it continuously, and its installed `node_modules` let the generator test build without changing the lockfile. Pages builds only the two apps, so it is never deployed | Keep it outside the workspace and install it in the test (slow, and it changes the lockfile) |
| D2 | `examples/*` is in the workspace, and that is the default `--dir` | Generating an app then needs no workspace edit; other `--dir` values add one line | Root-level apps (clutters the repo root) |
| D3 | Add `ControllerGate` to the UI kit, and migrate the two apps in a separate optional task | It removes the only real boilerplate in a TetherKit controller, and the apps lose about 70 duplicated lines | Keep the boilerplate in the starter (about 15 more lines, close to the budget) |
| D4 | The pose object is a CSS 3D card, not Three.js | Zero extra dependencies and a tiny phone and host bundle. The tutorial can point to tether-deck for Three.js | A small Three.js cube (adds a dependency and about 150 KB) |
| D5 | Budget: ≤ 120 code lines of TS/TSX, ≤ 40 CSS lines; comment-only lines and setup files don't count | Matches "about 120 lines of app code" and keeps the explanatory comments | Count everything, including `vite.config.ts` and `index.html` (would push us to drop comments) |
| D6 | The starter's `dev` runs Vite only | The Virtual Phone works without the relay; a real phone needs `pnpm --filter signaling-relay dev`, and the printed next commands say so | Make `dev` also start the relay (needs a process runner dependency or a script) |
| D7 | The phone shows a `TouchPad` in touch mode, next to the one big button | Without it, the Virtual Phone and gyro-denied phones can't move the pose object | Only the button (the pose would then work only with a real gyro) |
| D8 | Generated demo apps are never committed in this repo. This is enforced by the acceptance cleanup, not by `.gitignore`, so a developer who forks the repo can commit their own app normally | Keeps the lockfile and the workspace clean for judges | Commit one example app (duplicates the template), or git-ignore `examples/*/` (would surprise people who fork) |
