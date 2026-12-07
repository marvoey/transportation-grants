import { config as dotenvConfig } from 'dotenv';
import type { Config } from '../types/index.js';

// Load environment variables
dotenvConfig();

/** Positive integer env var, falling back to the default on missing/invalid values. */
function intEnv(name: string, fallback: number): number {
  const parsed = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(): Config {
  return {
    // Not required at startup, so the app still starts without it: the routes and CLIs that call the
    // language model check this lazily.
    anthropic: {
      apiKey: process.env.ANTHROPIC_API_KEY,
      baseUrl: process.env.ANTHROPIC_BASE_URL, // undefined => SDK default (api.anthropic.com)
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5',
      extractionModel: process.env.ANTHROPIC_EXTRACTION_MODEL || undefined,
      maxTokens: parseInt(process.env.ANTHROPIC_MAX_TOKENS || '1024', 10),
    },
    // Optional, like anthropic: only the NOFO ingestion CLI needs the key.
    simpler: {
      apiKey: process.env.SIMPLER_GRANTS_API_KEY || undefined,
      baseUrl: process.env.SIMPLER_GRANTS_BASE_URL || 'https://api.simpler.grants.gov',
      timeoutMs: intEnv('SIMPLER_TIMEOUT_MS', 30000),
      maxRetries: intEnv('SIMPLER_MAX_RETRIES', 3),
    },
    nofo: {
      dataDir: process.env.NOFO_DATA_DIR || 'data/opportunities',
      maxDownloadBytes: intEnv('NOFO_MAX_DOWNLOAD_BYTES', 50 * 1024 * 1024),
      maxPackageBytes: intEnv('NOFO_MAX_PACKAGE_BYTES', 200 * 1024 * 1024),
    },
    server: {
      name: 'grantflow',
      version: '1.0.0',
    },
    logLevel: (process.env.LOG_LEVEL as Config['logLevel']) || 'info',
  };
}

// Singleton config instance
let configInstance: Config | null = null;

export function getConfig(): Config {
  if (!configInstance) {
    configInstance = loadConfig();
  }
  return configInstance;
}

// Simple logger based on config log level
const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

export const logger = {
  debug: (message: string, ...args: any[]) => {
    const config = getConfig();
    if (LOG_LEVELS[config.logLevel] <= LOG_LEVELS.debug) {
      console.debug(`[DEBUG] ${message}`, ...args);
    }
  },
  info: (message: string, ...args: any[]) => {
    const config = getConfig();
    if (LOG_LEVELS[config.logLevel] <= LOG_LEVELS.info) {
      console.info(`[INFO] ${message}`, ...args);
    }
  },
  warn: (message: string, ...args: any[]) => {
    const config = getConfig();
    if (LOG_LEVELS[config.logLevel] <= LOG_LEVELS.warn) {
      console.warn(`[WARN] ${message}`, ...args);
    }
  },
  error: (message: string, ...args: any[]) => {
    const config = getConfig();
    if (LOG_LEVELS[config.logLevel] <= LOG_LEVELS.error) {
      console.error(`[ERROR] ${message}`, ...args);
    }
  },
};
