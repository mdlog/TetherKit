# Requirements Document — tetherkit-starter

## Introduction

The Skeleton Crew category asks for a skeleton that is lean enough to be clear. Today the repo proves the "flexible" half with two very different apps. Nothing proves the "lean" half: the smallest existing controller entry is 47 lines and is duplicated in both apps, and each `HostApp.tsx` is over 300 lines.

This spec adds:
- **A starter template** (`templates/starter/`): the smallest complete TetherKit app.
- **A generator** (`pnpm create-app <name>`) that copies the template into a new workspace app.
- **A test** that keeps the generated app working and under a line budget.
- **A tutorial** (`docs/BUILD_YOUR_OWN.md`) and a short README section.

The target is that a developer gets from nothing to a working phone-controlled web app in under 10 minutes, and owns about 120 lines of app code.

Facts the requirements rely on:
- **Both apps follow the same pattern.** The host uses `useTetherHost`, `host.onAction` → `host.sendFeedback({ vibratePattern, syncState })`, and `host.onConnect` → a full `syncState`. The phone uses `useTetherController`, `useSyncState` and `controller.sendAction`. App names live in `src/shared/*-protocol.ts`.
- **The two controller entries are almost identical** (`tether-deck/src/controller/ControllerApp.tsx` and `phantom-beam/src/controller/ControllerApp.tsx`, 47 lines each). Each handles the URL target, emulator auto-connect, audio unlock, the connect screen, the edge glow and the linked flash.
- **The Virtual Phone needs no relay.** It talks over `BroadcastChannel`. Without signaling, the pairing card says "Signaling offline — retrying. The emulator still works."
- **Cloudflare Pages builds only `tether-deck` and `phantom-beam`** (`pnpm --filter <app> build`, `docs/DEPLOYMENT.md`). A new workspace package is therefore not deployed.
- **pnpm passes options through.** pnpm 12.6 passes `--dir` after a root script name to the script (checked with `pnpm size --dir …`). With `--`, the script receives a literal `--`.

Depends on: none. It works with today's core. Once `pairing-security` and `controller-reliability` land, the starter gets single-use pairing, queued actions and orientation handling through `tetherkit-core` without any starter code changing (Requirement 4).

## Glossary

- **Template**: `templates/starter/`, a workspace package named `tetherkit-starter`.
- **Generated app**: the copy that `create-app` writes, by default to `examples/<name>/`.
- **App code**: non-blank lines that are not comment-only, in the app's `src/**/*.ts` and `src/**/*.tsx`, excluding `*.d.ts`.
- **App CSS**: non-blank lines in `src/**/*.css`.
- **Setup files**: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `public/*`, `.env.example` and `README.md`. They are listed with their sizes, but they do not count toward the budget.
- **Pose object**: the desktop element that follows the phone's orientation.

## Requirements

### Requirement 1 — Desktop (host) of the starter

**User Story:** As a developer, I want the host page to show everything a TetherKit app needs, and nothing else, so I can see what to replace.

#### Acceptance Criteria

1. THE host SHALL be served on `/`, and SHALL show the shared `PairingCard` (QR code, room code, copy link, "Try Virtual Phone"), the `TelemetryHud`, the `VirtualPhoneEmulator` panel and the `LinkedBurst` moment.
2. THE host SHALL show one pose object. Its rotation SHALL follow the latest sensor frame's `nx`, `ny` and `roll`, and its highlight SHALL follow `primaryHeld`.
3. THE pose object SHALL be updated in a `requestAnimationFrame` loop that reads `host.getLatestFrame()` and writes the DOM directly. It SHALL NOT go through per-frame React state.
4. THE host SHALL show a tap counter. WHEN it receives the starter's tap action, THE host SHALL increment the counter and reply to the phone with `sendFeedback({ vibratePattern, syncState: { taps } })`.
5. WHEN a controller connects, THE host SHALL send its full `syncState`, as both apps do (`onConnect`).
6. WHILE no phone is linked, THE pose object SHALL rest at its neutral pose, and the page SHALL say how to link (pairing card or Virtual Phone).

### Requirement 2 — Phone (controller) of the starter

**User Story:** As a developer, I want the phone page to show the shared connect flow, status bar and one action, so I can see how input and feedback work.

#### Acceptance Criteria

