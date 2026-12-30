/** A configured safety limit was reached. The run fails explicitly; nothing is truncated. */
export class SimulationLimitError extends Error {
  readonly limit: string;
  constructor(limit: string, message: string) {
    super(message);
    this.name = 'SimulationLimitError';
    this.limit = limit;
  }
}

/** The engine contradicted its own rules. Always a bug. */
export class InvariantError extends Error {
  constructor(message: string) {
    super(`Engine invariant violated: ${message}`);
    this.name = 'InvariantError';
  }
}
