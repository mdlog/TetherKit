/**
 * P12–P14 (tether-protocol design, Correctness Properties), as one model-based test:
 * random sequences of joins, disconnects, host reloads and reopens run against the real
 * RoomManager, and every result must equal what a small model of the pairing state predicts.
 *
 * P12 Single-use pairing: each pairing window admits at most one device by claim; after the
 *     claim only that device's resume secret admits anyone.
 * P13 A resume secret admits only the device it was issued to.
 * P14 Reopening invalidates the old code, the old token and the old resume secret.
 */
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { MAX_RETIRED_CODES, RoomManager } from '../src/room-manager';
import { FakePeer, clock } from './helpers';

const DEVICES = 4;

interface Device {
  /** The socket this device currently has open, if any. */
  socket: FakePeer | null;
  /** The resume secret it stored, if it ever claimed. */
  secret: string | null;
}

interface Model {
  code: string;
  token: string;
  hostKey: string;
  pairing: 'open' | 'claimed';
  /** Index of the device that claimed the current window. */
  owner: number | null;
  ownerSecret: string | null;
  retired: string[];
  /** Codes dropped from the retired list (now plain unknown codes). */
  forgotten: string[];
  oldTokens: string[];
  revokedSecrets: string[];
}

interface Real {
  rm: RoomManager;
  host: FakePeer;
  devices: Device[];
  advance(ms: number): void;
}

const counters = { claims: 0, roomClaimed: 0, badToken: 0, resumeAdmits: 0, reopens: 0, retiredRefusals: 0 };

type Credential =
  | { kind: 'current-token' }
  | { kind: 'old-token' }
  | { kind: 'none' }
  | { kind: 'guess'; value: string }
  | { kind: 'own-secret' }
  | { kind: 'other-secret'; device: number }
  | { kind: 'revoked-secret' }
  | { kind: 'host-key' };

type CodeChoice = 'current' | 'retired' | 'forgotten';

function pick<T>(list: T[], seed: number): T | undefined {
  return list.length === 0 ? undefined : list[seed % list.length];
}

class JoinCommand implements fc.Command<Model, Real> {
  constructor(
    readonly device: number,
    readonly codeChoice: CodeChoice,
    readonly tokenCred: Credential,
    readonly resumeCred: Credential,
    readonly seed: number,
  ) {}

  check(): boolean {
    return true;
  }

  private resolve(cred: Credential, m: Model, r: Real): string | undefined {
    switch (cred.kind) {
      case 'none':
        return undefined;
      case 'current-token':
        return m.token;
      case 'old-token':
        return pick(m.oldTokens, this.seed) ?? m.token;
      case 'guess':
        return cred.value;
      case 'own-secret':
        return r.devices[this.device]!.secret ?? undefined;
      case 'other-secret':
        return r.devices[cred.device]!.secret ?? undefined;
      case 'revoked-secret':
        return pick(m.revokedSecrets, this.seed);
      case 'host-key':
        return m.hostKey;
    }
  }

