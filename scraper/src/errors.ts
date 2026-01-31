/**
 * Structured error classes for the skills indexer
 */

/**
 * Base error class for all skill indexer errors
 */
export class SkillIndexerError extends Error {
  override readonly cause?: Error;

  constructor(
    message: string,
    public readonly code: string,
    cause?: Error
  ) {
    super(message, { cause });
    this.name = 'SkillIndexerError';
    this.cause = cause;

    // Maintain proper stack trace in V8 environments
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }

  /**
   * Convert to JSON-serializable object
   */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      message: this.message,
      code: this.code,
      cause: this.cause?.message,
      stack: this.stack,
    };
  }
}

/**
 * GitHub API errors (rate limits, auth, not found, etc.)
 */
export class GitHubError extends SkillIndexerError {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly rateLimitRemaining?: number,
    public readonly rateLimitReset?: number,
    cause?: Error
  ) {
    super(message, 'GITHUB_ERROR', cause);
    this.name = 'GitHubError';
  }

  /**
   * Check if this is a rate limit error
   */
  get isRateLimitError(): boolean {
    return this.statusCode === 403 && this.rateLimitRemaining === 0;
  }

  /**
   * Check if this is a not found error
   */
  get isNotFoundError(): boolean {
    return this.statusCode === 404;
  }

  /**
   * Check if this is an authentication error
   */
  get isAuthError(): boolean {
    return this.statusCode === 401;
  }

  /**
   * Get time until rate limit resets (in seconds)
   */
  get timeUntilReset(): number | undefined {
    if (!this.rateLimitReset) return undefined;
    return Math.max(0, this.rateLimitReset - Math.floor(Date.now() / 1000));
  }
}

/**
 * Errors parsing SKILL.md/json files
 */
export class ParseError extends SkillIndexerError {
  constructor(
    message: string,
    public readonly filePath: string,
    public readonly line?: number,
    public readonly column?: number,
    cause?: Error
  ) {
    super(message, 'PARSE_ERROR', cause);
    this.name = 'ParseError';
  }

  /**
   * Get a formatted location string
   */
  get location(): string {
    if (this.line !== undefined && this.column !== undefined) {
      return `${this.filePath}:${this.line}:${this.column}`;
    }
    if (this.line !== undefined) {
      return `${this.filePath}:${this.line}`;
    }
    return this.filePath;
  }
}

/**
 * Errors during AI classification
 */
export class ClassificationError extends SkillIndexerError {
  constructor(
    message: string,
    public readonly skillId: string,
    public readonly skillName?: string,
    public readonly rawResponse?: string,
    cause?: Error
  ) {
    super(message, 'CLASSIFICATION_ERROR', cause);
    this.name = 'ClassificationError';
  }

  /**
   * Check if this is a JSON parsing error
   */
  get isParseError(): boolean {
    return this.message.includes('Invalid classification response');
  }

  /**
   * Check if this is an API error
   */
  get isApiError(): boolean {
    return this.cause?.name === 'APIError';
  }
}

/**
 * Database operation errors
 */
export class DatabaseError extends SkillIndexerError {
  constructor(
    message: string,
    public readonly operation?: string,
    public readonly table?: string,
    cause?: Error
  ) {
    super(message, 'DATABASE_ERROR', cause);
    this.name = 'DatabaseError';
  }

  /**
   * Check if this is a constraint violation
   */
  get isConstraintViolation(): boolean {
    return (
      this.message.includes('UNIQUE constraint') ||
      this.message.includes('FOREIGN KEY constraint') ||
      this.message.includes('duplicate key')
    );
  }

  /**
   * Check if this is a connection error
   */
  get isConnectionError(): boolean {
    return (
      this.message.includes('ECONNREFUSED') ||
      this.message.includes('connection') ||
      this.message.includes('timeout')
    );
  }
}

/**
 * Configuration errors
 */
export class ConfigurationError extends SkillIndexerError {
  constructor(
    message: string,
    public readonly field?: string,
    public readonly expectedType?: string,
    cause?: Error
  ) {
    super(message, 'CONFIGURATION_ERROR', cause);
    this.name = 'ConfigurationError';
  }
}

/**
 * Embedding generation errors
 */
export class EmbeddingError extends SkillIndexerError {
  constructor(
    message: string,
    public readonly skillId?: string,
    public readonly provider?: string,
    cause?: Error
  ) {
    super(message, 'EMBEDDING_ERROR', cause);
    this.name = 'EmbeddingError';
  }
}

