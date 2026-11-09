/**
 * Infers the JSON Schema of an opportunity record from the records themselves.
 *
 * This is what the downloaded data really looks like, not what the API's published schema promises: a field is
 * `required` only if every record had it, a type list includes `null` only if a null was seen, and `enum` lists the
 * values that were seen (so it can be incomplete). The same pass also produces a flat table of fields with how often each
 * is present, for the page.
 *
 * Records are added one at a time and only counters and a few small sets are kept, so it never needs the whole set in
 * memory. No example value is kept, and a list of observed values is only kept for short codes with few distinct values.
 */

export interface SchemaField {
  /** Dotted path; `[]` marks the items of a list, for example `summary.applicant_types[]`. */
  path: string;
  /** JSON types seen, for example `["string", "null"]`. */
  types: string[];
  /** In how many of the parent objects the field is present (null counts as present). */
  present: number;
  of: number;
  /** How many of those values were null. */
  nulls: number;
  /** Plain notes: format, observed values, range, list length. */
  notes: string[];
}

export interface InferredSchema {
  /** A JSON Schema (draft 2020-12) document. */
  jsonSchema: Record<string, unknown>;
  fields: SchemaField[];
  records: number;
}

const MAX_ENUM = 30;
const MAX_ENUM_LENGTH = 60;
const MIN_FOR_ENUM = 20;
const MAX_DEPTH = 8;

