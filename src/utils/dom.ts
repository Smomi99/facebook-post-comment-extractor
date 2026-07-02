/**
 * DOM helper utilities used by the detectors and parsers.
 *
 * All helpers are defensive: they never throw on missing nodes and prefer
 * semantic / accessibility attributes over fragile CSS class names.
 */

/** Trim and collapse whitespace of an element's visible text. */
export function textOf(el: Element | null | undefined): string {
  if (!el) return '';
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Return the first descendant matching any of the selectors. */
export function firstMatch(root: ParentNode, selectors: string[]): Element | null {
  for (const sel of selectors) {
    const el = root.querySelector(sel);
    if (el) return el;
  }
  return null;
}

/** Query all elements matching any selector, de-duplicated, preserving order. */
export function allMatches(root: ParentNode, selectors: string[]): Element[] {
  const seen = new Set<Element>();
  const out: Element[] = [];
  for (const sel of selectors) {
    root.querySelectorAll(sel).forEach((el) => {
      if (!seen.has(el)) {
        seen.add(el);
        out.push(el);
      }
    });
  }
  return out;
}

/** True when an element is rendered and occupies space in the layout. */
export function isVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return true;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/** Absolute URL for an href, normalising Facebook's relative links. */
export function absoluteUrl(href: string | null | undefined): string {
  if (!href) return '';
  try {
    return new URL(href, location.origin).href;
  } catch {
    return href;
  }
}

/** Strip Facebook tracking params, keeping a clean canonical-ish URL. */
export function cleanFbUrl(href: string | null | undefined): string {
  const abs = absoluteUrl(href);
  if (!abs) return '';
  try {
    const url = new URL(abs);
    const junk = [
      '__cft__',
      '__tn__',
      '__xts__',
      'comment_tracking',
      'notif_t',
      'notif_id',
      'ref',
      'refsrc',
      'hc_ref',
      '_rdr',
    ];
    for (const key of [...url.searchParams.keys()]) {
      if (junk.includes(key) || key.startsWith('__')) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return abs;
  }
}

/**
 * Parse a human "count" string that Facebook uses on reaction/comment/share
 * badges into a number. Handles "1.2K", "3.4M", "1,234" and localized dots.
 */
export function parseCount(raw: string | null | undefined): number {
  if (!raw) return 0;
  const text = raw.replace(/\s+/g, ' ').trim();
  // Match the first numeric token possibly followed by a K/M/B multiplier.
  const m = text.match(/([\d.,]+)\s*([kKmMbB])?/);
  if (!m) return 0;
  let numStr = m[1];
  const suffix = m[2]?.toLowerCase();
  // Normalise thousands/decimal separators heuristically.
  if (numStr.includes(',') && numStr.includes('.')) {
    numStr = numStr.replace(/,/g, '');
  } else if (numStr.includes(',')) {
    // "1,234" -> thousands ; "1,2K" -> decimal (comma locale)
    numStr = suffix ? numStr.replace(',', '.') : numStr.replace(/,/g, '');
  }
  let value = parseFloat(numStr);
  if (Number.isNaN(value)) return 0;
  if (suffix === 'k') value *= 1_000;
  else if (suffix === 'm') value *= 1_000_000;
  else if (suffix === 'b') value *= 1_000_000_000;
  return Math.round(value);
}

/** Extract the numeric-ish Facebook post/story id from a URL when present. */
export function extractPostIdFromUrl(url: string): string {
  if (!url) return '';
  const patterns = [
    /\/posts\/([A-Za-z0-9_-]+)/,
    /\/permalink\/(\d+)/,
    /[?&]story_fbid=([A-Za-z0-9_:%.-]+)/,
    /[?&]multi_permalinks=(\d+)/,
    /\/groups\/[^/]+\/posts\/([A-Za-z0-9_-]+)/,
    /\/videos\/(\d+)/,
    /fbid=(\d+)/,
  ];
  for (const re of patterns) {
    const m = url.match(re);
    if (m) return decodeURIComponent(m[1]);
  }
  return '';
}

/** Cheap stable hash of a string (djb2) — used as a fallback id. */
export function hashString(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 33) ^ input.charCodeAt(i);
  }
  // Convert to unsigned base36 for compactness.
  return (hash >>> 0).toString(36);
}

/** Promise that resolves after `ms` milliseconds. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
