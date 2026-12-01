import { describe, expect, it } from 'vitest';
import { decideJoin, type JoinFacts } from '../src/pairing';
import { RoomManager } from '../src/room-manager';
import { FakePeer, clock } from './helpers';

function setup(options: { maxRooms?: number } = {}) {
  const c = clock();
  const rm = new RoomManager({ now: c.now, ttlMs: 15 * 60_000, hostGraceMs: 30_000, ...options });
  const host = new FakePeer();
  const created = rm.registerHost(host, 'deck');
  if (!created.ok || !created.token) throw new Error('room not created');
  return { rm, c, host, code: created.roomId, token: created.token, hostKey: created.hostKey };
}

/** Joins with a new socket and returns it with the result. */
function join(rm: RoomManager, code: string, credentials: { token?: string; resume?: string } = {}) {
  const phone = new FakePeer();
  const result = rm.joinRoom(phone, code, credentials);
  return { phone, result, resume: phone.of('joined')[0]?.resume };
}

describe('decideJoin (the decision table)', () => {
  const row = (facts: JoinFacts) => decideJoin(facts);
  it('unknown code → ROOM_NOT_FOUND, host not told', () => {
    expect(row({ code: 'unknown', pairing: null, resume: 'absent', token: 'absent' })).toEqual({
      kind: 'refuse',
      code: 'ROOM_NOT_FOUND',
      notifyHost: null,
    });
  });
  it('retired code → ROOM_NOT_FOUND, host told retired_code', () => {
    expect(row({ code: 'retired', pairing: 'open', resume: 'matches', token: 'matches' })).toEqual({
      kind: 'refuse',
      code: 'ROOM_NOT_FOUND',
      notifyHost: 'retired_code',
    });
  });
  it('claimed + matching resume → admit, whatever the token', () => {
    for (const token of ['absent', 'matches', 'wrong'] as const) {
      expect(row({ code: 'current', pairing: 'claimed', resume: 'matches', token })).toEqual({ kind: 'admit' });
    }
  });
  it('claimed + missing or wrong resume → ROOM_CLAIMED, host told claimed', () => {
    for (const resume of ['absent', 'wrong'] as const) {
      for (const token of ['absent', 'matches', 'wrong'] as const) {
        expect(row({ code: 'current', pairing: 'claimed', resume, token })).toEqual({
          kind: 'refuse',
          code: 'ROOM_CLAIMED',
          notifyHost: 'claimed',
        });
      }
    }
  });
  it('open + no token or the right token → claim (resume ignored)', () => {
    for (const resume of ['absent', 'matches', 'wrong'] as const) {
      expect(row({ code: 'current', pairing: 'open', resume, token: 'absent' })).toEqual({ kind: 'claim' });
      expect(row({ code: 'current', pairing: 'open', resume, token: 'matches' })).toEqual({ kind: 'claim' });
    }
  });
  it('open + wrong token → BAD_TOKEN, host told bad_token', () => {
    expect(row({ code: 'current', pairing: 'open', resume: 'absent', token: 'wrong' })).toEqual({
      kind: 'refuse',
      code: 'BAD_TOKEN',
      notifyHost: 'bad_token',
    });
  });
});

