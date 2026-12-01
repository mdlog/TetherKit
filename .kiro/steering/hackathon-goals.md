---
inclusion: always
---

# Hackathon goals: Kiroween 2026, Skeleton Crew

Weigh every change against this file. The goal is to win, not only to be eligible.

## Deadline

- Hard deadline: **Fri Dec 4, 2026, 2:00 PM PT = Sat Dec 5, 06:00 WITA**.
- Submit target: **Fri Dec 4, 18:00 WITA**.

## Judging

- **Stage 1 (pass/fail):** the project fits the theme and uses Kiro.
- **Stage 2:** five criteria, 20 % each.
  - **Potential Impact:** a real problem for a real audience. Would someone actually use it?
  - **Technological Implementation:** how thoroughly and skillfully Kiro is used, a variety of Kiro tools used impactfully, experimentation.
  - **Design:** a complete, coherent and polished product, not a proof of concept.
  - **Innovation/Idea:** novel, unusual combinations.
  - **Presentation:** a video under 3 minutes that works end to end, with a clear pitch.
- **Best Demo** bonus: the top Presentation score among the top 10 % overall.

## Skeleton Crew

A skeleton template lean enough to be clear but flexible enough for various use cases, shown with two distinct applications, each in its own folder. Here that is `tetherkit-core/` plus `tether-deck/` and `phantom-beam/`.

## Hard requirements (must never break)

- Public GitHub repo with an MIT license.
- `/.kiro` at the repo root, never git-ignored.
- Live URLs keep working until **Jan 29, 2027**.
- All materials in English.

## Write-up evidence

The Kiro write-up must answer each of these with real evidence: specs, steering, hooks, MCP, custom agents, IDE vs CLI, Powers, property-based testing.
Today there is no MCP, no custom agent, no CLI use and no Power. The plan adds them as real features, not decoration.

## Plan (in order)

1. **Phone layout, redone in Kiro test-first.** Revert the quick fix `d8a8072` (made outside Kiro), add an EARS requirement, write a Playwright test that fails, fix the layout until it passes, then guard it with a hook and the Playwright MCP.
2. **Pairing security and relay hardening:** single-use pairing, trusted client IP, relay tests, CI.
3. **Controller reliability:** actions pressed while linking, screen orientation, P2P diagnostics, honest latency numbers.
4. **`tetherkit-mcp`:** an MCP server that lets an AI agent act as the phone.
5. **`playtester` custom agent**, run from both the IDE and Kiro CLI.
6. **Starter template and `pnpm create-app`**, to prove the skeleton is lean.
7. TetherKit Kiro Power (optional).
8. Design polish pass (optional).
9. Write-up, README, Devpost text and demo script.

## Guardrails

- `pnpm typecheck && pnpm test && pnpm build` must be green before every commit.
- The core SDK stays under 25 KB gzip (`pnpm size`).
- The phone status bar must fit 360 px with the RELAY badge and the gyro toggle.
- Don't change the lock cone or the balance numbers without re-running the simulation.
- Docs never claim what the code doesn't do. The "one-time token" claim was false. Every security or performance claim needs a test or a measurement behind it.
- A smaller finished feature beats a bigger unfinished one.
