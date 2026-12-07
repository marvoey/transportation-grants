// Configuration Types
export interface Config {
  anthropic: {
    apiKey?: string;
    baseUrl?: string;
    model: string;
    /** Model for offline NOFO requirements extraction; falls back to `model`. */
    extractionModel?: string;
    maxTokens: number;
  };
  // Simpler.Grants.gov access and NOFO package storage (src/nofo). Neither is
  // required at startup: the ingestion CLI checks the key lazily.
  simpler: {
    apiKey?: string;
    baseUrl: string;
    timeoutMs: number;
    maxRetries: number;
  };
  nofo: {
    dataDir: string;
    maxDownloadBytes: number;
    maxPackageBytes: number;
  };
  server: {
    name: string;
    version: string;
  };
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

// Error Types
export class GrantServerError extends Error {
  constructor(
    public code: string,
    message: string,
    public retryable: boolean = false,
    public details?: any
  ) {
    super(message);
    this.name = 'GrantServerError';
  }
}