describe('RoomManager pairing', () => {
  it('a new room is open and returns a code, a pairing token and a separate host key', () => {
    const { code, token, hostKey } = setup();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(token).toMatch(/^[\w-]{24}$/);
    expect(hostKey).toMatch(/^[\w-]{24}$/);
    expect(hostKey).not.toBe(token);
  });

  it('the QR token claims the room: the phone gets a resume secret, the host gets pairing_claimed', () => {
    const { rm, host, code, token } = setup();
    const { phone, result, resume } = join(rm, code, { token });
    expect(result).toEqual({ ok: true, claimed: true });
    expect(resume).toMatch(/^[\w-]{24}$/);
    expect(resume).not.toBe(token);
    expect(host.of('pairing_claimed')).toHaveLength(1);
    expect(host.of('peer_ready')).toHaveLength(1);
    expect(phone.of('peer_ready')).toHaveLength(1);
    expect(JSON.stringify(host.inbox)).not.toContain(resume!);
  });

  it('the code alone claims an open room (D3)', () => {
    const { rm, code } = setup();
    expect(join(rm, code).result).toEqual({ ok: true, claimed: true });
  });

  it('a wrong token is refused with BAD_TOKEN, the host is told, and the room stays open', () => {
    const { rm, host, code, token } = setup();
    expect(join(rm, code, { token: 'x'.repeat(24) }).result).toMatchObject({ ok: false, code: 'BAD_TOKEN' });
    expect(host.of('pairing_refused')).toEqual([{ t: 'pairing_refused', reason: 'bad_token' }]);
    expect(join(rm, code, { token }).result).toEqual({ ok: true, claimed: true });
  });

  it('an unknown code is ROOM_NOT_FOUND', () => {
    const { rm, host } = setup();
    expect(join(rm, 'ZZZZZZ').result).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(host.of('pairing_refused')).toEqual([]);
  });

  it('a claimed room refuses the consumed token, the code alone and a wrong secret with ROOM_CLAIMED', () => {
    const { rm, host, code, token } = setup();
    join(rm, code, { token });
    for (const credentials of [{ token }, {}, { resume: 'guess' }, { token, resume: token }]) {
      const { phone, result } = join(rm, code, credentials);
      expect(result).toMatchObject({ ok: false, code: 'ROOM_CLAIMED' });
      expect(phone.roomId).toBeNull();
      expect(phone.of('joined')).toEqual([]);
    }
    expect(host.of('pairing_refused')).toHaveLength(4);
    expect(host.of('pairing_refused').every((m) => m.reason === 'claimed')).toBe(true);
  });

  it('the room stays claimed while its phone is away', () => {
    const { rm, code, token } = setup();
    const first = join(rm, code, { token });
    rm.leave(first.phone);
    expect(join(rm, code, { token }).result).toMatchObject({ ok: false, code: 'ROOM_CLAIMED' });
    expect(join(rm, code).result).toMatchObject({ ok: false, code: 'ROOM_CLAIMED' });
    expect(join(rm, code, { resume: first.resume }).result).toEqual({ ok: true, claimed: false });
  });

  it('the resume secret reattaches the phone and replaces its stale socket (reload case)', () => {
    const { rm, host, code, token } = setup();
    const first = join(rm, code, { token });
    host.clear();
    const again = join(rm, code, { token, resume: first.resume });
    expect(again.result).toEqual({ ok: true, claimed: false });
    expect(again.phone.of('joined')[0]).toEqual({ t: 'joined', roomId: code, app: 'deck' });
    expect(first.phone.errors()).toEqual(['REPLACED']);
    expect(first.phone.closed?.code).toBe(4001);
    expect(host.of('pairing_claimed')).toEqual([]);
    expect(host.of('peer_ready')).toHaveLength(1);
  });

  it('a host key or a pairing token never works as a resume secret, and a secret only works in its room', () => {
    const a = setup();
    const b = setup();
    const phoneA = join(a.rm, a.code, { token: a.token });
    join(b.rm, b.code, { token: b.token });
    for (const resume of [a.hostKey, a.token, phoneA.resume!.slice(1), phoneA.resume + 'x']) {
      expect(join(a.rm, a.code, { resume }).result).toMatchObject({ ok: false, code: 'ROOM_CLAIMED' });
    }
    expect(join(b.rm, b.code, { resume: phoneA.resume }).result).toMatchObject({ ok: false, code: 'ROOM_CLAIMED' });
  });

  it('a failed join keeps the peer in the room it is already in', () => {
    const { rm, host, code, token } = setup();
    const { phone } = join(rm, code, { token });
    host.clear();
    expect(rm.joinRoom(phone, 'ZZZZZZ', {})).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(phone.roomId).not.toBeNull();
    expect(host.of('peer_left')).toEqual([]);
    expect(rm.forward(phone, { t: 'use_relay' })).toBe(true);
  });

  it('stores only hashes of the token, the host key and the resume secret', () => {
    const { rm, code, token, hostKey } = setup();
    const { resume } = join(rm, code, { token });
    const internals = JSON.stringify([...(rm as unknown as { rooms: Map<string, unknown> }).rooms.values()], (k, v) =>
      k === 'host' || k === 'controller' ? undefined : v,
    );
    for (const secret of [token, hostKey, resume!]) expect(internals).not.toContain(secret);
  });
});

describe('RoomManager reopen ("Pair a different phone")', () => {
  it('unpairs the phone, issues a new code and token, and retires the old ones', () => {
    const { rm, host, code, token } = setup();
    const first = join(rm, code, { token });
    host.clear();
    const reopened = rm.reopenPairing(host);
    if (!reopened.ok) throw new Error('reopen failed');
    expect(reopened.roomId).not.toBe(code);
    expect(reopened.token).not.toBe(token);
    expect(first.phone.errors()).toEqual(['UNPAIRED']);
    expect(first.phone.closed?.code).toBe(4002);
    expect(host.of('peer_left')).toEqual([{ t: 'peer_left', role: 'controller' }]);

    host.clear();
    expect(join(rm, code, { token }).result).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(join(rm, code, { resume: first.resume }).result).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(host.of('pairing_refused').map((m) => m.reason)).toEqual(['retired_code', 'retired_code']);
    expect(join(rm, reopened.roomId, { token }).result).toMatchObject({ ok: false, code: 'BAD_TOKEN' });

    const second = join(rm, reopened.roomId, { token: reopened.token });
    expect(second.result).toEqual({ ok: true, claimed: true });
    expect(join(rm, reopened.roomId, { resume: first.resume }).result).toMatchObject({ ok: false, code: 'ROOM_CLAIMED' });
  });

  it('only the host can reopen', () => {
    const { rm, code, token } = setup();
    const { phone } = join(rm, code, { token });
    expect(rm.reopenPairing(phone)).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(rm.reopenPairing(new FakePeer())).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
  });

  it('keeps at most 8 retired codes; older ones are forgotten and the host is not told', () => {
    const { rm, host, code } = setup();
    const codes = [code];
    for (let i = 0; i < 9; i++) {
      const r = rm.reopenPairing(host);
      if (!r.ok) throw new Error('reopen failed');
      codes.push(r.roomId);
    }
    host.clear();
    expect(join(rm, codes[0]!).result).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(host.of('pairing_refused')).toEqual([]);
    expect(join(rm, codes[1]!).result).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(host.of('pairing_refused')).toEqual([{ t: 'pairing_refused', reason: 'retired_code' }]);
    expect(join(rm, codes[9]!).result).toEqual({ ok: true, claimed: true });
  });
});

