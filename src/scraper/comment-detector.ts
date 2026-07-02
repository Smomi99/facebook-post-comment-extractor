import { isVisible, textOf } from '@/utils/dom';
import { logger } from '@/utils/logger';

/**
 * Heuristic comment detection within a single post element.
 *
 * Comments on Facebook are also rendered as `role="article"` elements, nested
 * inside the post article. Replies are further nested articles. We use several
 * independent strategies and fall back gracefully:
 *
 *   1. Nested `role="article"` elements (most reliable).
 *   2. Elements labelled by the accessibility API as a comment
 *      (`aria-label` starting with "Comment by").
 *   3. Structural fallback: list items under the comment list region.
 */

export interface DetectedComment {
  el: HTMLElement;
  /** Nesting depth relative to the post (0 = top-level comment). */
  depth: number;
  strategy: string;
}

export class CommentDetector {
  /**
   * Detect comments (and, when `includeReplies`, replies) within a post.
   * Depth is computed from article nesting so replies can be flagged.
   */
  detect(postEl: HTMLElement, includeReplies: boolean): DetectedComment[] {
    const strategies: Array<[string, () => HTMLElement[]]> = [
      ['nested-article', () => this.byNestedArticles(postEl)],
      ['aria-comment', () => this.byAriaLabel(postEl)],
      ['listitem', () => this.byListItems(postEl)],
    ];

    for (const [name, run] of strategies) {
      const found = run().filter((el) => this.looksLikeComment(el, postEl));
      if (found.length) {
        const out = found.map((el) => ({
          el,
          depth: articleDepthWithin(el, postEl),
          strategy: name,
        }));
        const filtered = includeReplies ? out : out.filter((c) => c.depth <= 1);
        logger.debug(
          'comment-detector',
          `strategy="${name}" found ${out.length} (kept ${filtered.length})`,
        );
        return dedupe(filtered);
      }
    }
    logger.debug('comment-detector', 'no comments detected');
    return [];
  }

  /** Strategy 1: articles nested inside the post article. */
  private byNestedArticles(postEl: HTMLElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    postEl.querySelectorAll('[role="article"]').forEach((a) => {
      if (a instanceof HTMLElement && a !== postEl) out.push(a);
    });
    return out;
  }

  /** Strategy 2: elements whose accessible label marks them as comments. */
  private byAriaLabel(postEl: HTMLElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    postEl.querySelectorAll('[aria-label]').forEach((el) => {
      const label = el.getAttribute('aria-label') ?? '';
      if (/^comment by|^reply by/i.test(label) && el instanceof HTMLElement) {
        out.push(el);
      }
    });
    return out;
  }

  /** Strategy 3: list items within a comment list region. */
  private byListItems(postEl: HTMLElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    postEl
      .querySelectorAll('[role="list"] [role="listitem"], ul li[role="article"]')
      .forEach((el) => {
        if (el instanceof HTMLElement) out.push(el);
      });
    return out;
  }

  private looksLikeComment(el: HTMLElement, postEl: HTMLElement): boolean {
    if (el === postEl) return false;
    if (!isVisible(el)) return false;
    // Must contain some text and a profile/author link.
    if (textOf(el).length < 1) return false;
    const hasAuthor = !!el.querySelector(
      'a[href*="/user/"], a[href*="profile.php"], a[role="link"] strong, a[href^="/"][role="link"]',
    );
    return hasAuthor;
  }
}

/** Depth of an article relative to the post (number of article ancestors). */
function articleDepthWithin(el: HTMLElement, postEl: HTMLElement): number {
  let depth = 0;
  let parent = el.parentElement;
  while (parent && parent !== postEl && postEl.contains(parent)) {
    if (parent.getAttribute('role') === 'article') depth++;
    parent = parent.parentElement;
  }
  return depth;
}

function dedupe(items: DetectedComment[]): DetectedComment[] {
  const out: DetectedComment[] = [];
  for (const item of items) {
    const contained = out.some(
      (kept) => kept.el === item.el || kept.el.contains(item.el),
    );
    if (!contained) out.push(item);
  }
  return out;
}
