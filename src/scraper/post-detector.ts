import { allMatches, isVisible, textOf } from '@/utils/dom';
import { logger } from '@/utils/logger';

/**
 * Heuristic post detection.
 *
 * Facebook's CSS class names are randomised and change frequently, so this
 * detector relies exclusively on *semantic* and *structural* signals:
 *
 *   - ARIA roles (`role="article"`, `role="feed"`)
 *   - Permalink anchors (`/posts/`, `/permalink/`, `story_fbid`)
 *   - Presence of a timestamp link, author/profile link and a reaction bar
 *   - Text density
 *
 * Multiple independent strategies are attempted in order; the first that yields
 * candidates wins, and every candidate is scored so weak matches are dropped.
 */

export interface DetectedPost {
  el: HTMLElement;
  strategy: string;
}

const PERMALINK_SELECTORS = [
  'a[href*="/posts/"]',
  'a[href*="/permalink/"]',
  'a[href*="story_fbid="]',
  'a[href*="/groups/"][href*="/posts/"]',
  'a[href*="multi_permalinks="]',
];

const REACTION_SELECTORS = [
  '[aria-label*="Like"]',
  '[aria-label*="reaction"]',
  '[aria-label*="Comment"]',
  '[data-ad-rendering-role="reactions"]',
  'div[role="button"][aria-label*="Like"]',
];

export class PostDetector {
  /**
   * Return the current set of top-level post elements in the feed. A top-level
   * post is a `role="article"` element that is NOT nested inside another
   * article (that would make it a comment).
   */
  detect(root: ParentNode = document): DetectedPost[] {
    const strategies: Array<[string, () => HTMLElement[]]> = [
      ['feed-article', () => this.byFeedArticles(root)],
      ['article', () => this.byArticles(root)],
      ['permalink', () => this.byPermalink(root)],
    ];

    for (const [name, run] of strategies) {
      const candidates = run().filter((el) => this.looksLikePost(el));
      if (candidates.length) {
        logger.debug('post-detector', `strategy="${name}" matched ${candidates.length} post(s)`);
        return dedupe(candidates).map((el) => ({ el, strategy: name }));
      }
    }
    logger.debug('post-detector', 'no posts detected by any strategy');
    return [];
  }

  /** Strategy 1: articles that are direct descendants of a feed container. */
  private byFeedArticles(root: ParentNode): HTMLElement[] {
    const feeds = root.querySelectorAll('[role="feed"]');
    const out: HTMLElement[] = [];
    feeds.forEach((feed) => {
      feed.querySelectorAll('[role="article"]').forEach((a) => {
        if (a instanceof HTMLElement && !isNestedArticle(a)) out.push(a);
      });
    });
    return out;
  }

  /** Strategy 2: any top-level article on the page. */
  private byArticles(root: ParentNode): HTMLElement[] {
    const out: HTMLElement[] = [];
    root.querySelectorAll('[role="article"]').forEach((a) => {
      if (a instanceof HTMLElement && !isNestedArticle(a)) out.push(a);
    });
    return out;
  }

  /** Strategy 3: climb up from a permalink anchor to a plausible container. */
  private byPermalink(root: ParentNode): HTMLElement[] {
    const anchors = allMatches(root, PERMALINK_SELECTORS);
    const out: HTMLElement[] = [];
    for (const anchor of anchors) {
      const container = climbToContainer(anchor as HTMLElement);
      if (container) out.push(container);
    }
    return out;
  }

  /** Score-based validation shared by all strategies. */
  private looksLikePost(el: HTMLElement): boolean {
    if (!isVisible(el)) return false;
    let score = 0;

    // A permalink / timestamp anchor is the strongest signal.
    if (el.querySelector(PERMALINK_SELECTORS.join(','))) score += 3;
    // A reaction / comment control bar.
    if (el.querySelector(REACTION_SELECTORS.join(','))) score += 1;
    // At least one profile link (author).
    if (el.querySelector('a[href*="/user/"], a[href*="profile.php"], h3 a, h2 a strong')) {
      score += 1;
    }
    // Reasonable text density (avoids matching tiny UI shells).
    if (textOf(el).length > 20) score += 1;

    return score >= 3;
  }
}

/** True when the article has another article ancestor (i.e. it's a comment). */
function isNestedArticle(el: HTMLElement): boolean {
  let parent = el.parentElement;
  while (parent) {
    if (parent.getAttribute('role') === 'article') return true;
    parent = parent.parentElement;
  }
  return false;
}

/** Climb up from an anchor to the nearest article-like container. */
function climbToContainer(anchor: HTMLElement): HTMLElement | null {
  const article = anchor.closest('[role="article"]');
  if (article instanceof HTMLElement && !isNestedArticle(article)) return article;
  // Fallback: walk up a bounded number of levels looking for a sizeable block.
  let node: HTMLElement | null = anchor;
  for (let i = 0; i < 12 && node; i++) {
    if (
      node.getAttribute('role') === 'article' ||
      (node.parentElement?.getAttribute('role') === 'feed')
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/** Remove elements that are ancestors/descendants of one another. */
function dedupe(elements: HTMLElement[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of elements) {
    const contained = out.some(
      (kept) => kept === el || kept.contains(el) || el.contains(kept),
    );
    if (!contained) out.push(el);
  }
  return out;
}
