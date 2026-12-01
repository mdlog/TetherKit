import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { PHONE_SIZES, ROWS_ATTACHMENT, type LayoutRow } from './layout';

/** Prints one compact table for all layout runs after the tests finish. */
export default class LayoutReporter implements Reporter {
  private rows: LayoutRow[] = [];

  onTestEnd(_test: TestCase, result: TestResult): void {
    for (const attachment of result.attachments) {
      if (attachment.name === ROWS_ATTACHMENT && attachment.body) {
        this.rows.push(...(JSON.parse(attachment.body.toString()) as LayoutRow[]));
      }
    }
  }

  onEnd(result: FullResult): void {
    if (this.rows.length === 0) return;
    const sizes = PHONE_SIZES.map(([w, h]) => `${w}×${h}`);
    const runs = [...new Set(this.rows.map((r) => r.run))].sort();
    const runWidth = Math.max(...runs.map((r) => r.length), 3) + 2;
    const cellWidth = 9;
    const pad = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - s.length));
    const lines = [
      '',
      'Phone layout check   ok = pass · P page scrolls · B status bar overflows · O button off-screen',
      '                     T badge cut off · M main action hidden · A no accessible name',
      pad('run', runWidth) + sizes.map((s) => pad(s, cellWidth)).join(''),
    ];
    for (const run of runs) {
      const cells = sizes.map((size) => {
        const row = this.rows.find((r) => r.run === run && r.size === size);
        return pad(!row ? '-' : row.fails.length === 0 ? 'ok' : row.fails.join(''), cellWidth);
      });
      lines.push(pad(run, runWidth) + cells.join(''));
    }
    const failing = this.rows.filter((r) => r.fails.length > 0);
    if (failing.length > 0) {
      lines.push('', 'First problem per failing cell:');
      for (const row of failing) lines.push(`  ${row.run} @ ${row.size}: ${row.details[0] ?? ''}`);
    }
    lines.push('', `${failing.length === 0 ? 'PASS' : 'FAIL'}: ${this.rows.length - failing.length}/${this.rows.length} cells ok, ${(result.duration / 1000).toFixed(1)} s`);
    console.log(lines.join('\n'));
  }
}
