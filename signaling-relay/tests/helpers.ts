import type { ServerToClient } from 'tetherkit-core/signal';
import type { Peer } from '../src/room-manager';

let nextId = 0;

/** A socket stand-in that records what the relay sends it. */
export class FakePeer implements Peer {
  readonly id = `peer-${++nextId}`;
  role: Peer['role'] = null;
  roomId: string | null = null;
  readonly inbox: ServerToClient[] = [];
  closed: { code: number; reason: string } | null = null;

  constructor(readonly ip = '203.0.113.1') {}

  send(message: ServerToClient): void {
    this.inbox.push(message);
  }

  close(code: number, reason: string): void {
    this.closed = { code, reason };
  }

  /** Messages of one type, oldest first. */
  of<T extends ServerToClient['t']>(t: T): Extract<ServerToClient, { t: T }>[] {
    return this.inbox.filter((m): m is Extract<ServerToClient, { t: T }> => m.t === t);
  }

  errors(): string[] {
    return this.of('error').map((m) => m.code);
  }

  clear(): void {
    this.inbox.length = 0;
  }
}

export function clock(start = 1_700_000_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}
