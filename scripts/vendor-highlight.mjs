// Copies the prebuilt highlight.js browser file (the "common languages" build, which includes TypeScript,
// JavaScript, JSON, Bash, HTML and CSS) from node_modules into public/vendor/highlightjs/, so the learner pages
// (public/learn/) can load it from their own origin. The copy is committed: the site has no build step and does
// not read node_modules at run time.
//
// Run: yarn learn:vendor     (repeatable; leaves no diff when the version has not changed)
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'node_modules', '@highlightjs', 'cdn-assets');
const target = join(root, 'public', 'vendor', 'highlightjs');

const pkg = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
mkdirSync(target, { recursive: true });
copyFileSync(join(source, 'highlight.min.js'), join(target, 'highlight.min.js'));
copyFileSync(join(source, 'LICENSE'), join(target, 'LICENSE'));

const sha256 = createHash('sha256').update(readFileSync(join(target, 'highlight.min.js'))).digest('hex');
writeFileSync(
  join(target, 'VERSION.txt'),
  [
    `package: ${pkg.name}`,
    `version: ${pkg.version}`,
    `license: ${pkg.license}`,
    `file: highlight.min.js`,
    `sha256: ${sha256}`,
    '',
    'Copied by scripts/vendor-highlight.mjs (yarn learn:vendor). Do not edit by hand.',
    '',
  ].join('\n')
);
console.log(`Copied ${pkg.name}@${pkg.version} to public/vendor/highlightjs/ (sha256 ${sha256.slice(0, 12)}…)`);