1. THE controller SHALL be served on `/control`. It SHALL show the shared connect flow first, then the shared `ControllerStatusBar` and one big button.
2. THE big button SHALL be the shared `HoldButton`, so it shows both kinds of upstream input:
   - WHEN it is pressed, THE controller SHALL send the starter's tap action through `controller.sendAction()`;
   - WHILE it is held, THE controller SHALL report `primaryHeld` through `controller.setPrimaryHeld()`, which reaches the host inside the sensor frames.

   The button SHALL show the tap count from `syncState`, and Space SHALL press it too (Virtual Phone).
3. WHILE the input source is the touch trackpad (Virtual Phone, gyro denied or unavailable, in-app browser), THE controller SHALL show the shared `TouchPad`, so the pose object can still be moved. This follows the product principle "If gyro is denied, use the touch trackpad".
4. THE host's vibration reply SHALL reach the phone through `FeedbackDispatcher`. On iOS this gives the audio and edge-glow fallback.
5. THE controller page SHALL pass `pnpm test:layout` (Requirement 9.3).

### Requirement 3 — Lean by construction

#### Acceptance Criteria

1. THE template's app code SHALL be at most **120 lines**, and its app CSS at most **40 lines**.
2. THE template SHALL contain no game logic and no app-specific protocol beyond one action name and one `syncState` field (`taps`).
3. THE template SHALL follow the existing patterns and invent no new ones:
   - the role split in `src/main.tsx`, with lazy loading so the phone never downloads host-only code;
   - action names and the `syncState` shape in `src/shared/app-protocol.ts`;
   - environment values in `src/env.ts`;
   - `useTetherHost` and `useTetherController`, `onAction`, `sendFeedback`, `onConnect` and `useSyncState`.
4. THE template SHALL add no runtime dependencies beyond `react`, `react-dom` and `tetherkit-core`.
5. THE template SHALL NOT be deployed. It SHALL ship no Vercel or Pages project config of its own. It keeps `public/_headers` and `public/_redirects`, because a developer's own deployment needs them.

### Requirement 4 — Everything else comes from the skeleton

#### Acceptance Criteria

1. THE template SHALL use `tetherkit-core/react` for pairing, the connect flow, the status bar, the trackpad, the HUD, the emulator, the linked moments and feedback.
2. THE template's source SHALL NOT contain any of these:
   - `RTCPeerConnection`, `WebSocket`, `BroadcastChannel`;
   - `deviceorientation`, `screen.orientation`, `window.orientation`;
   - `sessionStorage`, `localStorage`;
   - `navigator.vibrate`, `JSON.parse`;
   - `join_room`, `register_host`.

   Pairing (including single-use pairing), transports, orientation handling, storage and haptics belong to the skeleton. The line-budget test SHALL enforce this list.
3. THE controller boilerplate that both apps repeat SHALL move into one UI-kit component, `ControllerGate`. It handles the URL target, emulator auto-connect and audio unlock, the connect screen, the edge glow, the linked flash, and an optional dev-only test hook. The starter SHALL use it.
4. THE `tetherkit-core` entry SHALL stay below 25 KB gzip. The `tetherkit-core/react` size SHALL be reported before and after.

### Requirement 5 — `pnpm create-app`

**User Story:** As a developer, I want one command that gives me my own copy of the starter, ready to run.

#### Acceptance Criteria

1. `pnpm create-app <name> [--dir <dir>]` SHALL copy the template to `<dir>/<name>`, with `examples` as the default `<dir>`. A leading `--` in the arguments SHALL be ignored.
2. THE generator SHALL copy only source files: no `node_modules`, `dist`, `.vite`, `.env*` (except `.env.example`), and no symbolic links.
3. THE generator SHALL rewrite:
   - the package name and description;
   - the app id (`APP_ID`) and the display title;
   - the HTML title;
   - the `tsconfig.json` `extends` path, relative to the new location;
   - the dev and preview ports.

   No occurrence of `tetherkit-starter` SHALL remain, except one "Generated from templates/starter" line in the app's README.
4. THE generator SHALL pick a dev port and a preview port that are free on the machine. They SHALL also not be claimed by any other workspace app's `vite.config.ts`. They come from the range 5180–5299 and 4180–4299.
5. THE generator SHALL make sure the new app is in the pnpm workspace. If `<dir>/<name>` is already matched by a `pnpm-workspace.yaml` pattern (for example `examples/*`), it SHALL change nothing. Otherwise it SHALL add one line and change nothing else in the file.
6. ON success, THE generator SHALL print:
   - the files it wrote and the app-code line count;
   - the next commands: `pnpm install`, then `pnpm --filter <name> dev`, then open the printed URL and click "Try Virtual Phone";
   - the command for pairing a real phone: start the relay.
