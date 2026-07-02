import type { CommentRecord } from '@/types';
import {
  cleanFbUrl,
  extractPostIdFromUrl,
  hashString,
  parseCount,
  textOf,
} from '@/utils/dom';
import { parseTimestamp } from './timestamp-parser';
import { logger } from '@/utils/logger';

/**
 * Extracts a structured `CommentRecord` from a detected comment element.
 */
export class CommentParser {
  parse(
    el: HTMLElement,
    parentPostId: string,
    depth: number,
    strategy: string,
    parentCommentId = '',
  ): CommentRecord {
    const author = this.findAuthor(el);
    const { url, timestampText } = this.findPermalinkAndTimestamp(el);
    const { iso } = parseTimestamp(timestampText);

    const commentId =
      extractCommentId(url) ||
      'c_' + hashString(`${parentPostId}|${author.name}|${timestampText}|${textOf(el).slice(0, 64)}`);

    const record: CommentRecord = {
      parentPostId,
      commentId,
      commentText: this.findText(el, author.name),
      authorName: author.name,
      authorProfileUrl: author.url,
      timestamp: timestampText,
      isoTimestamp: iso,
      reactionCount: this.findReactionCount(el),
      replyCount: this.findReplyCount(el),
      isReply: depth >= 1,
      isAdminComment: this.isAdmin(el),
      isPinned: this.isPinned(el),
      parentCommentId,
      strategy,
      extractedAt: Date.now(),
    };

    logger.debug(
      'comment-parser',
      `comment id=${record.commentId} depth=${depth} reply=${record.isReply} author="${record.authorName}"`,
    );
    return record;
  }

  private findAuthor(el: HTMLElement): { name: string; url: string } {
    const a = el.querySelector<HTMLAnchorElement>(
      'a[href*="/user/"], a[href*="profile.php"], a[role="link"] strong, span > a[href][role="link"]',
    );
    if (a) {
      const name = textOf(a);
      const href = a.getAttribute('href') ? cleanFbUrl(a.getAttribute('href')) : '';
      if (name) return { name, url: href };
    }
    // Fallback: bold text is usually the author name on FB comments.
    const strong = el.querySelector('strong, span[dir="auto"] b');
    return { name: textOf(strong), url: '' };
  }

  private findPermalinkAndTimestamp(el: HTMLElement): {
    url: string;
    timestampText: string;
  } {
    const anchors = el.querySelectorAll<HTMLAnchorElement>(
      'a[href*="comment_id="], a[href*="/posts/"], a[href*="/permalink/"], a[href*="reply_comment_id="]',
    );
    for (const a of anchors) {
      const label = a.getAttribute('aria-label') ?? '';
      const title = a.getAttribute('title') ?? '';
      const visible = textOf(a);
      const ts = [label, title, visible]
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .find((s) => looksLikeTime(s));
      if (ts || a.href.includes('comment_id=')) {
        return { url: a.href, timestampText: ts ?? visible };
      }
    }
    return { url: '', timestampText: '' };
  }

  /** Comment body: prefer the dir="auto" block that isn't the author name. */
  private findText(el: HTMLElement, authorName: string): string {
    const blocks = el.querySelectorAll<HTMLElement>('div[dir="auto"], span[dir="auto"]');
    const parts: string[] = [];
    blocks.forEach((b) => {
      // Only consider blocks that belong to THIS comment, not a nested reply.
      if (b.closest('[role="article"]') !== el) return;
      const t = textOf(b);
      if (!t || t === authorName) return;
      if (!parts.includes(t)) parts.push(t);
    });
    parts.sort((a, b) => b.length - a.length);
    return parts[0] ?? '';
  }

  private findReactionCount(el: HTMLElement): number {
    const node = el.querySelector('[aria-label*="reaction"], [aria-label*="Like"]');
    if (node) {
      const n = parseCount(node.getAttribute('aria-label') ?? textOf(node));
      if (n) return n;
    }
    return 0;
  }

  private findReplyCount(el: HTMLElement): number {
    const nodes = el.querySelectorAll('[role="button"], a[role="link"], span');
    for (const n of nodes) {
      const t = textOf(n);
      const m = t.match(/(\d[\d.,]*)\s*(?:repl|answer)/i);
      if (m) return parseCount(m[1]);
    }
    return 0;
  }

  private isAdmin(el: HTMLElement): boolean {
    // FB shows an "Admin"/"Moderator" badge near the author name.
    const badgeText = textOf(el).toLowerCase();
    if (/\b(admin|moderator|group expert)\b/.test(badgeText.slice(0, 200))) return true;
    return !!el.querySelector('[aria-label*="Admin"], [aria-label*="Moderator"]');
  }

  private isPinned(el: HTMLElement): boolean {
    if (el.querySelector('[aria-label*="Pinned"], [aria-label*="pinned"]')) return true;
    return /\bpinned\b/i.test(textOf(el).slice(0, 120));
  }
}

function extractCommentId(url: string): string {
  if (!url) return '';
  const m =
    url.match(/[?&]comment_id=([A-Za-z0-9_%.:-]+)/) ||
    url.match(/[?&]reply_comment_id=([A-Za-z0-9_%.:-]+)/);
  if (m) return decodeURIComponent(m[1]);
  return extractPostIdFromUrl(url);
}

function looksLikeTime(s: string): boolean {
  if (!s) return false;
  return (
    /\bago\b/i.test(s) ||
    /^(today|yesterday|just now)\b/i.test(s) ||
    /^\d+\s*[smhdw]$/i.test(s) ||
    /\b\d{4}\b/.test(s) ||
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(s)
  );
}
