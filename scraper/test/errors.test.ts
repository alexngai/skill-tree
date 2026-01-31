/**
 * Tests for error classes
 */

import { describe, it, expect } from 'vitest';
import {
  SkillIndexerError,
  GitHubError,
  ParseError,
  ClassificationError,
  DatabaseError,
  ConfigurationError,
  EmbeddingError,
  ValidationError,
  NetworkError,
  ErrorCodes,
  wrapError,
  isSkillIndexerError,
  isRetryableError,
} from '../src/errors.js';

describe('SkillIndexerError', () => {
  it('should create error with message and code', () => {
    const error = new SkillIndexerError('Test error', 'TEST_CODE');

    expect(error.message).toBe('Test error');
    expect(error.code).toBe('TEST_CODE');
    expect(error.name).toBe('SkillIndexerError');
  });

  it('should preserve cause', () => {
    const cause = new Error('Original error');
    const error = new SkillIndexerError('Wrapped error', 'TEST_CODE', cause);

    expect(error.cause).toBe(cause);
  });

  it('should serialize to JSON', () => {
    const error = new SkillIndexerError('Test', 'CODE');
    const json = error.toJSON();

    expect(json.name).toBe('SkillIndexerError');
    expect(json.message).toBe('Test');
    expect(json.code).toBe('CODE');
  });
});

describe('GitHubError', () => {
  it('should detect rate limit errors', () => {
    const error = new GitHubError('Rate limit exceeded', 403, 0, Date.now() / 1000 + 3600);

    expect(error.isRateLimitError).toBe(true);
    expect(error.isNotFoundError).toBe(false);
    expect(error.isAuthError).toBe(false);
  });

  it('should detect not found errors', () => {
    const error = new GitHubError('Not found', 404);

    expect(error.isNotFoundError).toBe(true);
    expect(error.isRateLimitError).toBe(false);
  });

  it('should detect auth errors', () => {
    const error = new GitHubError('Unauthorized', 401);

    expect(error.isAuthError).toBe(true);
  });

  it('should calculate time until reset', () => {
    const resetTime = Math.floor(Date.now() / 1000) + 60;
    const error = new GitHubError('Rate limit', 403, 0, resetTime);

    const timeUntilReset = error.timeUntilReset;
    expect(timeUntilReset).toBeGreaterThan(0);
    expect(timeUntilReset).toBeLessThanOrEqual(60);
  });
});

describe('ParseError', () => {
  it('should include file path', () => {
    const error = new ParseError('Invalid frontmatter', '/path/to/SKILL.md');

    expect(error.filePath).toBe('/path/to/SKILL.md');
    expect(error.location).toBe('/path/to/SKILL.md');
  });

  it('should format location with line number', () => {
    const error = new ParseError('Syntax error', '/path/to/file.md', 42);

    expect(error.location).toBe('/path/to/file.md:42');
  });

  it('should format location with line and column', () => {
    const error = new ParseError('Syntax error', '/path/to/file.md', 42, 15);

    expect(error.location).toBe('/path/to/file.md:42:15');
  });
});

describe('ClassificationError', () => {
  it('should include skill info', () => {
    const error = new ClassificationError('Failed to classify', 'skill-123', 'Test Skill');

    expect(error.skillId).toBe('skill-123');
    expect(error.skillName).toBe('Test Skill');
  });

  it('should detect parse errors', () => {
    const error = new ClassificationError('Invalid classification response: unexpected token');

    expect(error.isParseError).toBe(true);
  });

  it('should store raw response', () => {
    const error = new ClassificationError(
      'Parse failed',
      'skill-1',
      'Skill',
      '{"invalid": json}'
    );

    expect(error.rawResponse).toBe('{"invalid": json}');
  });
});

describe('DatabaseError', () => {
  it('should include operation and table', () => {
    const error = new DatabaseError('Insert failed', 'INSERT', 'skills');

    expect(error.operation).toBe('INSERT');
    expect(error.table).toBe('skills');
  });

  it('should detect constraint violations', () => {
    const error = new DatabaseError('UNIQUE constraint failed: skills.slug');

    expect(error.isConstraintViolation).toBe(true);
    expect(error.isConnectionError).toBe(false);
  });

  it('should detect connection errors', () => {
    const error = new DatabaseError('ECONNREFUSED');

    expect(error.isConnectionError).toBe(true);
    expect(error.isConstraintViolation).toBe(false);
  });
});

