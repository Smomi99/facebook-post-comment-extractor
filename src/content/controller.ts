import type {
  CommentRecord,
  DateComparison,
  ExtractionConfig,
  ExtractionStatus,
  GroupInfo,
  PostRecord,
  ProgressState,
} from '@/types';
import { DateFilter } from '@/scraper/date-filter';
import { PostDetector } from '@/scraper/post-detector';
import { CommentDetector } from '@/scraper/comment-detector';
import { PostParser } from '@/scraper/post-parser';
import { CommentParser } from '@/scraper/comment-parser';
import { MutationMonitor } from '@/scraper/mutation-monitor';
import { detectGroupInfo } from '@/scraper/group-info';
import { delay, textOf } from '@/utils/dom';
import { logger } from '@/utils/logger';

/** Emitted whenever posts/comments/progress change. */
export interface ControllerEvents {
  onProgress: (progress: ProgressState) => void;
  onData: (posts: PostRecord[], comments: CommentRecord[]) => void;
}

/**
 * The extraction engine. Owns the run state machine, scroll loop, dedup caches
 * and all detection/parsing orchestration. It is deliberately UI-agnostic:
 * it reports progress and data through injected callbacks.
 */
export class ExtractionController {
  private readonly postDetector = new PostDetector();
  private readonly commentDetector = new CommentDetector();
  private readonly postParser = new PostParser();
  private readonly commentParser = new CommentParser();
  private readonly monitor = new MutationMonitor();

  private config!: ExtractionConfig;
  private filter!: DateFilter;

  private status: ExtractionStatus = 'idle';
  private posts: PostRecord[] = [];
  private comments: CommentRecord[] = [];

  // Dedup caches.
  private readonly processedNodes = new WeakSet<HTMLElement>();
  private readonly postIds = new Set<string>();
  private readonly commentIds = new Set<string>();

  // Early-stop + scroll bookkeeping.
  private consecutiveTooOld = 0;
  private scrollCycles = 0;
  private lastHeight = 0;
  private idleCycles = 0;
  private postsProcessed = 0;
  private startedAt = 0;

  // Control flags.
  private pauseRequested = false;
  private stopRequested = false;

  constructor(private readonly events: ControllerEvents) {}

  getGroupInfo(): GroupInfo {
    return detectGroupInfo();
  }

  getStatus(): ExtractionStatus {
    return this.status;
  }

  getData(): { posts: PostRecord[]; comments: CommentRecord[] } {
    return { posts: this.posts, comments: this.comments };
  }

  pause(): void {
    if (this.status === 'running') {
      this.pauseRequested = true;
      logger.info('controller', 'pause requested');
    }
  }

  resume(): void {
    if (this.status === 'paused') {
      this.pauseRequested = false;
      this.status = 'running';
      this.emitProgress('Resumed');
      logger.info('controller', 'resumed');
    }
  }

  stop(): void {
    if (this.status === 'running' || this.status === 'paused') {
      this.stopRequested = true;
      this.pauseRequested = false;
      this.status = 'stopping';
      this.emitProgress('Stopping…');
      logger.info('controller', 'stop requested');
    }
  }

  clear(): void {
    this.posts = [];
    this.comments = [];
    this.postIds.clear();
    this.commentIds.clear();
    this.status = 'idle';
    this.postsProcessed = 0;
    this.consecutiveTooOld = 0;
    this.scrollCycles = 0;
    this.events.onData(this.posts, this.comments);
    this.emitProgress('Cleared');
  }