  run(m: Model, r: Real): void {
    const code =
      this.codeChoice === 'retired'
        ? (pick(m.retired, this.seed) ?? m.code)
        : this.codeChoice === 'forgotten'
          ? (pick(m.forgotten, this.seed) ?? m.code)
          : m.code;
    const token = this.resolve(this.tokenCred, m, r);
    const resume = this.resolve(this.resumeCred, m, r);

    // ---- model prediction (the decision table) ----
    let expected: 'claim' | 'admit' | 'ROOM_NOT_FOUND' | 'ROOM_CLAIMED' | 'BAD_TOKEN';
    let hostNotice: string | null = null;
    if (code !== m.code) {
      expected = 'ROOM_NOT_FOUND';
      if (m.retired.includes(code)) hostNotice = 'retired_code';
    } else if (m.pairing === 'claimed') {
      expected = resume !== undefined && resume === m.ownerSecret ? 'admit' : 'ROOM_CLAIMED';
      if (expected === 'ROOM_CLAIMED') hostNotice = 'claimed';
    } else if (token !== undefined && token !== m.token) {
      expected = 'BAD_TOKEN';
      hostNotice = 'bad_token';
    } else {
      expected = 'claim';
    }

    // ---- real run ----
    const device = r.devices[this.device]!;
    const socket = new FakePeer();
    // The socket currently holding the room's phone slot, if any.
    const holder = r.devices.find((d) => d.socket !== null && d.socket.roomId !== null);
    r.host.clear();
    const result = r.rm.joinRoom(socket, code, {
      ...(token !== undefined ? { token } : {}),
      ...(resume !== undefined ? { resume } : {}),
    });

    if (expected === 'claim' || expected === 'admit') {
      expect(result).toEqual({ ok: true, claimed: expected === 'claim' });
      // P12/P13: whoever is admitted to a claimed room is its owner, by its own secret.
      if (expected === 'admit') {
        expect(this.device === m.owner || resume === m.ownerSecret).toBe(true);
        counters.resumeAdmits++;
      }
      const joined = socket.of('joined')[0];
      expect(joined?.roomId).toBe(m.code);
      if (expected === 'claim') {
        expect(joined?.resume).toMatch(/^[\w-]{24}$/);
        expect(r.host.of('pairing_claimed')).toHaveLength(1);
        m.pairing = 'claimed';
        m.owner = this.device;
        m.ownerSecret = joined!.resume!;
        device.secret = joined!.resume!;
        m.oldTokens.push(m.token);
        counters.claims++;
      } else {
        expect(joined?.resume).toBeUndefined();
      }
      // The socket that held the slot (a stale socket of the same phone) is replaced and closed.
      if (holder) {
        expect(holder.socket!.errors()).toContain('REPLACED');
        expect(holder.socket!.closed?.code).toBe(4001);
        holder.socket = null;
      }
      device.socket = socket;
    } else {
      expect(result).toMatchObject({ ok: false, code: expected });
      expect(socket.roomId).toBeNull();
      // A refusal never disturbs the phone that holds the slot.
      if (holder) expect(holder.socket!.roomId).not.toBeNull();
      expect(socket.of('joined')).toEqual([]);
      if (expected === 'ROOM_CLAIMED') counters.roomClaimed++;
      if (expected === 'BAD_TOKEN') counters.badToken++;
      if (hostNotice === 'retired_code') counters.retiredRefusals++;
    }
    // Refusals for an existing room reach the host; nothing else does, and never a secret.
    const notices = r.host.of('pairing_refused').map((n) => n.reason);
    expect(notices).toEqual(hostNotice ? [hostNotice] : []);
    for (const notice of r.host.of('pairing_refused')) expect(Object.keys(notice).sort()).toEqual(['reason', 't']);
  }

  toString(): string {
    return `join(d${this.device}, ${this.codeChoice}, token=${this.tokenCred.kind}, resume=${this.resumeCred.kind})`;
  }
}

class DisconnectCommand implements fc.Command<Model, Real> {
  constructor(readonly device: number) {}
  check(): boolean {
    return true;
  }
  run(_m: Model, r: Real): void {
    const device = r.devices[this.device]!;
    if (device.socket) r.rm.leave(device.socket);
    device.socket = null;
  }
  toString(): string {
    return `disconnect(d${this.device})`;
  }
}

class HostReloadCommand implements fc.Command<Model, Real> {
  check(): boolean {
    return true;
  }
  run(m: Model, r: Real): void {
    r.rm.leave(r.host);
    r.advance(1_000);
    const host = new FakePeer();
    const result = r.rm.registerHost(host, 'deck', { roomId: m.code, hostKey: m.hostKey });
    expect(result).toMatchObject({ ok: true, roomId: m.code, resumed: true, pairing: m.pairing });
    expect(result.ok && result.token).toBeUndefined();
    r.host = host;
  }
  toString(): string {
    return 'hostReload';
  }
}

