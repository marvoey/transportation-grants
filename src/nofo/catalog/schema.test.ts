import { describe, expect, it } from 'vitest';
import { inferSchema } from './schema.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rec = (n: number, over: Record<string, unknown> = {}) => ({
  opportunity_id: uuid(n),
  opportunity_status: n % 2 ? 'posted' : 'forecasted',
  tagline: null,
  agency_email: `person${n}@example.test`,
  summary: { post_date: '2026-10-01', award_ceiling: n % 3 ? 100 * n : null, ratio: 0.5, applicant_types: ['a', 'b'].slice(0, (n % 2) + 1), updated_at: '2026-11-01T00:00:00+00:00' },
  ...over,
});
const many = (count: number, over?: (n: number) => Record<string, unknown>) => Array.from({ length: count }, (_, i) => rec(i + 1, over?.(i + 1)));

describe('inferSchema', () => {
  const { jsonSchema, fields, records } = inferSchema(many(40));
  const props = jsonSchema.properties as Record<string, any>;

  it('is a JSON Schema document that says it is inferred and how many listings it saw', () => {
    expect(jsonSchema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(String(jsonSchema.description)).toMatch(/Inferred from 40 listings/);
    expect(records).toBe(40);
    expect(jsonSchema.type).toBe('object');
  });

  it('knows types, formats and which fields are always present', () => {
    expect(props.opportunity_id).toMatchObject({ type: 'string', format: 'uuid' });
    expect(props.tagline).toEqual({ type: 'null' });
    expect(props.summary.properties.post_date).toMatchObject({ type: 'string', format: 'date' });
    expect(props.summary.properties.updated_at.format).toBe('date-time');
    expect(jsonSchema.required).toEqual(expect.arrayContaining(['opportunity_id', 'tagline', 'summary']));
  });

  it('lists the values seen for a short code with few distinct values, and not for unique text', () => {
    expect(props.opportunity_status.enum).toEqual(['forecasted', 'posted']);
    expect(props.agency_email.enum).toBeUndefined();
    expect(JSON.stringify(jsonSchema)).not.toContain('person1@example.test');
    expect(JSON.stringify(fields)).not.toContain('person1@example.test');
  });

  it('does not list values from a small sample', () => {
    const small = inferSchema(many(5)).jsonSchema.properties as Record<string, any>;
    expect(small.opportunity_status.enum).toBeUndefined();
  });

  it('marks a field that is sometimes null, with integer and number merged, and ranges', () => {
    const ceiling = props.summary.properties.award_ceiling;
    expect(ceiling.type).toEqual(['integer', 'null']);
    expect(ceiling.minimum).toBe(100);
    expect(props.summary.properties.ratio).toMatchObject({ type: 'number', minimum: 0.5, maximum: 0.5 });
    const mixed = inferSchema([{ v: 1 }, { v: 1.5 }]).jsonSchema.properties as Record<string, any>;
    expect(mixed.v.type).toBe('number');
  });

  it('describes lists and their items, and leaves out of "required" a field some listings lack', () => {
    const types = props.summary.properties.applicant_types;
    expect(types).toMatchObject({ type: 'array', minItems: 1, maxItems: 2, items: { type: 'string' } });
    const some = inferSchema([{ a: 1, b: 2 }, { a: 3 }]).jsonSchema;
    expect(some.required).toEqual(['a']);
  });

  it('gives a flat table with how often each field is present and null', () => {
    const byPath = Object.fromEntries(fields.map((f) => [f.path, f]));
    expect(byPath.opportunity_id).toMatchObject({ types: ['string'], present: 40, of: 40, nulls: 0 });
    expect(byPath.tagline).toMatchObject({ types: ['null'], present: 40, nulls: 40 });
    expect(byPath['summary.award_ceiling']).toMatchObject({ present: 40, of: 40 });
    expect(byPath['summary.award_ceiling'].nulls).toBeGreaterThan(0);
    expect(byPath['summary.applicant_types[]']).toMatchObject({ types: ['string'] });
    expect(byPath['summary.applicant_types'].notes.join(' ')).toMatch(/list of 1–2 items/);
    const sparse = inferSchema([{ a: { x: 1 } }, { a: { x: 2 } }, { b: 1 }]).fields.find((f) => f.path === 'a.x')!;
    expect(sparse).toMatchObject({ present: 2, of: 2 });
    expect(inferSchema([{ a: 1 }, {}]).fields.find((f) => f.path === 'a')).toMatchObject({ present: 1, of: 2 });
  });

  it('ignores things that are not objects and copes with an empty set', () => {
    expect(inferSchema([null, 'x', [], 3]).records).toBe(0);
    expect(inferSchema([]).fields).toEqual([]);
  });

  it('stops descending at a depth limit instead of recursing forever', () => {
    let deep: unknown = { leaf: 1 };
    for (let i = 0; i < 40; i++) deep = { n: deep };
    expect(() => inferSchema([deep])).not.toThrow();
  });
});