  /** Begin (or restart) an extraction run with the given configuration. */
  async start(config: ExtractionConfig): Promise<void> {
    if (this.status === 'running' || this.status === 'starting') {
      logger.warn('controller', 'start ignored — already running');
      return;
    }

    this.config = config;
    logger.setDebug(config.debug);
    this.filter = new DateFilter(config.startDate, config.endDate);

    // Reset run state (keep any previously collected data unless cleared).
    this.status = 'starting';
    this.pauseRequested = false;
    this.stopRequested = false;
    this.consecutiveTooOld = 0;
    this.scrollCycles = 0;
    this.idleCycles = 0;
    this.postsProcessed = 0;
    this.startedAt = Date.now();
    this.lastHeight = document.documentElement.scrollHeight;

    const group = detectGroupInfo();
    if (!group.isGroup) {
      this.fail('This page is not a Facebook Group. Open a group and try again.');
      return;
    }

    logger.info('controller', `starting extraction for "${group.groupName}"`, config);
    this.status = 'running';
    this.emitProgress('Extraction started');

    this.monitor.start();

    try {
      await this.runLoop();
    } catch (err) {
      logger.error('controller', 'run loop crashed', err);
      this.fail(err instanceof Error ? err.message : String(err));
      return;
    } finally {
      this.monitor.stop();
    }

    if ((this.status as ExtractionStatus) !== 'error') {
      this.status = 'done';
      this.emitProgress(this.buildDoneMessage());
      logger.info('controller', `done: ${this.posts.length} posts, ${this.comments.length} comments`);
    }
  }

  /* ----------------------------- Main loop ------------------------------ */

  private async runLoop(): Promise<void> {
    // Wait for the feed to be present before starting.
    await this.waitForFeed();

    while (!this.stopRequested) {
      await this.honourPause();
      if (this.stopRequested) break;

      // Process any posts currently in the DOM that we haven't seen yet.
      const detected = this.postDetector.detect(document);
      for (const { el, strategy } of detected) {
        if (this.stopRequested) break;
        await this.honourPause();
        if (this.processedNodes.has(el)) continue;
        this.processedNodes.add(el);
        await this.processPost(el, strategy);

        if (this.reachedPostCap()) {
          logger.info('controller', 'max posts reached');
          this.stopRequested = true;
          break;
        }
        if (this.shouldEarlyStop()) {
          logger.info('controller', `early stop: ${this.consecutiveTooOld} consecutive too-old posts`);
          this.stopRequested = true;
          break;
        }
      }
      this.monitor.consume();

      if (this.stopRequested) break;

      // Decide whether to keep scrolling.
      if (!this.config.autoScroll) {
        logger.info('controller', 'auto-scroll disabled — single pass complete');
        break;
      }
      if (this.scrollCycles >= this.config.maxScrollCycles) {
        logger.info('controller', 'max scroll cycles reached');
        break;
      }

      const grew = await this.scrollStep();
      if (!grew) {
        this.idleCycles++;
        if (this.idleCycles >= 4) {
          logger.info('controller', 'reached end of feed (no new content)');
          break;
        }
      } else {
        this.idleCycles = 0;
      }
      this.emitProgress('Scanning feed…');
    }
  }

  /* --------------------------- Post handling ---------------------------- */

  private async processPost(el: HTMLElement, strategy: string): Promise<void> {
    this.postsProcessed++;
    await this.expandSeeMore(el);

    const post = this.postParser.parse(el, strategy);
    const comparison = this.filter.compare(post.isoTimestamp);

    this.logComparison(post, comparison);

    // Update early-stop counter based on chronological assumption (Fast Mode).
    if (comparison === 'too-old') {
      this.consecutiveTooOld++;
    } else if (comparison === 'accepted' || comparison === 'too-new') {
      this.consecutiveTooOld = 0;
    }

    const shouldCollect = this.shouldCollect(comparison);
    if (!shouldCollect) {
      this.emitProgress(`Skipped (${describeComparison(comparison)})`);
      return;
    }

    // Deduplicate by post id.
    if (this.postIds.has(post.postId)) {
      logger.debug('controller', `duplicate post skipped id=${post.postId}`);
      return;
    }
    this.postIds.add(post.postId);
    this.posts.push(post);

    this.emitProgress(`Collected post by ${post.authorName || 'unknown'}`, post);

    if (this.config.includeComments) {
      await this.processComments(el, post.postId);
    }

    this.events.onData(this.posts, this.comments);
  }

