import { getConfig } from '../../config/config.js';
import { SimplerGrantsClient } from '../simpler/client.js';
import { SimplerOpportunitySource } from '../simpler/source.js';
import type { CatalogSources } from './manager.js';

/** Sources from configuration. Throws SimplerApiError('config') when SIMPLER_GRANTS_API_KEY is missing. */
export function createCatalogSources(fetchImpl?: typeof fetch): CatalogSources {
  const { simpler } = getConfig();
  const client = new SimplerGrantsClient({
    apiKey: simpler.apiKey,
    baseUrl: simpler.baseUrl,
    // A page of 250 listings is about 1 MB: allow more time than a search for a handful.
    timeoutMs: Math.max(simpler.timeoutMs, 60_000),
    maxRetries: simpler.maxRetries,
    fetchImpl,
  });
  const source = new SimplerOpportunitySource(client);
  return { search: source, detail: source };
}
