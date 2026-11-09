import { createWriteStream, promises as fs } from 'fs';
import { once } from 'events';

/**
 * Stops writing and removes the partial file. It waits for the stream to close first: a file that was still being opened
 * would otherwise be created again after the removal.
 */
export async function discardWrite(stream: ReturnType<typeof createWriteStream> | null, path: string): Promise<void> {
  if (stream && !stream.closed) {
    const closed = once(stream, 'close').catch(() => undefined);
    stream.destroy();
    await closed;
  }
  await fs.rm(path, { force: true });
}

export class CatalogCancelled extends Error {
  constructor() {
    super('Cancelled.');
    this.name = 'CatalogCancelled';
  }
}
