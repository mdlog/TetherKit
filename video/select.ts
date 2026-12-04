/**
 * Measures every number the narration says and writes video/out/take.json:
 * - coreGzipKB: `pnpm size` for tetherkit-core
 * - pbtTests: tests in the *.pbt.test.ts files the Kiro hooks run (core + phantom-beam game)
 * - pbtLog: verbatim lines of a property-test run, for the Kiro card
 * - fallbackS: median time, on the live tether-deck, from the phone's Connect tap to the desktop
 *   showing RELAY when peer-to-peer is blocked (3 runs)
 *
 *   cd e2e && npx tsx ../video/select.ts [--skip-fallback]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import pw from '../e2e/node_modules/@playwright/test/index.js';
const { chromium } = pw;
import { GPU_ARGS, PROD, joinUrl, openDesk, openPhone, waitLink } from './lib.ts';
import { OUT_DIR } from './script.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
const sh = (cmd: string, args: string[]) => strip(execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));

mkdirSync(OUT_DIR, { recursive: true });
const previous = existsSync(`${OUT_DIR}take.json`) ? JSON.parse(readFileSync(`${OUT_DIR}take.json`, 'utf8')) : {};

// 1. Core size, as CI's size check prints it.
const size = sh('pnpm', ['--filter', 'tetherkit-core', 'size']);
const m = /tetherkit-core\s+[\d.]+ KB min \/ ([\d.]+) KB gzip/.exec(size);
if (!m) throw new Error(`size output not understood:\n${size}`);
const coreGzipKB = Number(m[1]);

// 2. Property-based tests the hooks run.
function countPbt(filter: string, files: string[]): { passed: number; failed: number } {
  const out = `${OUT_DIR}vitest-${filter}.json`;
  try {
    sh('pnpm', ['--filter', filter, 'exec', 'vitest', 'run', ...files, '--reporter=json', `--outputFile=${out}`]);
  } catch {
    /* a failing run still writes the report; counted below */
  }
  const report = JSON.parse(readFileSync(out, 'utf8')) as { testResults: { name: string; assertionResults: { status: string }[] }[] };
  let passed = 0;
  let failed = 0;
  for (const file of report.testResults) {
    if (!/\.pbt\.test\.ts$/.test(file.name)) continue;
    for (const t of file.assertionResults) t.status === 'passed' ? passed++ : failed++;
  }
  return { passed, failed };
}
const core = countPbt('tetherkit-core', ['tests/']);
const game = countPbt('phantom-beam', ['tests/game.pbt.test.ts']);
if (core.failed + game.failed > 0) throw new Error(`property tests failing: core ${core.failed}, game ${game.failed}`);
const pbtTests = core.passed + game.passed;

// 3. Verbatim lines of a property-test run (what the core hook prints), for the Kiro card.
const verbose = sh('pnpm', ['--filter', 'tetherkit-core', 'exec', 'vitest', 'run', 'tests/sensor-math.pbt.test.ts', 'tests/protocol.pbt.test.ts', '--reporter=verbose']);
const pbtLog = verbose
  .split('\n')
  .map((l) => l.replace(/\s+$/, ''))
  .filter((l) => /✓|Test Files|Tests\s+\d+/.test(l));

// 4. Relay fallback on the live site.
let fallbackS: number = previous.fallbackS;
let fallbackRuns: number[] = previous.fallbackRuns ?? [];
if (!process.argv.includes('--skip-fallback')) {
  fallbackRuns = [];
  const browser = await chromium.launch({ channel: 'chrome', args: GPU_ARGS });
  try {
    for (let i = 0; i < 3; i++) {
      const desk = await openDesk(browser, `${PROD.deck}/`, 'tether-deck');
      const phone = await openPhone(browser, { blockP2P: true });
      await phone.page.goto(joinUrl(PROD.deck, desk.room), { waitUntil: 'load' });
      const t0 = Date.now();
      await phone.page.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
      await waitLink(desk.page, /RELAY/, 30_000);
      fallbackRuns.push(+((Date.now() - t0) / 1000).toFixed(2));
      await phone.ctx.close();
      await desk.ctx.close();
    }
  } finally {
    await browser.close();
  }
  const sorted = [...fallbackRuns].sort((a, b) => a - b);
  fallbackS = sorted[1]!;
}
if (!Number.isFinite(fallbackS)) throw new Error('no fallback time: run without --skip-fallback once');

const take = {
  ...previous,
  measuredAt: new Date().toISOString(),
  gitHead: sh('git', ['rev-parse', '--short', 'HEAD']).trim(),
  coreGzipKB,
  pbtTests,
  pbtByPackage: { 'tetherkit-core': core.passed, 'phantom-beam': game.passed },
  pbtLog,
  fallbackS,
  fallbackRuns,
};
writeFileSync(`${OUT_DIR}take.json`, JSON.stringify(take, null, 1));
console.log(JSON.stringify({ coreGzipKB, pbtTests, pbtByPackage: take.pbtByPackage, fallbackS, fallbackRuns, pbtLogLines: pbtLog.length }, null, 1));
