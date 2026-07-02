import type { DateComparison } from '@/types';
import { logger } from '@/utils/logger';

/**
 * Date-range filtering.
 *
 * The filter is inclusive on both ends and operates at day granularity for the
 * bounds (start = 00:00:00.000, end = 23:59:59.999 local time) so that a post
 * dated any time within the end day is still accepted.
 */
export class DateFilter {
  private readonly startMs: number | null;
  private readonly endMs: number | null;

  constructor(startDate: string, endDate: string) {
    this.startMs = parseBound(startDate, 'start');
    this.endMs = parseBound(endDate, 'end');
    logger.debug(
      'date-filter',
      `Range initialised start=${startDate || '(none)'} end=${endDate || '(none)'}`,
    );
  }

  /** True when no bounds are configured (accept everything by date). */
  get isUnbounded(): boolean {
    return this.startMs === null && this.endMs === null;
  }

  /**
   * Compare an ISO timestamp against the range.
   *  - 'accepted' : within range (or unbounded)
   *  - 'too-new'  : after the end bound
   *  - 'too-old'  : before the start bound
   *  - 'unknown'  : timestamp missing/unparseable
   */
  compare(iso: string): DateComparison {
    if (!iso) return 'unknown';
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return 'unknown';
    if (this.endMs !== null && t > this.endMs) return 'too-new';
    if (this.startMs !== null && t < this.startMs) return 'too-old';
    return 'accepted';
  }
}

function parseBound(value: string, kind: 'start' | 'end'): number | null {
  if (!value) return null;
  // Interpret the YYYY-MM-DD (or date-time) input in local time.
  const parts = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!parts) {
    const t = Date.parse(value);
    return Number.isNaN(t) ? null : t;
  }
  const year = parseInt(parts[1], 10);
  const month = parseInt(parts[2], 10) - 1;
  const day = parseInt(parts[3], 10);
  const d =
    kind === 'start'
      ? new Date(year, month, day, 0, 0, 0, 0)
      : new Date(year, month, day, 23, 59, 59, 999);
  return d.getTime();
}