  private shouldCollect(comparison: DateComparison): boolean {
    if (comparison === 'accepted') return true;
    // Unknown date: only collect when the range is unbounded (can't verify).
    if (comparison === 'unknown') return this.filter.isUnbounded;
    return false;
  }

  /* -------------------------- Comment handling -------------------------- */

  private async processComments(postEl: HTMLElement, postId: string): Promise<void> {
    // Best-effort expansion of comment threads (bounded).
    await this.expandComments(postEl);

    const detected = this.commentDetector.detect(postEl, this.config.includeReplies);
    let collected = 0;
    // Track the most recent top-level comment id so replies can reference it.
    let lastTopLevelId = '';

    for (const { el, depth, strategy } of detected) {
      if (this.stopRequested) break;
      if (this.reachedCommentCap(collected)) break;

      const parentCommentId = depth >= 1 ? lastTopLevelId : '';
      const comment = this.commentParser.parse(el, postId, depth, strategy, parentCommentId);

      if (this.commentIds.has(comment.commentId)) continue;
      this.commentIds.add(comment.commentId);

      if (depth === 0) lastTopLevelId = comment.commentId;

      this.comments.push(comment);
      collected++;

      logger.debug(
        'controller',
        `${comment.isReply ? 'reply' : 'comment'} extracted for post=${postId} (${collected})`,
      );
    }

    if (collected) {
      this.emitProgress(`Extracted ${collected} comment(s)`);
    }
  }

  private reachedCommentCap(collected: number): boolean {
    return this.config.maxCommentsPerPost > 0 && collected >= this.config.maxCommentsPerPost;
  }

  /* ----------------------------- Expansion ------------------------------ */

  /** Click "See more" within the post body to reveal the full text. */
  private async expandSeeMore(el: HTMLElement): Promise<void> {
    const clicked = clickByText(el, /^see more$/i, 2);
    if (clicked) {
      await delay(150);
      logger.debug('controller', 'expanded "See more"');
    }
  }

  /** Bounded expansion of comment / reply threads. */
  private async expandComments(el: HTMLElement): Promise<void> {
    // Reveal more comments a few times.
    for (let i = 0; i < 3; i++) {
      const clicked = clickByText(
        el,
        /(view|see)\b.*\bcomment|more comment|previous comment/i,
        1,
      );
      if (!clicked) break;
      await delay(400);
    }
    if (this.config.includeReplies) {
      clickByText(el, /\breplies?\b|view replies|more replies/i, 4);
      await delay(300);
    }
  }

  /* ------------------------------ Scrolling ----------------------------- */

  private async scrollStep(): Promise<boolean> {
    this.scrollCycles++;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
    // Give Facebook time to lazy-load and to fire mutations.
    await delay(900);

    const newHeight = document.documentElement.scrollHeight;
    const grew = newHeight > this.lastHeight || this.monitor.isDirty();
    this.lastHeight = newHeight;
    return grew;
  }

  private async waitForFeed(): Promise<void> {
    for (let i = 0; i < 20; i++) {
      if (document.querySelector('[role="feed"], [role="article"]')) return;
      this.emitProgress('Waiting for posts to load…');
      await delay(500);
    }
    logger.warn('controller', 'feed not found after wait — proceeding anyway');
  }

  /* ------------------------------- Guards ------------------------------- */

  private reachedPostCap(): boolean {
    return this.config.maxPosts > 0 && this.posts.length >= this.config.maxPosts;
  }

  private shouldEarlyStop(): boolean {
    return (
      this.config.dateStrategy === 'fast' &&
      !this.filter.isUnbounded &&
      this.consecutiveTooOld >= this.config.earlyStopThreshold
    );
  }

