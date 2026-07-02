import type { MediaType, PostRecord } from '@/types';
import {
  absoluteUrl,
  cleanFbUrl,
  extractPostIdFromUrl,
  firstMatch,
  hashString,
  parseCount,
  textOf,
} from '@/utils/dom';
import { parseTimestamp } from './timestamp-parser';
import { logger } from '@/utils/logger';

/**
 * Extracts a structured `PostRecord` from a detected post element.
 *
 * Every field extraction is defensive and falls back to sane defaults, so a
 * partial DOM never aborts the run — it simply yields a partially-filled record.
 */
export class PostParser {
  parse(el: HTMLElement, strategy: string): PostRecord {
    const { permalink, timestampText } = this.findPermalinkAndTimestamp(el);
    const postUrl = cleanFbUrl(permalink);
    const { date, iso } = parseTimestamp(timestampText);

    const author = this.findAuthor(el);
    const media = this.findMedia(el);

    const postId =
      extractPostIdFromUrl(postUrl) ||
      this.stableIdFallback(el, author.name, timestampText);

    const record: PostRecord = {
      postId,
      postUrl,
      postText: this.findText(el),
      authorName: author.name,
      authorProfileUrl: author.url,
      timestamp: timestampText,
      isoTimestamp: iso,
      reactionCount: this.findReactionCount(el),
      commentCount: this.findCommentCount(el),
      shareCount: this.findShareCount(el),
      mediaType: media.type,
      imageUrls: media.images,
      videoUrl: media.video,
      externalLink: media.link,
      strategy,
      extractedAt: Date.now(),
    };

    logger.debug(
      'post-parser',
      `post id=${record.postId} author="${record.authorName}" ts="${record.timestamp}" iso=${
        record.isoTimestamp || '(none)'
      }${date ? '' : ' [unparsed-date]'}`,
    );
    return record;
  }

  /**
   * Locate the post's permalink anchor and the timestamp string. Facebook
   * usually puts the timestamp inside the permalink anchor; the full absolute
   * date is frequently available on the anchor's `aria-label` or on a nested
   * element's `title`, which we prefer over the abbreviated visible text.
   */
  private findPermalinkAndTimestamp(el: HTMLElement): {
    permalink: string;
    timestampText: string;
  } {
    const anchors = el.querySelectorAll<HTMLAnchorElement>(
      'a[href*="/posts/"], a[href*="/permalink/"], a[href*="story_fbid="], a[href*="multi_permalinks="]',
    );
    for (const a of anchors) {
      // Prefer the anchor that actually wraps the timestamp text.
      const label = a.getAttribute('aria-label') ?? '';
      const title =
        a.querySelector('[title]')?.getAttribute('title') ??
        a.getAttribute('title') ??
        '';
      const visible = textOf(a);
      const ts = pickBestTimestampText(label, title, visible);
      if (ts) return { permalink: a.href, timestampText: ts };
    }
    // No permalink anchor: fall back to any element that reads like a time.
    const fallback = this.findLooseTimestamp(el);
    const anyPermalink = anchors[0]?.href ?? '';
    return { permalink: anyPermalink, timestampText: fallback };
  }

  private findLooseTimestamp(el: HTMLElement): string {
    // <abbr> and elements with a datetime-ish title often carry the timestamp.
    const abbr = el.querySelector('abbr[title], [data-utime], time[datetime]');
    if (abbr) {
      const t =
        abbr.getAttribute('title') ||
        abbr.getAttribute('datetime') ||
        textOf(abbr);
      if (t) return t;
    }
    return '';
  }

  private findAuthor(el: HTMLElement): { name: string; url: string } {
    // The author link is typically the first strong profile link in the header.
    const candidates = el.querySelectorAll<HTMLAnchorElement>(
      'h2 a[href], h3 a[href], h4 a[href], strong a[href], a[href][role="link"]',
    );
    for (const a of candidates) {
      const href = a.href;
      if (!href) continue;
      // Skip permalink / photo / group links — we want a profile.
      if (/\/(posts|permalink|photo|photos|videos|groups\/[^/]+\/?$)/.test(href)) {
        continue;
      }
      const name = textOf(a);
      if (name && name.length <= 80 && !/^\d/.test(name)) {
        return { name, url: cleanFbUrl(href) };
      }
    }
    // Fallback to an h2/h3 header text with no link.
    const header = firstMatch(el, ['h2', 'h3', 'h4']);
    return { name: textOf(header), url: '' };
  }

