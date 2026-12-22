/** Application error that is safe to show to API clients. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new ApiError(400, code, message, details);
export const notFound = (code: string, message: string) => new ApiError(404, code, message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new ApiError(409, code, message, details);
export const unprocessable = (code: string, message: string, details?: unknown) =>
  new ApiError(422, code, message, details);
export const unavailable = (code: string, message: string) => new ApiError(503, code, message);

/** Error raised by mining/ML code with a machine-readable code that jobs persist. */
export class PipelineError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PipelineError';
  }
}

/** Remove anything that looks like credentials from text before it is stored or returned. */
export function sanitizeMessage(text: string): string {
  return text
    .replace(/https?:\/\/[^\s/@:]+:[^\s/@]+@/gi, 'https://***@')
    .replace(/(gh[pousr]_[A-Za-z0-9]{20,})/g, '***')
    .replace(/(token|password|secret)=\S+/gi, '$1=***')
    .slice(0, 800);
}
