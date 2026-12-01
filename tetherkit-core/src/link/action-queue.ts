/**
 * A bounded, short-lived queue for reliable actions made while the controller is linking
 * (controller-reliability Req 1). Pure: no timers and no clock; the caller passes `now`.
 */
export interface QueuedAction {
  id: number;
  action: string;
  payload?: unknown;
  madeAt: number;
  expiresAt: number;
}

export type ActionOutcome = 'sent' | 'expired' | 'dropped';

export interface ActionQueueOptions {
  /** Most actions held at once. */
  max: number;
  /** How long a queued action may wait, in ms. */
  ttlMs: number;
}

export class ActionQueue {
  private items: QueuedAction[] = [];
  private nextId = 1;

  constructor(private readonly options: ActionQueueOptions) {}

  get size(): number {
    return this.items.length;
  }

  /** Earliest expiry, for the caller's single timer; null when empty. */
  get nextExpiry(): number | null {
    let min: number | null = null;
    for (const item of this.items) if (min === null || item.expiresAt < min) min = item.expiresAt;
    return min;
  }

  /**
   * Null when full; never evicts. With `replace`, a queued item with the same action name is
   * removed first (the caller reports it as dropped) and the new item goes to the end (D2).
   */
  enqueue(
    action: string,
    payload: unknown,
    now: number,
    options?: { replace?: boolean },
  ): { item: QueuedAction; replaced?: QueuedAction } | null {
    const index = options?.replace ? this.items.findIndex((i) => i.action === action) : -1;
    if (index < 0 && this.items.length >= this.options.max) return null;
    const replaced = index >= 0 ? this.items.splice(index, 1)[0] : undefined;
    const item: QueuedAction = { id: this.nextId++, action, madeAt: now, expiresAt: now + this.options.ttlMs };
    if (payload !== undefined) item.payload = payload;
    this.items.push(item);
    return replaced ? { item, replaced } : { item };
  }

  /** Removes and returns everything with `expiresAt <= now`. */
  expire(now: number): QueuedAction[] {
    const expired = this.items.filter((i) => i.expiresAt <= now);
    if (expired.length) this.items = this.items.filter((i) => i.expiresAt > now);
    return expired;
  }

  /**
   * Expires first, then sends in order. Each item leaves the queue before it is handed to
   * `send` (delivery is at most once). A refused send puts that item back at the front and
   * stops, keeping the rest in order.
   */
  drain(now: number, send: (item: QueuedAction) => boolean): { sent: QueuedAction[]; expired: QueuedAction[] } {
    const expired = this.expire(now);
    const sent: QueuedAction[] = [];
    while (this.items.length) {
      const item = this.items.shift()!;
      if (!send(item)) {
        this.items.unshift(item);
        break;
      }
      sent.push(item);
    }
    return { sent, expired };
  }

  /** Removes and returns everything (disconnect, fatal error). */
  clear(): QueuedAction[] {
    const all = this.items;
    this.items = [];
    return all;
  }
}