7. THE generator SHALL reject the following, with exit code 2, a one-line reason and the rule, and SHALL write nothing:
   - a name that is not 2–40 characters of lowercase letters, digits and single hyphens, starting with a letter and not ending with a hyphen;
   - a name that is reserved or already a workspace package name;
   - an existing target path, even an empty folder;
   - a `--dir` inside `node_modules` or `.git`;
   - a `--dir` outside the repository, unless `--no-workspace` is given.
8. THE generator SHALL write atomically. It writes into a temporary sibling folder and renames it at the end. On any failure, it removes the temporary folder and leaves the workspace file unchanged.
9. `--help` SHALL print the usage, and `--dry-run` SHALL print what would be written without writing anything.

### Requirement 6 — Generated app runs as is

#### Acceptance Criteria

1. AFTER `create-app` and `pnpm install`, `pnpm --filter <name> dev` SHALL start the app on its chosen port.
2. THE Virtual Phone SHALL then work with no relay running: linking, moving the pose object with the trackpad, and the tap → counter → vibration round trip.
3. WITH the relay running, the same app SHALL pair a real phone through the QR code, with no code change.
4. `pnpm --filter <name> typecheck` and `pnpm --filter <name> build` SHALL pass.

### Requirement 7 — Generator test

#### Acceptance Criteria

1. A test SHALL run `create-app` into a temporary folder outside the repo (`--no-workspace`), link the template's installed dependencies into it, and then run `tsc` and `vite build` on the result. It SHALL check that `dist/index.html` exists.
2. THE test SHALL check:
   - the line budget (Requirement 3.1);
   - the forbidden-identifier list (Requirement 4.2);
   - that no `tetherkit-starter` string remains (Requirement 5.3);
   - that no excluded file was copied (Requirement 5.2).
3. THE test SHALL check every rejection in Requirement 5.7 (exit code 2, nothing written), the workspace edit in Requirement 5.5 (idempotent, other lines untouched), and port picking (Requirement 5.4) on fixtures.
4. THE test SHALL change neither `pnpm-lock.yaml` nor `pnpm-workspace.yaml`.
5. `pnpm test` SHALL run it, so CI runs it.

### Requirement 8 — Documentation

#### Acceptance Criteria

1. `docs/BUILD_YOUR_OWN.md` SHALL be a tutorial that takes 10 minutes. It SHALL cover:
   - creating and running an app, and linking the Virtual Phone;
   - reading the pose;
   - sending an action;
   - sending feedback;
   - pairing a real phone.
2. THE doc SHALL state how long the steps took when measured on this machine, with the date and whether the pnpm store was warm.
3. THE doc SHALL include a table that maps each skeleton feature to:
   - the core API;
   - where the starter uses it;
   - where tether-deck uses it;
   - where phantom-beam uses it;

   with file paths.
4. README.md SHALL have a short "Build your own" section with the one command. It SHALL sit right after the app table and the Virtual Phone note, before "How it works".

### Requirement 9 — CI and checks

#### Acceptance Criteria

1. `pnpm typecheck`, `pnpm test` and `pnpm build` SHALL include the template.
2. CI SHALL run them. IF `.github/workflows/ci.yml` doesn't exist yet when this spec is implemented, THEN this spec SHALL add a minimal workflow (install, typecheck, test, build, size), and `pairing-security` extends it later.
3. `pnpm test:layout` SHALL also measure the starter's phone page at every size it checks.
4. A Playwright test `pnpm test:starter` SHALL check the template through the Virtual Phone:
   - it links;
   - a trackpad drag changes the pose object's transform;
   - a tap makes the counter show 1;
   - the phone received the host's vibration pattern.

   CI SHALL run it.

### Requirement 10 — Acceptance (done last)

#### Acceptance Criteria

1. Run `pnpm create-app <name>`, then `pnpm install`, then `pnpm --filter <name> dev`. The Virtual Phone SHALL work as in Requirement 6.2.
2. THE Playwright MCP SHALL show it with two screenshots:
   - the desktop, with the pose object turned away from neutral and the counter at 1 or more;
   - the phone (the Virtual Phone panel), showing the status bar and the tap count.
3. THE measured times SHALL be recorded in `docs/BUILD_YOUR_OWN.md`: `create-app`, `pnpm install`, dev server start, and time to the first linked tap.
4. THE generated demo app SHALL NOT be committed. Afterwards `pnpm-lock.yaml` SHALL be restored, so the repo has no stray importer.
