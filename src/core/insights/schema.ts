/**
 * The small part of JSON Schema that the analyses use. Claude Code enforces a schema itself, but other
 * commands can't, so the app checks every answer with this.
 */

export type Schema =
  | { type: 'object'; properties: Record<string, Schema>; required: string[] }
  | { type: 'array'; items: Schema; maxItems?: number }
  | { type: 'string' | ['string', 'null']; enum?: string[]; maxLength?: number }
  | { type: 'integer' | 'number' | ['integer', 'null'] | ['number', 'null'] }
  | { type: 'boolean' };

/** Why `value` doesn't match, or undefined if it does. */
export function mismatch(value: unknown, schema: Schema, path = 'the answer'): string | undefined {
  const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (value === null) return types.includes('null') ? undefined : `${path} is missing.`;
  const type = types.find((name) => name !== 'null');

  if (type === 'object' && 'properties' in schema) {
    if (typeof value !== 'object' || Array.isArray(value)) return `${path} isn't an object.`;
    const record = value as Record<string, unknown>;
    for (const name of schema.required) {
      if (!(name in record)) return `${path} has no ${name}.`;
    }
    for (const [name, inner] of Object.entries(schema.properties)) {
      if (!(name in record)) continue;
      const problem = mismatch(record[name], inner, `${path}.${name}`);
      if (problem) return problem;
    }
    return undefined;
  }
  if (type === 'array' && 'items' in schema) {
    if (!Array.isArray(value)) return `${path} isn't a list.`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      return `${path} has more than ${schema.maxItems} items.`;
    }
    for (const [index, item] of value.entries()) {
      const problem = mismatch(item, schema.items, `${path}[${index}]`);
      if (problem) return problem;
    }
    return undefined;
  }
  if (type === 'string') {
    if (typeof value !== 'string') return `${path} isn't text.`;
    if ('enum' in schema && schema.enum && !schema.enum.includes(value)) {
      return `${path} isn't one of ${schema.enum.join(', ')}.`;
    }
    if (
      'maxLength' in schema &&
      schema.maxLength !== undefined &&
      value.length > schema.maxLength
    ) {
      return `${path} is longer than ${schema.maxLength} characters.`;
    }
    return undefined;
  }
  if (type === 'integer')
    return Number.isSafeInteger(value) ? undefined : `${path} isn't a whole number.`;
  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value)
      ? undefined
      : `${path} isn't a number.`;
  }
  if (type === 'boolean')
    return typeof value === 'boolean' ? undefined : `${path} isn't true or false.`;
  return `${path} has an unexpected type.`;
}

/**
 * Reads the JSON object in a command's answer. It may be inside a Markdown code block, or have a
 * sentence before or after it.
 */
export function readJson(text: string): unknown {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/.exec(text)?.[1];
  const candidate = fenced ?? text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end < start) throw new SyntaxError('No JSON object');
  return JSON.parse(candidate.slice(start, end + 1));
}

export const text = (maxLength = 400): Schema => ({ type: 'string', maxLength });
export const object = (properties: Record<string, Schema>): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
});
export const list = (items: Schema, maxItems?: number): Schema =>
  maxItems === undefined ? { type: 'array', items } : { type: 'array', items, maxItems };