const FORMATS: Array<[name: string, test: RegExp]> = [
  ['uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  ['date-time', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/],
  ['date', /^\d{4}-\d{2}-\d{2}$/],
  ['uri', /^https?:\/\/[^\s]+$/i],
];

class Node {
  count = 0;
  readonly types = new Map<string, number>();
  readonly children = new Map<string, Node>();
  objectCount = 0;
  item: Node | null = null;
  arrayCount = 0;
  minItems = Infinity;
  maxItems = 0;
  strings = 0;
  readonly formats = new Map<string, number>();
  distinct: Set<string> | null = new Set();
  minLength = Infinity;
  maxLength = 0;
  numbers = 0;
  allInteger = true;
  min = Infinity;
  max = -Infinity;
}

function typeOf(value: unknown): 'null' | 'boolean' | 'integer' | 'number' | 'string' | 'array' | 'object' | 'other' {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  switch (typeof value) {
    case 'boolean':
      return 'boolean';
    case 'number':
      return Number.isInteger(value) ? 'integer' : 'number';
    case 'string':
      return 'string';
    case 'object':
      return 'object';
    default:
      return 'other';
  }
}

export class SchemaBuilder {
  private readonly root = new Node();
  private records = 0;

  add(record: unknown): void {
    if (typeOf(record) !== 'object') return;
    this.records += 1;
    this.visit(this.root, record, 0);
  }

  private visit(node: Node, value: unknown, depth: number): void {
    node.count += 1;
    const type = typeOf(value);
    node.types.set(type, (node.types.get(type) ?? 0) + 1);
    if (depth >= MAX_DEPTH) return;

    if (type === 'object') {
      node.objectCount += 1;
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        let sub = node.children.get(key);
        if (!sub) {
          sub = new Node();
          node.children.set(key, sub);
        }
        this.visit(sub, child, depth + 1);
      }
    } else if (type === 'array') {
      const list = value as unknown[];
      node.arrayCount += 1;
      node.minItems = Math.min(node.minItems, list.length);
      node.maxItems = Math.max(node.maxItems, list.length);
      for (const entry of list) {
        node.item ??= new Node();
        this.visit(node.item, entry, depth + 1);
      }
    } else if (type === 'string') {
      const text = value as string;
      node.strings += 1;
      node.minLength = Math.min(node.minLength, text.length);
      node.maxLength = Math.max(node.maxLength, text.length);
      const format = FORMATS.find(([, test]) => test.test(text))?.[0] ?? 'none';
      node.formats.set(format, (node.formats.get(format) ?? 0) + 1);
      if (node.distinct) {
        if (text.length > MAX_ENUM_LENGTH) node.distinct = null;
        else {
          node.distinct.add(text);
          if (node.distinct.size > MAX_ENUM) node.distinct = null;
        }
      }
    } else if (type === 'integer' || type === 'number') {
      const n = value as number;
      node.numbers += 1;
      if (type === 'number') node.allInteger = false;
      node.min = Math.min(node.min, n);
      node.max = Math.max(node.max, n);
    }
  }

  result(): InferredSchema {
    const fields: SchemaField[] = [];
    const walk = (node: Node, path: string, of: number): void => {
      if (path) fields.push(this.field(node, path, of));
      if (node.objectCount > 0) {
        for (const [name, child] of node.children) walk(child, path ? `${path}.${name}` : name, node.objectCount);
      }
      if (node.item) walk(node.item, `${path}[]`, node.item.count);
    };
    walk(this.root, '', this.records);

    const jsonSchema: Record<string, unknown> = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'Simpler.Grants.gov opportunity (inferred from downloaded listings)',
      description:
        `Inferred from ${this.records} listings. A field is "required" only if every listing had it; "enum" lists the values seen, which may not be all the values the API allows.`,
      ...this.schemaOf(this.root),
    };
    return { jsonSchema, fields, records: this.records };
  }

  private typeList(node: Node): string[] {
    const seen = new Set(node.types.keys());
    // An integer is also a number: say "number" once if both were seen.
    if (seen.has('integer') && seen.has('number')) seen.delete('integer');
    const order = ['string', 'integer', 'number', 'boolean', 'object', 'array', 'null'];
    return [...seen].filter((t) => t !== 'other').sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }

  private stringFormat(node: Node): string | null {
    if (node.strings === 0 || node.formats.size !== 1) return null;
    const [name] = [...node.formats.keys()];
    return name === 'none' ? null : name;
  }

  private observed(node: Node): string[] | null {
    if (node.distinct && node.strings >= MIN_FOR_ENUM && node.distinct.size * 2 <= node.strings && this.stringFormat(node) === null) {
      return [...node.distinct].sort();
    }
    return null;
  }

  private schemaOf(node: Node): Record<string, unknown> {
    const types = this.typeList(node);
    const out: Record<string, unknown> = { type: types.length === 1 ? types[0] : types };

    if (node.strings > 0) {
      const format = this.stringFormat(node);
      if (format) out.format = format;
      const values = this.observed(node);
      if (values) out.enum = node.types.has('null') ? [...values, null] : values;
    }
    if (node.numbers > 0) {
      out.minimum = node.min;
      out.maximum = node.max;
    }
    if (node.objectCount > 0) {
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [name, child] of node.children) {
        properties[name] = this.schemaOf(child);
        if (child.count === node.objectCount) required.push(name);
      }
      out.properties = properties;
      if (required.length) out.required = required;
    }
    if (node.arrayCount > 0) {
      out.minItems = node.minItems;
      out.maxItems = node.maxItems;
      out.items = node.item ? this.schemaOf(node.item) : {};
    }
    return out;
  }

  private field(node: Node, path: string, of: number): SchemaField {
    const notes: string[] = [];
    const format = this.stringFormat(node);
    if (format) notes.push(`format: ${format}`);
    const values = this.observed(node);
    if (values) notes.push(`values seen: ${values.join(', ')}`);
    if (node.strings > 0 && !format && !values && node.minLength !== Infinity) notes.push(`text, ${node.minLength}–${node.maxLength} characters`);
    if (node.numbers > 0) notes.push(`${node.allInteger ? 'whole numbers' : 'numbers'} from ${node.min} to ${node.max}`);
    if (node.arrayCount > 0) notes.push(`list of ${node.minItems === node.maxItems ? node.minItems : `${node.minItems}–${node.maxItems}`} items`);
    return {
      path,
      types: this.typeList(node),
      present: node.count,
      of,
      nulls: node.types.get('null') ?? 0,
      notes,
    };
  }
}

/** Convenience for a list already in memory. */
export function inferSchema(records: Iterable<unknown>): InferredSchema {
  const builder = new SchemaBuilder();
  for (const record of records) builder.add(record);
  return builder.result();
}
