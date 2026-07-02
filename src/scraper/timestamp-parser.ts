import { logger } from '@/utils/logger';

/**
 * Facebook timestamp parser.
 *
 * Facebook renders timestamps in many locale- and recency-dependent formats.
 * This module converts any of them into a normalized JavaScript `Date` (and
 * hence an ISO-8601 string) so that date-range filtering can work reliably.
 *
 * Supported inputs (case-insensitive) include:
 *   - "Just now" / "now"
 *   - "5 seconds ago" / "5 secs ago" / "5s"
 *   - "5 minutes ago" / "5 mins ago" / "5m"
 *   - "2 hours ago" / "2 hrs ago" / "2h"
 *   - "3 days ago" / "3d"
 *   - "2 weeks ago" / "2w"
 *   - "Today" / "Today at 10:30 AM"
 *   - "Yesterday" / "Yesterday at 4:05 PM"
 *   - "June 5 at 10:30 AM"      (assumes current year)
 *   - "Jun 5"                   (assumes current year)
 *   - "May 22"
 *   - "July 1, 2026" / "July 1, 2026 at 10:30 AM"
 *   - "June 2026"               (month + year -> 1st of month)
 *   - Full titles: "Thursday, June 5, 2026 at 10:30 AM"
 *   - ISO strings and epoch seconds/millis (defensive fallbacks)
 *
 * The best source is usually the `title` / `aria-label` attribute on the
 * timestamp anchor, which Facebook often populates with a full absolute date.
 * Callers should prefer those attributes and fall back to the visible text.
 */

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export interface ParseResult {
  date: Date | null;
  iso: string;
  /** Which parsing branch produced the result (for debug logging). */
  strategy: string;
}

const EMPTY: ParseResult = { date: null, iso: '', strategy: 'none' };

/**
 * Parse a raw timestamp string relative to a reference "now" (defaults to the
 * current time). Returns a ParseResult; `date` is null when unparseable.
 */
export function parseTimestamp(raw: string | null | undefined, now: Date = new Date()): ParseResult {
  if (!raw) return EMPTY;
  const original = raw;
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return EMPTY;

  const lower = text.toLowerCase();

  // 1) "Just now" / "now"
  if (/^(just now|now)$/.test(lower)) {
    return build(new Date(now), 'just-now', original);
  }

  // 2) Relative "<n> <unit> ago" or compact "<n><unit>"  (e.g. "5m", "2h", "3d")
  const rel = parseRelative(lower, now);
  if (rel) return build(rel, 'relative', original);

  // 3) Today / Yesterday (optionally "at HH:MM AM/PM")
  const dayWord = parseTodayYesterday(lower, now);
  if (dayWord) return build(dayWord, 'day-word', original);

  // 4) Epoch seconds/millis (all digits)
  if (/^\d{10,13}$/.test(text)) {
    const n = parseInt(text, 10);
    const ms = text.length <= 10 ? n * 1000 : n;
    const d = new Date(ms);
    if (isValid(d)) return build(d, 'epoch', original);
  }

  // 5) Native ISO / Date-parseable absolute strings (weekday-prefixed titles too)
  const absolute = parseAbsolute(text, now);
  if (absolute) return build(absolute, 'absolute', original);

  // 6) "Month Year" only (e.g. "June 2026")
  const monthYear = parseMonthYear(lower);
  if (monthYear) return build(monthYear, 'month-year', original);

  logger.debug('timestamp', `Unparseable timestamp: "${original}"`);
  return EMPTY;
}

/** Parse relative expressions like "5 minutes ago" or compact "5m". */
function parseRelative(lower: string, now: Date): Date | null {
  // Long form: "<n> <unit>[s] ago"
  const long = lower.match(
    /^(\d+)\s*(second|sec|minute|min|hour|hr|day|week|month|year)s?\s*(?:ago)?$/,
  );
  // Compact form: "<n><unit>" e.g. 5m, 2h, 3d, 4w, 6mo, 1y  (with optional "ago")
  const compact = lower.match(/^(\d+)\s*(s|m|h|d|w|mo|y)\s*(?:ago)?$/);

  let n: number;
  let unit: string;
  if (long) {
    n = parseInt(long[1], 10);
    unit = long[2];
  } else if (compact) {
    n = parseInt(compact[1], 10);
    unit = compact[2];
  } else {
    return null;
  }

  const d = new Date(now);
  switch (unit) {
    case 's':
    case 'sec':
    case 'second':
      d.setSeconds(d.getSeconds() - n);
      break;
    case 'm':
    case 'min':
    case 'minute':
      d.setMinutes(d.getMinutes() - n);
      break;
    case 'h':
    case 'hr':
    case 'hour':
      d.setHours(d.getHours() - n);
      break;
    case 'd':
    case 'day':
      d.setDate(d.getDate() - n);
      break;
    case 'w':
    case 'week':
      d.setDate(d.getDate() - n * 7);
      break;
    case 'mo':
    case 'month':
      d.setMonth(d.getMonth() - n);
      break;
    case 'y':
    case 'year':
      d.setFullYear(d.getFullYear() - n);
      break;
    default:
      return null;
  }
  return d;
}

