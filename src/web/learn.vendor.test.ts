import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * public/vendor/highlightjs/ is a committed copy of one file from a pinned dev dependency (see
 * scripts/vendor-highlight.mjs). These tests make sure the copy is what VERSION.txt says it is and has not been edited by
 * hand, and that it still matches the package that is installed.
 */

const DIR = join(process.cwd(), 'public/vendor/highlightjs');
const read = (name: string): Buffer => readFileSync(join(DIR, name));
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

function versionFile(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of read('VERSION.txt').toString('utf-8').split('\n')) {
    const match = /^([a-z0-9]+): (.+)$/.exec(line);
    if (match) out[match[1]] = match[2];
  }
  return out;
}

describe('the vendored highlighter', () => {
  it('is the file VERSION.txt describes, with its licence beside it', () => {
    const v = versionFile();
    expect(v.package).toBe('@highlightjs/cdn-assets');
    expect(v.license).toBe('BSD-3-Clause');
    expect(sha256(read('highlight.min.js'))).toBe(v.sha256);
    expect(read('LICENSE').toString('utf-8')).toContain('BSD 3-Clause');
  });

  it('is the version pinned in package.json (an exact version, no range)', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf-8')) as { devDependencies: Record<string, string> };
    const pinned = pkg.devDependencies['@highlightjs/cdn-assets'];
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
    expect(versionFile().version).toBe(pinned);
  });

  it('matches the installed package when it is installed (run yarn learn:vendor after changing the version)', () => {
    const installed = join(process.cwd(), 'node_modules/@highlightjs/cdn-assets/highlight.min.js');
    if (!existsSync(installed)) return; // the copy is what ships; the package is only needed to refresh it
    expect(sha256(readFileSync(installed))).toBe(versionFile().sha256);
  });
});