  /**
   * Extract the post body text. We look for the message container and strip out
   * nested comment text so the body isn't polluted by comments.
   */
  private findText(el: HTMLElement): string {
    // Prefer a data-ad-comet / message container when present.
    const messageContainer = firstMatch(el, [
      '[data-ad-comet-preview="message"]',
      '[data-ad-preview="message"]',
      'div[dir="auto"][style*="text-align"]',
    ]);
    if (messageContainer) {
      const text = textOf(messageContainer);
      if (text) return text;
    }

    // Fallback: gather top-level dir="auto" text blocks not inside a comment.
    const blocks = el.querySelectorAll<HTMLElement>('div[dir="auto"]');
    const parts: string[] = [];
    blocks.forEach((b) => {
      if (b.closest('[role="article"]') !== el) return; // inside a nested comment
      const t = textOf(b);
      if (t && !parts.includes(t)) parts.push(t);
    });
    // Heuristic: the longest early block is the body.
    parts.sort((a, b) => b.length - a.length);
    return parts[0] ?? '';
  }

  private findReactionCount(el: HTMLElement): number {
    const node = firstMatch(el, [
      '[aria-label*="reaction"]',
      '[aria-label*="Like"]',
      'span[aria-hidden="true"] + span',
    ]);
    if (node) {
      const label = node.getAttribute('aria-label') ?? textOf(node);
      const n = parseCount(label);
      if (n) return n;
    }
    return 0;
  }

  private findCommentCount(el: HTMLElement): number {
    const node = this.findLabelled(el, /comment/i);
    return node ? parseCount(node) : 0;
  }

  private findShareCount(el: HTMLElement): number {
    const node = this.findLabelled(el, /share/i);
    return node ? parseCount(node) : 0;
  }

  /** Find text of a control whose aria-label / text mentions a keyword. */
  private findLabelled(el: HTMLElement, re: RegExp): string | null {
    const nodes = el.querySelectorAll('[aria-label], [role="button"], span');
    for (const n of nodes) {
      const label = n.getAttribute('aria-label') ?? textOf(n);
      if (re.test(label) && /\d/.test(label)) return label;
    }
    return null;
  }

  private findMedia(el: HTMLElement): {
    type: MediaType;
    images: string[];
    video: string;
    link: string;
  } {
    const images = new Set<string>();
    el.querySelectorAll<HTMLImageElement>('img[src]').forEach((img) => {
      const src = img.src;
      // Skip tiny avatars / emoji / spacers.
      if (!src) return;
      if (/emoji|static|spacer|blank|profile|s\d+x\d+/.test(src)) return;
      if ((img.naturalWidth || img.width) < 100) return;
      images.add(absoluteUrl(src));
    });

    let video = '';
    const videoEl = el.querySelector('video[src], video source[src]');
    if (videoEl) {
      video = absoluteUrl(
        videoEl.getAttribute('src') || videoEl.getAttribute('data-src') || '',
      );
    }
    if (!video) {
      const videoLink = el.querySelector<HTMLAnchorElement>('a[href*="/videos/"]');
      if (videoLink) video = cleanFbUrl(videoLink.href);
    }

    let link = '';
    const external = el.querySelector<HTMLAnchorElement>(
      'a[href*="l.facebook.com/l.php"], a[target="_blank"][href^="http"]',
    );
    if (external) link = extractExternalUrl(external.href);

    const type = classifyMedia(images.size, video, link);
    return { type, images: [...images], video, link };
  }

  private stableIdFallback(el: HTMLElement, author: string, ts: string): string {
    const domId = el.id || el.getAttribute('aria-labelledby') || '';
    return 'p_' + hashString(`${domId}|${author}|${ts}|${textOf(el).slice(0, 64)}`);
  }
}

/** Pick the most information-rich timestamp string among candidates. */
function pickBestTimestampText(...candidates: string[]): string {
  const cleaned = candidates
    .map((c) => c.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    // A full absolute date (contains a 4-digit year or "at") is best.
    .sort((a, b) => scoreTs(b) - scoreTs(a));
  return cleaned[0] ?? '';
}

function scoreTs(s: string): number {
  let score = s.length; // longer usually = more specific
  if (/\b\d{4}\b/.test(s)) score += 100; // has a year
  if (/\bat\b/i.test(s)) score += 50; // has a time
  if (/,/.test(s)) score += 10;
  return score;
}

/** Unwrap Facebook's l.php redirector to the real destination URL. */
function extractExternalUrl(href: string): string {
  try {
    const url = new URL(href);
    if (url.hostname.includes('facebook.com') && url.pathname.includes('l.php')) {
      const u = url.searchParams.get('u');
      if (u) return decodeURIComponent(u);
    }
    return href;
  } catch {
    return href;
  }
}

function classifyMedia(imageCount: number, video: string, link: string): MediaType {
  const flags = [imageCount > 0, !!video, !!link].filter(Boolean).length;
  if (flags > 1) return 'mixed';
  if (video) return 'video';
  if (imageCount > 0) return 'image';
  if (link) return 'link';
  return 'none';
}
