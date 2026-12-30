import experimentSchema from '../../contracts/experiment.schema.json';
import profileSchema from '../../models/profile.schema.json';

export interface Limits {
  readonly min: number;
  readonly max: number | null;
  readonly integer: boolean;
}

/** Limits come from the schemas, so the form can never disagree with validation. */
function limitsIn(schema: unknown, path: string): Limits {
  let node = schema as Record<string, unknown>;
  for (const key of path.split('.')) {
    node = (node['properties'] as Record<string, Record<string, unknown>>)[key] ?? {};
  }
  const { minimum, maximum, type } = node;
  if (typeof minimum !== 'number') throw new Error(`No limits for ${path}`);
  return { min: minimum, max: typeof maximum === 'number' ? maximum : null, integer: type === 'integer' };
}
export const experimentLimits = (path: string): Limits => limitsIn(experimentSchema, path);
export const profileLimits = (path: string): Limits => limitsIn(profileSchema, path);

export function describeLimits({ min, max }: Limits): string {
  const format = (n: number): string => n.toLocaleString('en-US');
  return max === null ? `${format(min)} or more` : `${format(min)} to ${format(max)}`;
}

/** Problem with a typed value, or null. */
export function fieldProblem(text: string, limits: Limits): string | null {
  if (!/^-?\d+(\.\d+)?$/.test(text.trim())) return 'Enter a number.';
  const value = Number(text);
  if (limits.integer && !Number.isInteger(value)) return 'Enter a whole number.';
  if (value < limits.min || (limits.max !== null && value > limits.max)) return `Must be ${describeLimits(limits)}.`;
  return null;
}

/** Copy of a JSON-like object with the value at a dotted path replaced. */
export function setPath<T extends object>(source: T, path: string, value: unknown): T {
  const [key = '', ...rest] = path.split('.');
  const record = source as Record<string, unknown>;
  const next = rest.length === 0 ? value : setPath(record[key] as object, rest.join('.'), value);
  return { ...source, [key]: next };
}