describe('RoomManager host resume, grace and expiry', () => {
  it('a reload resumes an open room with the host key; no new token is minted', () => {
    const { rm, host, code, hostKey } = setup();
    rm.leave(host);
    const reloaded = new FakePeer();
    const r = rm.registerHost(reloaded, 'deck', { roomId: code, hostKey });
    expect(r).toMatchObject({ ok: true, roomId: code, resumed: true, pairing: 'open', controllerPresent: false });
    expect(r.ok && r.token).toBeUndefined();
  });

  it('a reload resumes a claimed room in the claimed state', () => {
    const { rm, host, code, token, hostKey } = setup();
    join(rm, code, { token });
    rm.leave(host);
    const r = rm.registerHost(new FakePeer(), 'deck', { roomId: code, hostKey });
    expect(r).toMatchObject({ ok: true, roomId: code, resumed: true, pairing: 'claimed', controllerPresent: true });
  });

  it('the pairing token is not a host key, and a retired code never resumes', () => {
    const { rm, host, code, token, hostKey } = setup();
    expect(rm.registerHost(new FakePeer(), 'deck', { roomId: code, hostKey: token })).toMatchObject({
      ok: true,
      resumed: false,
    });
    const reopened = rm.reopenPairing(host);
    expect(reopened.ok).toBe(true);
    expect(rm.registerHost(new FakePeer(), 'deck', { roomId: code, hostKey })).toMatchObject({ resumed: false });
  });

  it('a second tab with the host key takes the room over (REPLACED)', () => {
    const { rm, host, code, hostKey } = setup();
    rm.registerHost(new FakePeer(), 'deck', { roomId: code, hostKey });
    expect(host.errors()).toEqual(['REPLACED']);
  });

  it('keeps a room 30 s after its host leaves, then removes it and tells the phone', () => {
    const { rm, c, host, code, token } = setup();
    const { phone } = join(rm, code, { token });
    rm.leave(host);
    c.advance(29_000);
    rm.sweep();
    expect(rm.size).toBe(1);
    c.advance(2_000);
    rm.sweep();
    expect(rm.size).toBe(0);
    expect(phone.errors()).toEqual(['ROOM_EXPIRED']);
  });

  it('removes a room after 15 idle minutes, with its retired codes', () => {
    const { rm, c, host, code } = setup();
    const r = rm.reopenPairing(host);
    if (!r.ok) throw new Error('reopen failed');
    c.advance(15 * 60_000 + 1);
    rm.sweep();
    expect(rm.size).toBe(0);
    expect(host.errors()).toEqual(['ROOM_EXPIRED']);
    expect(join(rm, code).result).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    expect(join(rm, r.roomId).result).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
  });

  it('keepalive pings keep a paired room alive past the TTL (a P2P talk sends nothing else)', () => {
    const { rm, c, host, code, token } = setup();
    const { phone } = join(rm, code, { token });
    // 20 minutes of a P2P link: only the 20 s signaling keepalives reach the relay.
    for (let t = 0; t < 20 * 60_000; t += 20_000) {
      c.advance(20_000);
      rm.keepAlive(host);
      rm.keepAlive(phone);
      rm.sweep();
    }
    expect(rm.size).toBe(1);
    expect(host.errors()).toEqual([]);
    expect(phone.errors()).toEqual([]);
  });

  it('a keepalive from a socket in no room does nothing', () => {
    const { rm } = setup();
    expect(() => rm.keepAlive(new FakePeer())).not.toThrow();
  });

  it('a new code never collides with a current or retired code', () => {
    const { rm, host } = setup({ maxRooms: 1000 });
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const r = rm.reopenPairing(host);
      if (!r.ok) throw new Error('reopen failed');
      expect(seen.has(r.roomId)).toBe(false);
      seen.add(r.roomId);
    }
  });
});
