# Kiro CLI vs Kiro IDE: the `playtester` agent

One custom agent, `.kiro/agents/playtester.json`, ran on both surfaces on 2026-12-01 against local dev servers. Its prompt is `scripts/playtest/PROMPT.md`. It has read-only file access plus the Playwright MCP tools it needs.
- I wrote the file in the V2 shape.
- `kiro-cli agent upgrade .kiro/agents` added the V3 `permissions` block and a `kiroUpgrade` marker, which together make it universal.
- `kiro-cli agent validate` passed, and `kiro-cli agent list` shows it as a workspace agent.

| | Kiro CLI | Kiro IDE |
| --- | --- | --- |
| **Used for** | Unattended runs: `pnpm playtest <app>` starts the servers, runs `kiro-cli chat --v3 --no-interactive --trust-workspace --require-mcp-startup --agent playtester --output-format stream-json`, saves the report, and stops the servers | Interactive runs next to the code. The main chat invoked `playtester` as a sub-agent, with the servers from `pnpm playtest phantom-beam --serve` |
| **Runs** | tether-deck (CLI 3.4.0): PASS, 212 s, 46 tool calls, 4.83 credits. phantom-beam (CLI 3.8.0): PASS (won 4/4), 108 s, 31 tool calls, 9 of which were 3.8.0's lazy "Tool Load" schema fetches, 2.78 credits | phantom-beam: PASS (won 4/4), about 3 min |
| **Approvals** | No prompts. The universal file's `permissions` allow rules pre-approved exactly its tools, and no call was denied. The one failed call was the agent's own stale element ref, which it retried. Per the Kiro docs, headless V3 denies any tool that would ask, so the tool list has to be complete up front | No prompts (Autopilot). The IDE found the agent from the workspace file, and it appeared in the sub-agent list with its description |
| **Context** | The run loaded the five always-on steering files plus the `resources` globs (`scripts/playtest/*.js`). It also tried to start a user-level MCP server ("pencil") that the agent doesn't list, logged the failure, and carried on | The sub-agent ran with its own prompt and tools. Only its final report came back into the main conversation, which kept the browser snapshots out of the main context |
| **Output** | The `stream-json` events give the final text (`runFinished.finalText`), each tool call and the credits used. The script extracts the report between its markers and redacts the pairing token | The report arrived as chat text, including the raw dev-room token. Because the agent is read-only, the main session saved and redacted it (`docs/playtests/2026-12-01-phantom-beam-ide.md`) |
| **Credits and counts** | Reported per run in the stream (`session_usage`) | Not shown to the calling session |
| **Headless** | Yes, in a script or CI (it needs a logged-in `kiro-cli` and Chrome). The CLI replaced its own binary with 3.8.0 as the first run started (that run reported 3.4.0, the second 3.8.0), without asking. That matters for reproducibility, so each report records its version | No. A person (or the main agent) starts the servers and the run |

## What I'd keep
- **The CLI for repeatable evidence.** One command gives a dated, committed report with its cost.
- **The IDE for exploring.** The same agent runs without leaving the editor, and its findings can be fixed in the same session. This run found the deprecated `PCFSoftShadowMap` warning in `CorridorEngine.ts`.

## Not done: switching the IDE chat to `playtester`
- The request was to switch the IDE chat itself to the agent, using the agent picker at the bottom of the chat input. An agent cannot press that control, so the IDE run used the sub-agent path instead.
- That path still shows that the IDE loads the agent file: it listed `playtester` as an available agent.
- The chat-picker path is left for the owner. Run `pnpm playtest phantom-beam --serve`, pick `playtester` in the chat, then paste the printed prompt.
