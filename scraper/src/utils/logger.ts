/**
 * Simple logger utility
 */

import pc from 'picocolors';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

let currentLevel: LogLevel = 'info';

export function setLogLevel(level: LogLevel): void {
  currentLevel = level;
}

function shouldLog(level: LogLevel): boolean {
  return LOG_LEVELS[level] >= LOG_LEVELS[currentLevel];
}

function formatTimestamp(): string {
  return new Date().toISOString().substring(11, 19);
}

export function debug(message: string, ...args: unknown[]): void {
  if (shouldLog('debug')) {
    console.log(pc.dim(`[${formatTimestamp()}] DEBUG:`), message, ...args);
  }
}

export function info(message: string, ...args: unknown[]): void {
  if (shouldLog('info')) {
    console.log(pc.blue(`[${formatTimestamp()}]`), message, ...args);
  }
}

export function warn(message: string, ...args: unknown[]): void {
  if (shouldLog('warn')) {
    console.warn(pc.yellow(`[${formatTimestamp()}] WARN:`), message, ...args);
  }
}

export function error(message: string, ...args: unknown[]): void {
  if (shouldLog('error')) {
    console.error(pc.red(`[${formatTimestamp()}] ERROR:`), message, ...args);
  }
}

export function success(message: string, ...args: unknown[]): void {
  console.log(pc.green(`[${formatTimestamp()}]`), message, ...args);
}

export const logger = {
  debug,
  info,
  warn,
  error,
  success,
  setLevel: setLogLevel,
};