  private async honourPause(): Promise<void> {
    if (!this.pauseRequested) return;
    this.status = 'paused';
    this.emitProgress('Paused');
    while (this.pauseRequested && !this.stopRequested) {
      await delay(300);
    }
    if (!this.stopRequested) this.status = 'running';
  }

  /* ---------------------------- Reporting ------------------------------- */

  private emitProgress(message: string, currentPost?: PostRecord): void {
    const progress: ProgressState = {
      status: this.status,
      statusMessage: message,
      postsProcessed: this.postsProcessed,
      postsCollected: this.posts.length,
      commentsCollected: this.comments.length,
      currentPost: currentPost
        ? `${currentPost.authorName}: ${currentPost.postText.slice(0, 60)}`
        : '',
      progressPercent: this.computePercent(),
      etaMs: this.computeEta(),
      startedAt: this.startedAt,
      updatedAt: Date.now(),
      scrollCycles: this.scrollCycles,
    };
    this.events.onProgress(progress);
  }

  private computePercent(): number {
    if (this.config?.maxPosts > 0) {
      return Math.min(100, Math.round((this.posts.length / this.config.maxPosts) * 100));
    }
    if (this.config?.maxScrollCycles > 0) {
      return Math.min(99, Math.round((this.scrollCycles / this.config.maxScrollCycles) * 100));
    }
    return -1;
  }

  private computeEta(): number {
    if (!this.startedAt || this.posts.length === 0) return -1;
    if (!this.config?.maxPosts || this.config.maxPosts <= 0) return -1;
    const elapsed = Date.now() - this.startedAt;
    const perPost = elapsed / this.posts.length;
    const remaining = Math.max(0, this.config.maxPosts - this.posts.length);
    return Math.round(perPost * remaining);
  }

  private logComparison(post: PostRecord, comparison: DateComparison): void {
    if (!logger.isDebug()) return;
    logger.debug(
      'date-check',
      `"${(post.postText || post.authorName).slice(0, 40)}" ts="${post.timestamp}" iso=${
        post.isoTimestamp || '(none)'
      } => ${comparison.toUpperCase()}`,
    );
  }

  private buildDoneMessage(): string {
    return `Finished — ${this.posts.length} posts, ${this.comments.length} comments`;
  }

  private fail(message: string): void {
    this.status = 'error';
    const progress: ProgressState = {
      status: 'error',
      statusMessage: message,
      postsProcessed: this.postsProcessed,
      postsCollected: this.posts.length,
      commentsCollected: this.comments.length,
      currentPost: '',
      progressPercent: -1,
      etaMs: -1,
      startedAt: this.startedAt,
      updatedAt: Date.now(),
      scrollCycles: this.scrollCycles,
      error: message,
    };
    this.events.onProgress(progress);
    logger.error('controller', message);
  }
}

/* --------------------------- Local helpers ------------------------------ */

function describeComparison(c: DateComparison): string {
  switch (c) {
    case 'too-new':
      return 'Too New';
    case 'too-old':
      return 'Too Old';
    case 'unknown':
      return 'Unknown Date';
    default:
      return 'Accepted';
  }
}

/**
 * Click up to `limit` clickable elements within `root` whose visible text
 * matches `re`. Returns true if at least one was clicked. Only interacts with
 * genuinely clickable controls (buttons / role="button" / links).
 */
function clickByText(root: HTMLElement, re: RegExp, limit: number): boolean {
  const clickable = root.querySelectorAll<HTMLElement>(
    'div[role="button"], span[role="button"], a[role="link"], [role="button"]',
  );
  let count = 0;
  for (const el of clickable) {
    if (count >= limit) break;
    const label = textOf(el) || el.getAttribute('aria-label') || '';
    if (label.length > 60) continue; // skip long text blocks
    if (re.test(label)) {
      try {
        el.click();
        count++;
      } catch {
        /* ignore un-clickable nodes */
      }
    }
  }
  return count > 0;
}