describe('NetworkError', () => {
  it('should include URL and status', () => {
    const error = new NetworkError('Request failed', 'https://api.example.com', 500);

    expect(error.url).toBe('https://api.example.com');
    expect(error.statusCode).toBe(500);
  });

  it('should mark 5xx as retryable', () => {
    const error = new NetworkError('Server error', 'https://api.example.com', 503);

    expect(error.isRetryable).toBe(true);
  });

  it('should mark 429 as retryable', () => {
    const error = new NetworkError('Too many requests', 'https://api.example.com', 429);

    expect(error.isRetryable).toBe(true);
  });

  it('should mark 4xx as not retryable', () => {
    const error = new NetworkError('Bad request', 'https://api.example.com', 400);

    expect(error.isRetryable).toBe(false);
  });

  it('should mark network errors without status as retryable', () => {
    const error = new NetworkError('Connection timeout', 'https://api.example.com');

    expect(error.isRetryable).toBe(true);
  });
});

describe('EmbeddingError', () => {
  it('should include skill and provider info', () => {
    const error = new EmbeddingError('Embedding failed', 'skill-123', 'openai');

    expect(error.skillId).toBe('skill-123');
    expect(error.provider).toBe('openai');
  });
});

describe('ValidationError', () => {
  it('should include field and value info', () => {
    const error = new ValidationError('Invalid URL', 'homepage', 'not-a-url', 'url');

    expect(error.field).toBe('homepage');
    expect(error.value).toBe('not-a-url');
    expect(error.constraint).toBe('url');
  });
});

describe('ConfigurationError', () => {
  it('should include field and expected type', () => {
    const error = new ConfigurationError(
      'Invalid config',
      'database.port',
      'number'
    );

    expect(error.field).toBe('database.port');
    expect(error.expectedType).toBe('number');
  });
});

describe('wrapError', () => {
  it('should return SkillIndexerError unchanged', () => {
    const original = new GitHubError('Test', 404);
    const wrapped = wrapError(original, 'Default message');

    expect(wrapped).toBe(original);
  });

  it('should wrap regular Error', () => {
    const original = new Error('Original message');
    const wrapped = wrapError(original, 'Default message');

    expect(wrapped).toBeInstanceOf(SkillIndexerError);
    expect(wrapped.message).toBe('Original message');
    expect(wrapped.cause).toBe(original);
  });

  it('should wrap string', () => {
    const wrapped = wrapError('String error', 'Default');

    expect(wrapped).toBeInstanceOf(SkillIndexerError);
    expect(wrapped.message).toBe('String error');
  });

  it('should use default message for unknown types', () => {
    const wrapped = wrapError(null, 'Default message');

    expect(wrapped.message).toBe('Default message');
  });
});

describe('isSkillIndexerError', () => {
  it('should return true for SkillIndexerError', () => {
    const error = new SkillIndexerError('Test', 'CODE');
    expect(isSkillIndexerError(error)).toBe(true);
  });

  it('should return true for subclasses', () => {
    expect(isSkillIndexerError(new GitHubError('Test', 404))).toBe(true);
    expect(isSkillIndexerError(new ParseError('Test', '/path'))).toBe(true);
    expect(isSkillIndexerError(new DatabaseError('Test'))).toBe(true);
  });

  it('should return false for regular Error', () => {
    expect(isSkillIndexerError(new Error('Test'))).toBe(false);
  });

  it('should return false for non-errors', () => {
    expect(isSkillIndexerError('string')).toBe(false);
    expect(isSkillIndexerError(null)).toBe(false);
  });
});

describe('isRetryableError', () => {
  it('should mark retryable NetworkError', () => {
    expect(isRetryableError(new NetworkError('Error', 'url', 500))).toBe(true);
    expect(isRetryableError(new NetworkError('Error', 'url', 400))).toBe(false);
  });

  it('should mark rate limit GitHubError as retryable', () => {
    expect(isRetryableError(new GitHubError('Rate limit', 403, 0))).toBe(true);
  });

  it('should mark 5xx GitHubError as retryable', () => {
    expect(isRetryableError(new GitHubError('Server error', 502))).toBe(true);
  });

  it('should mark connection DatabaseError as retryable', () => {
    expect(isRetryableError(new DatabaseError('ECONNREFUSED'))).toBe(true);
    expect(isRetryableError(new DatabaseError('UNIQUE constraint'))).toBe(false);
  });
});

describe('ErrorCodes', () => {
  it('should have expected codes', () => {
    expect(ErrorCodes.GITHUB_RATE_LIMIT).toBe('GITHUB_RATE_LIMIT');
    expect(ErrorCodes.PARSE_MISSING_FIELD).toBe('PARSE_MISSING_FIELD');
    expect(ErrorCodes.DB_CONNECTION_FAILED).toBe('DB_CONNECTION_FAILED');
    expect(ErrorCodes.EMBEDDING_API_ERROR).toBe('EMBEDDING_API_ERROR');
  });
});
