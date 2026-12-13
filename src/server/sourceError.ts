/** A failure reported by, or while reaching, a source of financial data. Carries no request details. */
export class SourceError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`The data source reported ${code}`);
    this.code = code;
  }
}
