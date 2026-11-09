import { existsSync, readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { ApiSchemaError, buildListingSchema, fetchOpenApi, fieldTable, LISTING_PATH, resolveSchema } from './api-schema.js';

const doc = (over: Record<string, unknown> = {}) => ({
  info: { version: 'v9' },
  paths: { [LISTING_PATH]: { get: { responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Response' } } } } } } } },
  components: {
    schemas: {
      Response: { type: 'object', properties: { data: { $ref: '#/components/schemas/Listing' }, message: { type: 'string', description: 'The message' } } },
      Listing: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid', description: 'The ID', example: 'SECRET-EXAMPLE' },
          title: { type: ['string', 'null', 'null'], description: 'The title' },
          status: { type: ['string'], enum: ['posted', 'closed'] },
          money: { type: ['integer', 'null'], minimum: 0 },
          files: { type: 'array', description: 'Documents', items: { $ref: '#/components/schemas/File' } },
          parent: { anyOf: [{ $ref: '#/components/schemas/Node' }, { type: 'null' }], description: 'Optional parent' },
          loose: { description: 'No type given' },
        },
      },
      File: { type: 'object', properties: { name: { type: 'string', description: 'File name' }, size: { type: 'integer' } } },
      Node: { type: 'object', properties: { label: { type: 'string' }, child: { $ref: '#/components/schemas/Node' } } },
    },
  },
  ...over,
});

describe('buildListingSchema', () => {
  const built = buildListingSchema(doc(), 'https://api.example.test/openapi.json');
  const data = (built.jsonSchema.properties as any).data;

  it('resolves every reference into one self-contained JSON Schema and tidies repeated types', () => {
    expect(built.jsonSchema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(JSON.stringify(built.jsonSchema)).not.toContain('$ref');
    expect(data.properties.title.type).toEqual(['string', 'null']);
    expect(data.properties.status.type).toBe('string');
    expect(data.properties.files.items.properties.name.description).toBe('File name');
    expect(built.apiVersion).toBe('v9');
    expect(built.source).toBe('https://api.example.test/openapi.json');
  });

  it('drops example values and cuts a reference that points back to itself', () => {
    expect(JSON.stringify(built.jsonSchema)).not.toContain('SECRET-EXAMPLE');
    const node = data.properties.parent.anyOf[0];
    expect(node.properties.child.description).toMatch(/refers back to Node/);
  });

  it('gives a flat table: types without null, nullable, the API\'s description, and notes', () => {
    const byPath = Object.fromEntries(built.fields.map((f) => [f.path, f]));
    expect(byPath['data.id']).toMatchObject({ types: ['string'], nullable: false, description: 'The ID', notes: ['format: uuid'] });
    expect(byPath['data.title']).toMatchObject({ types: ['string'], nullable: true });
    expect(byPath['data.status'].notes).toEqual(['allowed values (2): posted, closed']);
    expect(byPath['data.money']).toMatchObject({ types: ['integer'], nullable: true });
    expect(byPath['data.money'].notes[0]).toMatch(/range 0/);
    expect(byPath['data.files']).toMatchObject({ types: ['array'] });
    expect(byPath['data.files[]'].types).toEqual(['object']);
    expect(byPath['data.files[].name'].description).toBe('File name');
    expect(byPath['data.parent']).toMatchObject({ nullable: true, description: 'Optional parent' });
    expect(byPath['data.parent.label']).toBeTruthy();
    expect(byPath['data.loose']).toMatchObject({ types: [], description: 'No type given' });
  });

  it('fails clearly when the document is not what it expects', () => {
    expect(() => buildListingSchema({}, 'x')).toThrow(ApiSchemaError);
    expect(() => buildListingSchema(doc({ paths: {} }), 'x')).toThrow(/no response schema/);
    const bad = doc();
    (bad.components.schemas as any).Listing = { $ref: '#/components/schemas/Missing' };
    expect(() => buildListingSchema(bad, 'x')).toThrow(/cannot be resolved/);
  });

  it('stops at a depth limit instead of recursing forever', () => {
    let node: any = { type: 'string' };
    for (let i = 0; i < 40; i++) node = { type: 'object', properties: { n: node } };
    expect(() => fieldTable(resolveSchema(node, {}))).not.toThrow();
  });
});

describe('fetchOpenApi', () => {
  const ok = (body: string, init: ResponseInit = {}) => (async () => new Response(body, { status: 200, ...init })) as unknown as typeof fetch;

  it('reads the document from the API host with no key and no redirects', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      seen = { url: String(url), init };
      return new Response('{"a":1}', { status: 200 });
    }) as unknown as typeof fetch;
    const result = await fetchOpenApi({ baseUrl: 'https://api.example.test', fetchImpl });
    expect(result).toEqual({ openapi: { a: 1 }, source: 'https://api.example.test/openapi.json' });
    expect(seen!.url).toBe('https://api.example.test/openapi.json');
    expect(seen!.init.redirect).toBe('manual');
    expect(JSON.stringify(seen!.init.headers)).not.toMatch(/key/i);
  });

  it('refuses a plain-http address, a redirect, an error status, a huge body and invalid JSON', async () => {
    await expect(fetchOpenApi({ baseUrl: 'http://api.example.test', fetchImpl: ok('{}') })).rejects.toThrow(/https/);
    await expect(fetchOpenApi({ baseUrl: 'https://api.example.test', fetchImpl: (async () => new Response(null, { status: 302, headers: { location: 'https://evil.test/' } })) as unknown as typeof fetch })).rejects.toThrow(/HTTP 302/);
    await expect(fetchOpenApi({ baseUrl: 'https://api.example.test', fetchImpl: (async () => new Response('x', { status: 500 })) as unknown as typeof fetch })).rejects.toThrow(/HTTP 500/);
    await expect(fetchOpenApi({ baseUrl: 'https://api.example.test', fetchImpl: ok('x'.repeat(3_100_000)) })).rejects.toThrow(/larger/);
    await expect(fetchOpenApi({ baseUrl: 'https://api.example.test', fetchImpl: ok('<html>') })).rejects.toThrow(/not valid JSON/);
    await expect(fetchOpenApi({ baseUrl: 'https://api.example.test', fetchImpl: (async () => { throw new Error('boom https://secret'); }) as unknown as typeof fetch })).rejects.toThrow(/Could not reach/);
  });
});

const SAVED = process.env.OPENAPI_SAMPLE;
describe.runIf(Boolean(SAVED) && existsSync(SAVED ?? ''))('the real published document (OPENAPI_SAMPLE)', () => {
  it('yields the listing with attachments, competitions and forms', () => {
    const built = buildListingSchema(JSON.parse(readFileSync(SAVED!, 'utf-8')), 'sample');
    const paths = built.fields.map((f) => f.path);
    for (const p of ['data.opportunity_id', 'data.summary.award_ceiling', 'data.attachments[].download_path', 'data.competitions[].competition_instructions[].file_name', 'data.competitions[].competition_forms[].form.form_name']) {
      expect(paths, p).toContain(p);
    }
    expect(JSON.stringify(built.jsonSchema)).not.toContain('$ref');
  });
});
