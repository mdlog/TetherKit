/**
 * The controller follows the screen angle while the gyro is on (controller-reliability Req 3.1,
 * 3.2, 3.4), and stops following it on useTouch and disconnect.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TetherController } from '../src/controller';

let controller: TetherController | null = null;

afterEach(() => {
  controller?.disconnect();
  controller = null;
  vi.unstubAllGlobals();
});

async function gyroController() {
  const orientation = Object.assign(new EventTarget(), { angle: 90 });
  vi.stubGlobal('screen', { orientation });
  vi.stubGlobal('DeviceOrientationEvent', class {}); // no requestPermission: granted
  const c = new TetherController({ signalingUrl: 'ws://relay.test/tether-signal' });
  controller = c;
  const internals = c as unknown as { env: Record<string, unknown>; orientation: unknown };
  internals.env = { ...internals.env, isInAppBrowser: false, hasOrientationEvent: true };
  internals.orientation = { start() {}, stop() {}, waitForData: () => Promise.resolve(true) };
  expect(await c.enableSensors()).toBe('gyro');
  const rotate = (angle: number) => {
    orientation.angle = angle;
    orientation.dispatchEvent(new Event('change'));
  };
  return { c, rotate };
}

describe('screen angle wiring', () => {
  it('reads the angle when the gyro starts and follows every rotation', async () => {
    const { c, rotate } = await gyroController();
    expect(c.pipeline.angle).toBe(90);
    rotate(270);
    expect(c.pipeline.angle).toBe(270);
  });

  it('stops following on disconnect', async () => {
    const { c, rotate } = await gyroController();
    c.disconnect();
    rotate(180);
    expect(c.pipeline.angle).toBe(90);
  });

  it('stops following when it switches to the touch trackpad', async () => {
    const { c, rotate } = await gyroController();
    c.useTouch();
    rotate(0);
    expect(c.pipeline.angle).toBe(90);
  });
});
