import { startServers } from './src/servers';

/**
 * Starts local servers unless E2E_DECK_URL and E2E_PHANTOM_URL are already set,
 * for example to run the same checks against production:
 *   E2E_DECK_URL=https://tetherkit.pages.dev E2E_PHANTOM_URL=https://phantom-beam.pages.dev pnpm test:layout
 */
export default async function globalSetup(): Promise<(() => Promise<void>) | undefined> {
  if (process.env.E2E_DECK_URL && process.env.E2E_PHANTOM_URL) return undefined;
  const servers = await startServers();
  process.env.E2E_DECK_URL = servers.deckUrl;
  process.env.E2E_PHANTOM_URL = servers.phantomUrl;
  return servers.stop;
}
