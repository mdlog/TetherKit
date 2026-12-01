/** The opt-in "Turn your phone upright" overlay (controller-reliability Req 4.4, decision D5). */
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { RotateHint } from '../src/react/RotateHint';
import css from '../src/react/tetherkit.css?raw';

function text(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  return text((node as ReactElement<{ children?: ReactNode }>).props.children);
}

describe('RotateHint', () => {
  it('renders a status overlay with the default message', () => {
    const el = RotateHint({}) as ReactElement<{ className: string; role: string }>;
    expect(el.props.className).toContain('tk-rotate-hint');
    expect(el.props.role).toBe('status');
    expect(text(el)).toContain('Turn your phone upright');
  });

  it('takes a custom message', () => {
    expect(text(RotateHint({ message: 'Hold it upright to steer' }))).toContain('Hold it upright to steer');
  });

  it('renders nothing when switched off', () => {
    expect(RotateHint({ enabled: false })).toBeNull();
  });

  it('is hidden by default and shown only in short landscape viewports', () => {
    expect(css).toMatch(/\.tk-rotate-hint\s*\{[^}]*display:\s*none/);
    const landscape = css.split('@media (orientation: landscape) and (max-height: 500px)').slice(1).join('');
    expect(landscape).toMatch(/\.tk-rotate-hint\s*\{[^}]*display:\s*grid/);
  });
});
