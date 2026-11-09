import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), 'utf-8');

const index = read('public/index.html');
const chat = read('public/chat.html');
const data = read('public/data.html');
const agencies = read('public/agencies.html');

/** The links inside <nav>...</nav>, as "label -> href". */
function navLinks(html: string): string[] {
  const nav = /<nav[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
  return [...nav.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((m) => `${m[2]} -> ${m[1]}`);
}

function allHrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
}

describe('main navigation', () => {
  it('is the same on the home page and on chat.html', () => {
    expect(navLinks(index)).toEqual(navLinks(chat));
  });

  it('offers Home, the two chat modes and the Grants data page', () => {
    expect(navLinks(chat)).toEqual([
      'Home -> /',
      'Find grants -> /chat.html',
      'Assess a project -> /chat.html?mode=nofo',
      'Grants data -> /data.html',
    ]);
  });

  it('is the same on the Grants data page, which marks itself as the current link', () => {
    expect(navLinks(data)).toEqual(navLinks(chat));
    expect(data).toContain('<body data-page="data">');
  });

  it('is the same on the Agencies page, which highlights no link because it is not in the menu', () => {
    expect(navLinks(agencies)).toEqual(navLinks(chat));
    expect(agencies).toContain('<body data-page="agencies">');
  });

  it('marks each link with a data-nav key that has a matching chat tab', () => {
    for (const [key, tabId] of [['find', 'modeFindTab'], ['nofo', 'modeNofoTab']]) {
      expect(chat).toContain(`data-nav="${key}"`);
      expect(chat).toContain(`id="${tabId}"`);
    }
  });

  it('loads site-nav.js before nofo.js on chat.html so it hears the first mode event', () => {
    const nav = chat.indexOf('/js/site-nav.js');
    const nofo = chat.indexOf('/js/nofo.js');
    expect(nav).toBeGreaterThan(-1);
    expect(nofo).toBeGreaterThan(nav);
  });
});

describe('links in the pages', () => {
  const validModes = new Set(['nofo']);

  it('only point at the home page, the Grants data page, the Agencies page or chat.html with a known mode', () => {
    for (const html of [index, chat, data, agencies]) {
      for (const href of allHrefs(html)) {
        if (href.startsWith('/css/') || href.startsWith('http')) continue;
        if (href === '/' || href === '/data.html' || href === '/agencies.html' || href.startsWith('/api/catalog/file/')) continue;
        const url = new URL(href, 'http://localhost');
        expect(url.pathname, href).toBe('/chat.html');
        const mode = url.searchParams.get('mode');
        if (mode !== null) expect(validModes.has(mode), href).toBe(true);
      }
    }
  });

  it('no longer reference the removed pages', () => {
    const removed = ['search.html', 'eligibility.html', 'deadlines.html', 'details.html'];
    for (const name of ['chat.js', 'api.js']) expect(existsSync(join(root, 'public/js', name))).toBe(false);
    const files = ['public/index.html', 'public/chat.html', 'public/data.html', 'public/agencies.html', ...readdirSync(join(root, 'public/js')).map((f) => `public/js/${f}`)];
    for (const file of files) {
      const text = read(file);
      for (const name of removed) expect(text.includes(name), `${file} mentions ${name}`).toBe(false);
    }
    for (const name of removed) expect(existsSync(join(root, 'public', name))).toBe(false);
  });
});

describe('home page', () => {
  it('links one card to each chat mode', () => {
    expect(index).toContain('href="/chat.html"');
    expect(index).toContain('href="/chat.html?mode=nofo"');
    expect(index).not.toContain('mode=search');
  });

  it('states that the output is preliminary and avoids unproven savings claims', () => {
    expect(index).toMatch(/Preliminary guidance only/);
    expect(index).not.toMatch(/\bhours\b|\b70%|\b800\b/);
  });
});

describe('the product names', () => {
  const GF = '<span class="gf">Grant<span class="gf-flow">Flow</span></span>';
  const GR = '<span class="gf gr">Gov<span class="gf-flow">Rail</span></span>';

  it('are styled as the wordmark everywhere they appear as visible text', () => {
    for (const html of [index, chat]) {
      const body = html
        .replace(/<title>[\s\S]*?<\/title>/g, '')
        .replace(/<span class="brand-product">[\s\S]*?<\/span><\/span>/g, '') // header wordmark has its own markup
        .split(GF).join('')
        .split(GR).join('')
        .replace(/<[^>]+>/g, '<>'); // drop tags and attributes (alt text, hrefs)
      expect(body).not.toContain('GrantFlow');
      expect(body).not.toContain('GovRail');
    }
  });

  it('use the wordmark markup in the home page text', () => {
    expect(index.split(GF).length - 1).toBeGreaterThanOrEqual(4);
    expect(index.split(GR).length - 1).toBeGreaterThanOrEqual(1);
  });
});
