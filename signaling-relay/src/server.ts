// Production entry point: read the environment, start the relay, stop on SIGTERM/SIGINT.
// Everything else lives in relay.ts, so tests can start a relay in-process on a random port.
import { ConfigError, loadConfig, type RelayConfig } from './config';
import { createRelay } from './relay';

let config: RelayConfig;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`[relay] refusing to start: ${error.message}`);
    process.exit(1);
  }
  throw error;
}

for (const warning of config.warnings) console.warn(`[relay] warning: ${warning}`);

const relay = createRelay(config);
const hops = config.clientIp.source === 'x-forwarded-for' ? `, ${config.clientIp.trustedHops} trusted hop(s)` : '';
// Names the provider and TTL only; the secret never reaches a log line.
const turn = config.turn ? `${config.turn.provider}, ${config.turn.ttlSec} s credentials` : 'off';
relay.listen(config.port).then(
  (port) => {
    console.log(
      `[relay] listening on :${port}${config.signalPath} (max ${config.maxRooms} rooms, TTL ${config.roomTtlMs / 60_000} min, client IP source: ${config.clientIp.source}${hops}, TURN: ${turn})`,
    );
  },
  (error: unknown) => {
    console.error('[relay] failed to listen:', error);
    process.exit(1);
  },
);

function shutdown(): void {
  void relay.close().then(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
