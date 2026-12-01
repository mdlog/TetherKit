#!/usr/bin/env node
/**
 * pnpm playtest <app>
 *
 * Starts the signaling relay and the app's dev server on free ports, runs the
 * `playtester` custom agent headless through Kiro CLI, saves its report to
 * docs/playtests/<date>-<app>.md, and stops the servers.
 *
 * pnpm playtest <app> --serve [minutes]
 *
 * Only starts the relay and the app (default 15 min, at most 60), prints the host URL and
 * stops by itself. Use it to run the same agent from the IDE: switch the chat to
 * `playtester` and give it the printed URL.
 *
 * Needs: kiro-cli (logged in), system Chrome. Env: KIRO_CLI (default "kiro-cli"),
 * PLAYTEST_TIMEOUT_MIN (default 15).
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APPS, startStack } from '../e2e/src/servers.ts';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const KIRO = process.env.KIRO_CLI || 'kiro-cli';
const TIMEOUT_MS = Number(process.env.PLAYTEST_TIMEOUT_MIN || 15) * 60_000;
const START = '<!-- PLAYTEST REPORT START -->';
const END = '<!-- PLAYTEST REPORT END -->';

const app = process.argv[2];
if (!APPS.includes(app)) {
  console.error(`Usage: pnpm playtest <${APPS.join('|')}>`);
  process.exit(2);
}

const localDate = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD in local time
const version = spawnSync(KIRO, ['--version'], { encoding: 'utf8' }).stdout?.trim() || 'unknown';
const log = (message) => console.error(`[playtest] ${message}`);

log(`starting the relay and ${app}…`);
const stack = await startStack([app]);
const hostUrl = `${stack.apps[app]}/`;
log(`relay ${stack.relayUrl}, host ${hostUrl}`);

if (process.argv.includes('--serve')) {
  const minutes = Math.min(60, Math.max(1, Number(process.argv[process.argv.indexOf('--serve') + 1]) || 15));
  console.log(`HOST_URL=${hostUrl}`);
  log(`serving for ${minutes} min. Switch the IDE chat to "playtester" and send: Playtest the app ${app}. Host page: ${hostUrl}`);
  const done = () => void stack.stop().then(() => process.exit(0));
  setTimeout(done, minutes * 60_000);
  process.on('SIGINT', done);
  process.on('SIGTERM', done);
  await new Promise(() => {});
}

let child = null;
const stopAll = async () => {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  await stack.stop();
};
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    void stopAll().then(() => process.exit(130));
  });
}

const prompt = `Playtest the app \`${app}\`. Host page: ${hostUrl} . Follow your procedure for ${app} and end with the report block.`;
const args = [
  'chat',
  '--v3',
  '--no-interactive',
  '--trust-workspace',
  '--require-mcp-startup',
  '--agent',
  'playtester',
  '--output-format',
  'stream-json',
  prompt,
];

const started = Date.now();
const lines = [];
const stats = { toolCalls: 0, tools: {}, credits: null, finalText: null, status: null, stopReason: null, errors: [] };
let buffer = '';

const exitCode = await new Promise((resolve) => {
  child = spawn(KIRO, args, { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
  const timer = setTimeout(() => {
    stats.errors.push(`timed out after ${TIMEOUT_MS / 60_000} min`);
    child.kill('SIGTERM');
  }, TIMEOUT_MS);
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim()) handle(line);
    }
  });
  child.stderr.on('data', () => {
    /* engine logs; the run's events come on stdout */
  });
  child.on('close', (code) => {
    clearTimeout(timer);
    if (buffer.trim()) handle(buffer);
    resolve(code ?? 1);
  });
});

function handle(line) {
  lines.push(line);
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return;
  }
  const update = event?.data?.update;
  if (update?.sessionUpdate === 'tool_call') {
    const title = String(update.title ?? update.toolCallId ?? 'tool');
    // Kiro CLI 3.8 fetches MCP tool schemas lazily ("Tool Load"); those are not agent actions.
    if (title !== 'Tool Load') stats.toolCalls++;
    stats.tools[title] = (stats.tools[title] ?? 0) + 1;
    log(`tool ${stats.toolCalls}: ${title}`);
  }
  const kiro = update?._meta?.kiro;
  if (kiro?.kind === 'session_usage' && Array.isArray(kiro.credits)) {
    stats.credits = kiro.credits.reduce((sum, c) => sum + (Number(c.usage) || 0), 0);
  }
  if (kiro?.displayError?.message) stats.errors.push(kiro.displayError.message);
  if (event?.type === 'runFinished') {
    stats.finalText = event.data?.finalText ?? null;
    stats.status = event.data?.status ?? null;
    stats.stopReason = event.data?.stopReason ?? null;
  }
  if (event?.type === 'runError') stats.errors.push(`${event.data?.stage ?? 'run'}: ${event.data?.message ?? ''}`);
}

await stack.stop();
const wallSec = Math.round((Date.now() - started) / 1000);

// The raw event log stays local (git-ignored folder): it holds the dev room's join link.
const rawDir = `${REPO}e2e/screenshots/playtest`;
mkdirSync(rawDir, { recursive: true });
writeFileSync(`${rawDir}/${localDate}-${app}.jsonl`, lines.join('\n') + '\n');

const text = stats.finalText ?? '';
const startAt = text.indexOf(START);
const endAt = text.indexOf(END);
const found = startAt >= 0 && endAt > startAt;
const body = (found ? text.slice(startAt + START.length, endAt) : text || '_The agent returned no text._')
  .replace(/([?&]token=)[^&\s)\]`'"]+/g, '$1<redacted>')
  .trim();

const meta = [
  `Run by \`pnpm playtest ${app}\` on ${localDate}: ${version.replace(/^kiro-cli\s*/, 'Kiro CLI ')}, engine v3, headless (\`--no-interactive\`), custom agent \`playtester\`.`,
  `Local relay and \`${app}\` dev server on free ports. Wall time ${wallSec} s, ${stats.toolCalls} tool calls,`,
  `${stats.credits === null ? 'credits not reported' : `${stats.credits.toFixed(2)} credits`}, run status \`${stats.status ?? 'none'}\` (exit ${exitCode}).`,
  found ? '' : 'The report markers were missing, so the whole final message is shown.',
  stats.errors.length ? `Errors reported by Kiro: ${stats.errors.map((e) => e.replace(/\s+/g, ' ').slice(0, 160)).join('; ')}.` : '',
]
  .filter(Boolean)
  .join(' ');
const footer = `\n---\n\n<sub>${meta}</sub>\n`;

const outDir = `${REPO}docs/playtests`;
mkdirSync(outDir, { recursive: true });
const outFile = `${outDir}/${localDate}-${app}.md`;
writeFileSync(outFile, `${body}\n${footer}`);
log(`report: docs/playtests/${localDate}-${app}.md (${wallSec} s, ${stats.toolCalls} tool calls, exit ${exitCode})`);
if (Object.keys(stats.tools).length) log(`tools used: ${JSON.stringify(stats.tools)}`);
process.exit(found && exitCode === 0 ? 0 : 1);
