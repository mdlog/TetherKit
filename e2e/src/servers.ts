/**
 * Starts the signaling relay and both apps' Vite dev servers on free ports,
 * so e2e checks never collide with other projects on the machine.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

/** Ports used by other services on the main dev machine (see project-status.md). */
export const RESERVED_PORTS = new Set([5173, 8787, 8797]);

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const START_TIMEOUT_MS = 30_000;

export interface Servers {
  relayUrl: string;
  deckUrl: string;
  phantomUrl: string;
  stop(): Promise<void>;
}

interface Proc {
  name: string;
  child: ChildProcess;
  output: string[];
}

function freePort(taken: Set<number>): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => {
        if (!port || RESERVED_PORTS.has(port) || taken.has(port)) resolve(freePort(taken));
        else {
          taken.add(port);
          resolve(port);
        }
      });
    });
  });
}

function start(name: string, args: string[], env: Record<string, string>): Proc {
  const output: string[] = [];
  const child = spawn('pnpm', args, {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env, FORCE_COLOR: '0' },
    // Own process group, so stop() also kills the processes pnpm spawns.
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const keep = (chunk: Buffer) => {
    output.push(chunk.toString());
    if (output.length > 200) output.shift();
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  return { name, child, output };
}

async function waitForHttp(proc: Proc, url: string): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (proc.child.exitCode !== null) break;
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`${proc.name} did not start at ${url}.\n${proc.output.join('').slice(-2000)}`);
}

function kill(proc: Proc, signal: NodeJS.Signals): void {
  if (proc.child.pid === undefined || proc.child.exitCode !== null) return;
  try {
    process.kill(-proc.child.pid, signal);
  } catch {
    /* already gone */
  }
}

export const APPS = ['tether-deck', 'phantom-beam'] as const;
export type AppName = (typeof APPS)[number];

export interface Stack {
  relayUrl: string;
  /** Base URL of each started app, for example `http://localhost:41234`. */
  apps: Partial<Record<AppName, string>>;
  stop(): Promise<void>;
}

/** Starts the relay plus the given apps (dev servers, HTTP) on free ports. */
export async function startStack(apps: readonly AppName[]): Promise<Stack> {
  const taken = new Set<number>();
  const relayPort = await freePort(taken);
  const relayUrl = `http://localhost:${relayPort}`;

  const relay = start('signaling-relay', ['--filter', 'signaling-relay', 'exec', 'tsx', 'src/server.ts'], {
    PORT: String(relayPort),
    // All browsers reach the relay through the Vite proxy, so they share one IP.
    RATE_CONNECTIONS_PER_MIN: '600',
    RATE_ROOM_OPS_PER_MIN: '600',
  });
  const appEnv = { RELAY_URL: relayUrl, DEV_HTTPS: '0' };
  const started: { app: AppName; port: number; proc: Proc }[] = [];
  for (const app of apps) {
    const port = await freePort(taken);
    started.push({ app, port, proc: start(app, ['--filter', app, 'exec', 'vite', '--port', String(port), '--strictPort'], appEnv) });
  }
  const procs = [relay, ...started.map((s) => s.proc)];

  const stop = async () => {
    for (const proc of procs) kill(proc, 'SIGTERM');
    await new Promise((r) => setTimeout(r, 500));
    for (const proc of procs) kill(proc, 'SIGKILL');
  };

  try {
    await Promise.all([
      waitForHttp(relay, `${relayUrl}/healthz`),
      ...started.map((s) => waitForHttp(s.proc, `http://localhost:${s.port}/`)),
    ]);
  } catch (error) {
    await stop();
    throw error;
  }
  const urls: Partial<Record<AppName, string>> = {};
  for (const s of started) urls[s.app] = `http://localhost:${s.port}`;
  return { relayUrl, apps: urls, stop };
}

export async function startServers(): Promise<Servers> {
  const stack = await startStack(APPS);
  return { relayUrl: stack.relayUrl, deckUrl: stack.apps['tether-deck']!, phantomUrl: stack.apps['phantom-beam']!, stop: stack.stop };
}