class ReopenCommand implements fc.Command<Model, Real> {
  check(): boolean {
    return true;
  }
  run(m: Model, r: Real): void {
    const attached = r.devices.filter((d) => d.socket && d.socket.roomId !== null);
    const result = r.rm.reopenPairing(r.host);
    if (!result.ok) throw new Error(`reopen failed: ${result.code}`);
    // P14: the attached phone is told and dropped.
    for (const d of attached) {
      expect(d.socket!.errors()).toContain('UNPAIRED');
      d.socket = null;
    }
    expect(result.roomId).not.toBe(m.code);
    expect([...m.retired, ...m.forgotten]).not.toContain(result.roomId);
    m.retired.push(m.code);
    while (m.retired.length > MAX_RETIRED_CODES) m.forgotten.push(m.retired.shift()!);
    m.oldTokens.push(m.token);
    if (m.ownerSecret) m.revokedSecrets.push(m.ownerSecret);
    m.code = result.roomId;
    m.token = result.token;
    m.pairing = 'open';
    m.owner = null;
    m.ownerSecret = null;
    counters.reopens++;
  }
  toString(): string {
    return 'reopen';
  }
}

const device = fc.integer({ min: 0, max: DEVICES - 1 });
const tokenCred: fc.Arbitrary<Credential> = fc.oneof(
  fc.constant<Credential>({ kind: 'current-token' }),
  fc.constant<Credential>({ kind: 'old-token' }),
  fc.constant<Credential>({ kind: 'none' }),
  fc.constant<Credential>({ kind: 'host-key' }),
  fc.string({ minLength: 1, maxLength: 40 }).map<Credential>((value) => ({ kind: 'guess', value })),
);
const resumeCred: fc.Arbitrary<Credential> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Credential>({ kind: 'own-secret' }) },
  { weight: 2, arbitrary: fc.constant<Credential>({ kind: 'none' }) },
  { weight: 1, arbitrary: device.map<Credential>((d) => ({ kind: 'other-secret', device: d })) },
  { weight: 1, arbitrary: fc.constant<Credential>({ kind: 'revoked-secret' }) },
  { weight: 1, arbitrary: fc.constant<Credential>({ kind: 'host-key' }) },
  { weight: 1, arbitrary: fc.constant<Credential>({ kind: 'current-token' }) },
  {
    weight: 1,
    arbitrary: fc.string({ minLength: 1, maxLength: 40 }).map<Credential>((value) => ({ kind: 'guess', value })),
  },
);
const codeChoice = fc.constantFrom<CodeChoice>('current', 'current', 'current', 'retired', 'forgotten');

const commands = fc.commands(
  [
    fc
      .tuple(device, codeChoice, tokenCred, resumeCred, fc.nat())
      .map(([d, c, t, r, seed]) => new JoinCommand(d, c, t, r, seed)),
    device.map((d) => new DisconnectCommand(d)),
    fc.constant(new HostReloadCommand()),
    fc.constant(new ReopenCommand()),
  ],
  { maxCommands: 40 },
);

describe('pairing properties P12–P14 (model-based)', () => {
  it('real RoomManager matches the pairing model for random command sequences', () => {
    fc.assert(
      fc.property(commands, (cmds) => {
        const setup = () => {
          const c = clock();
          const rm = new RoomManager({ now: c.now });
          const host = new FakePeer();
          const created = rm.registerHost(host, 'deck');
          if (!created.ok || !created.token) throw new Error('room not created');
          const model: Model = {
            code: created.roomId,
            token: created.token,
            hostKey: created.hostKey,
            pairing: 'open',
            owner: null,
            ownerSecret: null,
            retired: [],
            forgotten: [],
            oldTokens: [],
            revokedSecrets: [],
          };
          const real: Real = {
            rm,
            host,
            devices: Array.from({ length: DEVICES }, () => ({ socket: null, secret: null })),
            advance: c.advance,
          };
          return { model, real };
        };
        fc.modelRun(setup, cmds);
      }),
      { numRuns: 300 },
    );
  });

  afterAll(() => {
    // Non-vacuity: the random runs really exercised every interesting path.
    expect(counters.claims).toBeGreaterThan(0);
    expect(counters.roomClaimed).toBeGreaterThan(0);
    expect(counters.badToken).toBeGreaterThan(0);
    expect(counters.resumeAdmits).toBeGreaterThan(0);
    expect(counters.reopens).toBeGreaterThan(0);
    expect(counters.retiredRefusals).toBeGreaterThan(0);
  });
});
