/**
 * The JSON Schema of one full listing (`GET /v1/opportunities/{opportunity_id}`), taken from the API's own published
 * OpenAPI document. Unlike the schema inferred from downloaded listings (schema.ts), this is what the API promises,
 * and it includes the branches a search hit lacks: `attachments` (the documents) and `competitions` (the application
 * windows and forms).
 *
 * The OpenAPI document is public. It is fetched with no API key, from the configured API host only, and read with a size
 * cap. Every `$ref` is resolved so the result is one self-contained schema; a reference that points back to itself is cut
 * and marked rather than followed forever.
 */

export const LISTING_PATH = '/v1/opportunities/{opportunity_id}';
const OPENAPI_PATH = '/openapi.json';
const MAX_BYTES = 3_000_000;
const MAX_DEPTH = 12;

export class ApiSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiSchemaError';
  }
}

export interface ApiSchemaField {
  /** Dotted path; `[]` marks the items of a list, for example `attachments[]`. */
  path: string;
  /** JSON types the API allows, without `null`; empty when the API does not say. */
  types: string[];
  nullable: boolean;
  /** The API's own description of the field. */
  description: string;
  /** Plain notes: format, allowed values, range. */
  notes: string[];
}

export interface ApiListingSchema {
  jsonSchema: Record<string, unknown>;
  fields: ApiSchemaField[];
  apiVersion: string | null;
  /** Where it was read from, without any query string. */
  source: string;
}

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);

// What is kept of each schema node. Examples are dropped: they are sample data, not part of the shape.
const KEPT = ['type', 'format', 'enum', 'description', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'default', 'deprecated'] as const;

function uniqueTypes(type: unknown): string | string[] | undefined {
  if (typeof type === 'string') return type;
  if (!Array.isArray(type)) return undefined;
  const list = [...new Set(type.filter((t): t is string => typeof t === 'string'))];
  return list.length === 1 ? list[0] : list;
}

/** Resolves every `$ref` and tidies the OpenAPI quirks (repeated types) into plain JSON Schema. */
export function resolveSchema(node: unknown, components: Obj, stack: string[] = [], depth = 0): unknown {
  if (!isObject(node)) return node;
  if (typeof node.$ref === 'string') {
    const name = node.$ref.split('/').pop() ?? '';
    const target = components[name];
    if (stack.includes(name)) return { description: `(this refers back to ${name}, shown above)` };
    if (!isObject(target)) throw new ApiSchemaError('The OpenAPI document has a reference that cannot be resolved.');
    // A node can carry its own keys next to the $ref (for example a `type`): they apply on top.
    const { $ref: _ref, ...own } = node;
    const merged = resolveSchema(target, components, [...stack, name], depth + 1);
    return isObject(merged) ? { ...merged, ...(resolveSchema(own, components, stack, depth + 1) as Obj) } : merged;
  }
  if (depth > MAX_DEPTH) return { description: '(nested too deeply to show)' };

  const out: Obj = {};
  for (const key of KEPT) {
    if (node[key] === undefined) continue;
    out[key] = key === 'type' ? uniqueTypes(node.type) : node[key];
  }
  if (isObject(node.properties)) {
    out.properties = Object.fromEntries(Object.entries(node.properties).map(([name, child]) => [name, resolveSchema(child, components, stack, depth + 1)]));
  }
  if (Array.isArray(node.required)) out.required = node.required;
  if (node.items !== undefined) out.items = resolveSchema(node.items, components, stack, depth + 1);
  if (isObject(node.additionalProperties)) out.additionalProperties = resolveSchema(node.additionalProperties, components, stack, depth + 1);
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    const list = node[key];
    if (Array.isArray(list)) out[key] = list.map((child) => resolveSchema(child, components, stack, depth + 1));
  }
  return out;
}

function typesOf(node: Obj): { types: string[]; nullable: boolean } {
  const found = new Set<string>();
  const add = (t: unknown) => {
    if (typeof t === 'string') found.add(t);
    else if (Array.isArray(t)) t.forEach(add);
  };
  add(node.type);
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    const list = node[key];
    if (!Array.isArray(list)) continue;
    for (const child of list) {
      if (!isObject(child)) continue;
      const inner = typesOf(child);
      inner.types.forEach((t) => found.add(t));
      if (inner.nullable) found.add('null');
    }
  }
  const nullable = found.delete('null');
  return { types: [...found], nullable };
}

