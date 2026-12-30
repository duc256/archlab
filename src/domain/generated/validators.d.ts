export interface SchemaError {
  readonly instancePath: string;
  readonly keyword: string;
  readonly message?: string;
  readonly params: Readonly<Record<string, unknown>>;
}
export interface SchemaValidator {
  (data: unknown): boolean;
  errors?: readonly SchemaError[] | null;
}
export const experimentSchema: SchemaValidator;
export const resultSchema: SchemaValidator;
export const profileSchema: SchemaValidator;
