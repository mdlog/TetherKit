/** Reading and watching the screen angle (controller-reliability Req 3.1, 3.2). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readScreenAngle, watchScreenAngle } from '../src/sensors/screen-angle';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('screen angle source', () => {
  it('reads screen.orientation.angle', () => {
    vi.stubGlobal('screen', { orientation: Object.assign(new EventTarget(), { angle: 90 }) });
    expect(readScreenAngle()).toBe(90);
  });

  it('falls back to window.orientation, mapping −90 to 270 (iOS before 16.4)', () => {
    vi.stubGlobal('screen', {});
    vi.stubGlobal('window', Object.assign(new EventTarget(), { orientation: -90 }));
    expect(readScreenAngle()).toBe(270);
  });

  it('is 0 when neither API exists', () => {
    vi.stubGlobal('screen', undefined);
    vi.stubGlobal('window', undefined);
    expect(readScreenAngle()).toBe(0);
  });

  it('watches screen.orientation change events, and unsubscribes', () => {
    const orientation = Object.assign(new EventTarget(), { angle: 0 });
    vi.stubGlobal('screen', { orientation });
    const seen: number[] = [];
    const stop = watchScreenAngle((a) => seen.push(a));
    orientation.angle = 270;
    orientation.dispatchEvent(new Event('change'));
    stop();
    orientation.angle = 90;
    orientation.dispatchEvent(new Event('change'));
    expect(seen).toEqual([270]);
  });

  it('falls back to orientationchange on window', () => {
    const win = Object.assign(new EventTarget(), { orientation: 0 });
    vi.stubGlobal('screen', {});
    vi.stubGlobal('window', win);
    const seen: number[] = [];
    const stop = watchScreenAngle((a) => seen.push(a));
    win.orientation = 90;
    win.dispatchEvent(new Event('orientationchange'));
    stop();
    expect(seen).toEqual([90]);
  });
});