function describe(node: Obj): string {
  if (typeof node.description === 'string' && node.description.trim()) return node.description.replace(/\s+/g, ' ').trim();
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    const list = node[key];
    if (Array.isArray(list)) for (const child of list) if (isObject(child) && typeof child.description === 'string' && child.description.trim()) return child.description.replace(/\s+/g, ' ').trim();
  }
  return '';
}

function notesOf(node: Obj): string[] {
  const notes: string[] = [];
  if (typeof node.format === 'string') notes.push(`format: ${node.format}`);
  if (Array.isArray(node.enum)) {
    const values = node.enum.filter((v) => v !== null).map(String);
    notes.push(`allowed values (${values.length}): ${values.join(', ')}`);
  }
  if (typeof node.minimum === 'number' || typeof node.maximum === 'number') notes.push(`range ${node.minimum ?? '…'} to ${node.maximum ?? '…'}`);
  if (node.deprecated === true) notes.push('deprecated');
  return notes;
}

/** The object or list branches to descend into: the node's own, or the non-null branch of an anyOf. */
function branches(node: Obj): Obj[] {
  const own = [node];
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    const list = node[key];
    if (Array.isArray(list)) for (const child of list) if (isObject(child)) own.push(child);
  }
  return own;
}

/** A flat table of fields, one row per field and per object or list in it. */
export function fieldTable(root: unknown): ApiSchemaField[] {
  const rows: ApiSchemaField[] = [];
  const walk = (node: unknown, path: string, depth: number): void => {
    if (!isObject(node) || depth > MAX_DEPTH) return;
    if (path) {
      const { types, nullable } = typesOf(node);
      const notes = notesOf(node);
      for (const branch of branches(node).slice(1)) notes.push(...notesOf(branch).filter((n) => !notes.includes(n)));
      rows.push({ path, types, nullable, description: describe(node), notes });
    }
    for (const branch of branches(node)) {
      if (isObject(branch.properties)) {
        for (const [name, child] of Object.entries(branch.properties)) walk(child, path ? `${path}.${name}` : name, depth + 1);
      }
      if (branch.items !== undefined) walk(branch.items, `${path}[]`, depth + 1);
    }
  };
  walk(root, '', 0);
  return rows;
}

/** Builds the listing schema from a parsed OpenAPI document. */
export function buildListingSchema(openapi: unknown, source: string): ApiListingSchema {
  if (!isObject(openapi) || !isObject(openapi.paths) || !isObject(openapi.components)) {
    throw new ApiSchemaError('The API document is not an OpenAPI document.');
  }
  const components = isObject(openapi.components.schemas) ? openapi.components.schemas : {};
  const path = openapi.paths[LISTING_PATH];
  const response =
    isObject(path) && isObject(path.get) && isObject(path.get.responses) && isObject(path.get.responses['200']) ? path.get.responses['200'] : null;
  const content = response && isObject(response.content) && isObject(response.content['application/json']) ? response.content['application/json'] : null;
  if (!content || content.schema === undefined) throw new ApiSchemaError('The API document has no response schema for a single listing.');

  const resolved = resolveSchema(content.schema, components);
  if (!isObject(resolved)) throw new ApiSchemaError('The listing schema could not be read.');
  const apiVersion = isObject(openapi.info) && typeof openapi.info.version === 'string' ? openapi.info.version : null;
  const jsonSchema: Obj = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: `Simpler.Grants.gov: response of GET ${LISTING_PATH}`,
    description: "The API's published schema for one full listing, with every reference resolved. This is what the API promises; the schema inferred from downloaded listings shows what the data contains.",
    ...resolved,
  };
  return { jsonSchema, fields: fieldTable(resolved), apiVersion, source };
}

export interface FetchOpenApiOptions {
  baseUrl: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Fetches and parses the OpenAPI document from the API host, with no key, no redirects and a size cap. */
export async function fetchOpenApi(options: FetchOpenApiOptions): Promise<{ openapi: unknown; source: string }> {
  const base = new URL(options.baseUrl);
  if (base.protocol !== 'https:') throw new ApiSchemaError('The API address must use https.');
  const url = new URL(OPENAPI_PATH, base);
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(options.timeoutMs ?? 20_000) });
  } catch {
    throw new ApiSchemaError('Could not reach the API to read its published schema.');
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    throw new ApiSchemaError(`The API answered HTTP ${response.status} when its published schema was requested.`);
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new ApiSchemaError('Could not read the API response.');
  }
  if (text.length > MAX_BYTES) throw new ApiSchemaError('The API document is larger than expected.');
  try {
    return { openapi: JSON.parse(text), source: `${url.origin}${url.pathname}` };
  } catch {
    throw new ApiSchemaError('The API document is not valid JSON.');
  }
}