/**
 * Validation errors for input data
 */
export class ValidationError extends SkillIndexerError {
  constructor(
    message: string,
    public readonly field: string,
    public readonly value?: unknown,
    public readonly constraint?: string,
    cause?: Error
  ) {
    super(message, 'VALIDATION_ERROR', cause);
    this.name = 'ValidationError';
  }
}

/**
 * Network/HTTP errors (non-GitHub)
 */
export class NetworkError extends SkillIndexerError {
  constructor(
    message: string,
    public readonly url?: string,
    public readonly statusCode?: number,
    cause?: Error
  ) {
    super(message, 'NETWORK_ERROR', cause);
    this.name = 'NetworkError';
  }

  /**
   * Check if error is retryable
   */
  get isRetryable(): boolean {
    if (!this.statusCode) return true; // Network errors are typically retryable
    return (
      this.statusCode >= 500 ||
      this.statusCode === 429 ||
      this.statusCode === 408
    );
  }
}

/**
 * Error codes for programmatic handling
 */
export const ErrorCodes = {
  // GitHub errors
  GITHUB_RATE_LIMIT: 'GITHUB_RATE_LIMIT',
  GITHUB_NOT_FOUND: 'GITHUB_NOT_FOUND',
  GITHUB_AUTH_FAILED: 'GITHUB_AUTH_FAILED',
  GITHUB_API_ERROR: 'GITHUB_API_ERROR',

  // Parse errors
  PARSE_INVALID_FRONTMATTER: 'PARSE_INVALID_FRONTMATTER',
  PARSE_MISSING_FIELD: 'PARSE_MISSING_FIELD',
  PARSE_INVALID_JSON: 'PARSE_INVALID_JSON',

  // Classification errors
  CLASSIFY_API_ERROR: 'CLASSIFY_API_ERROR',
  CLASSIFY_INVALID_RESPONSE: 'CLASSIFY_INVALID_RESPONSE',
  CLASSIFY_TIMEOUT: 'CLASSIFY_TIMEOUT',

  // Database errors
  DB_CONNECTION_FAILED: 'DB_CONNECTION_FAILED',
  DB_CONSTRAINT_VIOLATION: 'DB_CONSTRAINT_VIOLATION',
  DB_QUERY_FAILED: 'DB_QUERY_FAILED',

  // Config errors
  CONFIG_MISSING: 'CONFIG_MISSING',
  CONFIG_INVALID: 'CONFIG_INVALID',

  // Embedding errors
  EMBEDDING_API_ERROR: 'EMBEDDING_API_ERROR',
  EMBEDDING_INVALID_RESPONSE: 'EMBEDDING_INVALID_RESPONSE',

  // Validation errors
  VALIDATION_REQUIRED: 'VALIDATION_REQUIRED',
  VALIDATION_TYPE: 'VALIDATION_TYPE',
  VALIDATION_FORMAT: 'VALIDATION_FORMAT',

  // Network errors
  NETWORK_TIMEOUT: 'NETWORK_TIMEOUT',
  NETWORK_CONNECTION: 'NETWORK_CONNECTION',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

/**
 * Helper to wrap unknown errors in SkillIndexerError
 */
export function wrapError(error: unknown, defaultMessage: string): SkillIndexerError {
  if (error instanceof SkillIndexerError) {
    return error;
  }

  if (error instanceof Error) {
    return new SkillIndexerError(error.message || defaultMessage, 'UNKNOWN_ERROR', error);
  }

  return new SkillIndexerError(
    typeof error === 'string' ? error : defaultMessage,
    'UNKNOWN_ERROR'
  );
}

/**
 * Type guard to check if an error is a SkillIndexerError
 */
export function isSkillIndexerError(error: unknown): error is SkillIndexerError {
  return error instanceof SkillIndexerError;
}

/**
 * Type guard to check if an error is retryable
 */
export function isRetryableError(error: unknown): boolean {
  if (error instanceof NetworkError) {
    return error.isRetryable;
  }

  if (error instanceof GitHubError) {
    return error.isRateLimitError || (error.statusCode !== undefined && error.statusCode >= 500);
  }

  if (error instanceof DatabaseError) {
    return error.isConnectionError;
  }

  return false;
}