/** Parse "Today"/"Yesterday" with an optional "at HH:MM AM/PM" time. */
function parseTodayYesterday(lower: string, now: Date): Date | null {
  const m = lower.match(/^(today|yesterday)(?:\s+at\s+(.+))?$/);
  if (!m) return null;
  const d = new Date(now);
  if (m[1] === 'yesterday') d.setDate(d.getDate() - 1);
  const time = m[2] ? parseTimeOfDay(m[2]) : null;
  if (time) {
    d.setHours(time.hours, time.minutes, 0, 0);
  } else {
    // Midday keeps day-range comparisons robust against tz edges.
    d.setHours(12, 0, 0, 0);
  }
  return d;
}

/**
 * Parse absolute date phrases such as:
 *   "June 5 at 10:30 AM", "Jun 5", "May 22", "July 1, 2026",
 *   "Thursday, June 5, 2026 at 10:30 AM", plain ISO strings.
 */
function parseAbsolute(text: string, now: Date): Date | null {
  // Drop a leading weekday, if present ("Thursday, June 5 ...").
  let t = text.replace(
    /^(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s*/i,
    '',
  );
  // Split optional time component ("... at 10:30 AM").
  let timePart: string | null = null;
  const atSplit = t.split(/\s+at\s+/i);
  if (atSplit.length === 2) {
    t = atSplit[0].trim();
    timePart = atSplit[1].trim();
  }

  // Pattern: "<Month> <day>[, <year>]"
  const md = t.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
  if (md) {
    const month = MONTHS[md[1].toLowerCase()];
    if (month !== undefined) {
      const day = parseInt(md[2], 10);
      const year = md[3] ? parseInt(md[3], 10) : inferYear(month, day, now);
      const d = new Date(year, month, day, 12, 0, 0, 0);
      applyTime(d, timePart);
      if (isValid(d)) return d;
    }
  }

  // Pattern: "<day> <Month>[ <year>]" (day-first locales)
  const dm = t.match(/^(\d{1,2})\s+([A-Za-z]+)\.?(?:,?\s+(\d{4}))?$/);
  if (dm) {
    const month = MONTHS[dm[2].toLowerCase()];
    if (month !== undefined) {
      const day = parseInt(dm[1], 10);
      const year = dm[3] ? parseInt(dm[3], 10) : inferYear(month, day, now);
      const d = new Date(year, month, day, 12, 0, 0, 0);
      applyTime(d, timePart);
      if (isValid(d)) return d;
    }
  }

  // Last resort: hand to the native Date parser (covers ISO strings, etc.).
  const native = new Date(text);
  if (isValid(native)) return native;

  return null;
}

/** Parse a bare "Month Year" phrase to the first day of that month. */
function parseMonthYear(lower: string): Date | null {
  const m = lower.match(/^([a-z]+)\.?\s+(\d{4})$/);
  if (!m) return null;
  const month = MONTHS[m[1]];
  if (month === undefined) return null;
  return new Date(parseInt(m[2], 10), month, 1, 12, 0, 0, 0);
}

/** Parse "10:30 AM" / "4:05 pm" / "22:15" into {hours, minutes}. */
function parseTimeOfDay(raw: string): { hours: number; minutes: number } | null {
  const m = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let hours = parseInt(m[1], 10);
  const minutes = m[2] ? parseInt(m[2], 10) : 0;
  const ampm = m[3]?.toLowerCase();
  if (ampm === 'pm' && hours < 12) hours += 12;
  if (ampm === 'am' && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

function applyTime(d: Date, timePart: string | null): void {
  if (!timePart) return;
  const t = parseTimeOfDay(timePart);
  if (t) d.setHours(t.hours, t.minutes, 0, 0);
}

/**
 * When a year is omitted, Facebook implies the current year — unless that would
 * place the date in the future, in which case it belongs to the previous year.
 */
function inferYear(month: number, day: number, now: Date): number {
  const year = now.getFullYear();
  const candidate = new Date(year, month, day, 12, 0, 0, 0);
  // Allow a small forward slack (clock skew) before rolling back a year.
  if (candidate.getTime() - now.getTime() > 24 * 60 * 60 * 1000) {
    return year - 1;
  }
  return year;
}

function isValid(d: Date): boolean {
  return d instanceof Date && !Number.isNaN(d.getTime());
}

function build(date: Date, strategy: string, _original: string): ParseResult {
  return { date, iso: date.toISOString(), strategy };
}
