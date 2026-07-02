import type { DebugLine } from '@/types';

/**
 * Lightweight logger with a DEBUG toggle.
 *
 * When debug mode is enabled every line is:
 *   1. printed to the console (grouped by tag), and
 *   2. forwarded to an optional sink so the popup can display a live debug feed.
 *
 * Info/warn/error are always printed regardless of the debug flag.
 */
class Logger {
  private debugEnabled = false;
  private sink: ((line: DebugLine) => void) | null = null;
  private readonly prefix = '[FBX]';

  setDebug(enabled: boolean): void {
    this.debugEnabled = enabled;
  }

  isDebug(): boolean {
    return this.debugEnabled;
  }

  /** Register a callback that receives every emitted line (for the popup feed). */
  setSink(sink: ((line: DebugLine) => void) | null): void {
    this.sink = sink;
  }

  debug(tag: string, message: string, ...args: unknown[]): void {
    if (!this.debugEnabled) return;
    // eslint-disable-next-line no-console
    console.debug(`${this.prefix}[${tag}]`, message, ...args);
    this.emit('debug', tag, message, args);
  }

  info(tag: string, message: string, ...args: unknown[]): void {
    // eslint-disable-next-line no-console
    console.info(`${this.prefix}[${tag}]`, message, ...args);
    this.emit('info', tag, message, args);
  }

  warn(tag: string, message: string, ...args: unknown[]): void {
    // eslint-disable-next-line no-console
    console.warn(`${this.prefix}[${tag}]`, message, ...args);
    this.emit('warn', tag, message, args);
  }

  error(tag: string, message: string, ...args: unknown[]): void {
    // eslint-disable-next-line no-console
    console.error(`${this.prefix}[${tag}]`, message, ...args);
    this.emit('error', tag, message, args);
  }

  private emit(
    level: DebugLine['level'],
    tag: string,
    message: string,
    args: unknown[],
  ): void {
    if (!this.sink) return;
    let full = message;
    if (args.length) {
      try {
        full += ' ' + args.map((a) => stringify(a)).join(' ');
      } catch {
        /* ignore serialization issues */
      }
    }
    this.sink({ ts: Date.now(), level, tag, message: full });
  }
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Shared singleton logger instance. */
export const logger = new Logger();
