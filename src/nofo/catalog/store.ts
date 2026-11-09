import { createReadStream, promises as fs } from 'fs';
import { randomBytes } from 'crypto';
import { createInterface } from 'readline';
import { join, resolve } from 'path';
import { z } from 'zod';
import { getConfig } from '../../config/config.js';

/**
 * Where the downloaded listings are kept: data/catalog/listings/ (git-ignored), one current copy.
 *
 *   data/catalog/listings/open.jsonl + manifest.json   one JSON line per open or forecasted listing, as the
 *                                                       single-listing call returned it (form definitions removed)
 *
 * Only this one fixed name ever reaches a path: nothing from a request does. A new download is written under
 * temporary names and moved into place only when it finished, so a failed or cancelled download never damages the
 * copy that is already there.
 */

export const CATALOG_SOURCES = ['listings'] as const;
export type CatalogSource = (typeof CATALOG_SOURCES)[number];

export const ManifestSchema = z
  .object({
    source: z.enum(CATALOG_SOURCES),
    startedAt: z.string(),
    finishedAt: z.string(),
    /** Listings kept in open.jsonl. */
    kept: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    search: z.object({
      pages: z.number().int().nonnegative(),
      pageSize: z.number().int().positive(),
      totalRecordsFirst: z.number().int().nonnegative().nullable(),
      totalRecordsLast: z.number().int().nonnegative().nullable(),
      duplicates: z.number().int().nonnegative(),
      invalid: z.number().int().nonnegative(),
    }),
    detail: z.object({
      /** Listings asked for, one call each. */
      requested: z.number().int().nonnegative(),
      /** Listings that could not be fetched or were too large, so are missing from the file. */
      failed: z.number().int().nonnegative(),
      failedIdsSample: z.array(z.string()).max(50),
      /** Form definitions removed from the saved records. */
      formsTrimmed: z.number().int().nonnegative(),
    }),
  })
  .strict();
export type Manifest = z.infer<typeof ManifestSchema>;

const DATA_FILE = 'open.jsonl';
const MANIFEST_FILE = 'manifest.json';

export class CatalogStore {
  readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = resolve(rootDir);
  }

  static fromConfig(): CatalogStore {
    return new CatalogStore(resolve(process.cwd(), getConfig().nofo.catalogDir));
  }

  private dir(source: CatalogSource): string {
    if (!(CATALOG_SOURCES as readonly string[]).includes(source)) throw new Error('Unknown catalog source.');
    return join(this.rootDir, source);
  }

  /** Path of the current data file (it may not exist). */
  dataPath(source: CatalogSource): string {
    return join(this.dir(source), DATA_FILE);
  }

  /** A fresh temporary path next to the final one, for a download in progress. */
  async tempPath(source: CatalogSource, label: string): Promise<string> {
    await fs.mkdir(this.dir(source), { recursive: true, mode: 0o700 });
    return join(this.dir(source), `.${label}-${randomBytes(6).toString('hex')}.tmp`);
  }

  /** Moves a finished temporary data file into place and writes its manifest. */
  async commit(source: CatalogSource, tempData: string, manifest: Manifest): Promise<void> {
    ManifestSchema.parse(manifest);
    const dir = this.dir(source);
    const tempManifest = await this.tempPath(source, 'manifest');
    await fs.writeFile(tempManifest, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    await fs.rename(tempData, join(dir, DATA_FILE));
    await fs.rename(tempManifest, join(dir, MANIFEST_FILE));
  }

  /** The manifest, or null when nothing was downloaded yet or the file is not one of ours. Fails closed. */
  async manifest(source: CatalogSource): Promise<Manifest | null> {
    try {
      const raw = await fs.readFile(join(this.dir(source), MANIFEST_FILE), 'utf-8');
      const parsed = ManifestSchema.safeParse(JSON.parse(raw));
      if (!parsed.success || parsed.data.source !== source) return null;
      await fs.access(this.dataPath(source));
      return parsed.data;
    } catch {
      return null;
    }
  }

  /** Reads the saved listings one at a time. A line that is not valid JSON is skipped and counted by the caller. */
  async *records(source: CatalogSource): AsyncGenerator<unknown, void, undefined> {
    const input = createReadStream(this.dataPath(source), { encoding: 'utf-8' });
    const lines = createInterface({ input, crlfDelay: Infinity });
    try {
      for await (const line of lines) {
        if (!line) continue;
        try {
          yield JSON.parse(line);
        } catch {
          yield null;
        }
      }
    } finally {
      // A reader that stops early (find) must not leave the file open.
      lines.close();
      input.destroy();
    }
  }

  /**
   * One saved record by opportunity ID, or null. The ID is only compared with what is in the file, never used as a path.
   * Stops reading at the first match.
   */
  async find(source: CatalogSource, id: string): Promise<unknown | null> {
    const wanted = id.toLowerCase();
    for await (const record of this.records(source)) {
      const found = (record as { opportunity_id?: unknown } | null)?.opportunity_id;
      if (typeof found === 'string' && found.toLowerCase() === wanted) return record;
    }
    return null;
  }

  /** Removes leftover temporary files from an interrupted download. */
  async clearTemp(source: CatalogSource): Promise<void> {
    let names: string[] = [];
    try {
      names = await fs.readdir(this.dir(source));
    } catch {
      return;
    }
    await Promise.all(names.filter((name) => name.endsWith('.tmp')).map((name) => fs.rm(join(this.dir(source), name), { force: true })));
  }
}
