import { logger } from '@/utils/logger';

/**
 * MutationObserver wrapper that watches the feed for newly inserted nodes
 * (new posts, comments and expanded replies) and notifies a listener in
 * debounced batches — avoiding repeated full-DOM scans.
 *
 * The controller uses the "dirty" signal to know when it is worth re-running
 * the detectors, rather than polling the entire document on every scroll tick.
 */
export class MutationMonitor {
  private observer: MutationObserver | null = null;
  private dirty = false;
  private debounceTimer: number | null = null;
  private readonly listeners = new Set<() => void>();

  /** Begin observing. Falls back to observing <body> if no feed is found. */
  start(): void {
    if (this.observer) return;
    const target = this.resolveTarget();
    this.observer = new MutationObserver((mutations) => this.onMutations(mutations));
    this.observer.observe(target, {
      childList: true,
      subtree: true,
    });
    logger.debug('mutation-monitor', `observing ${describe(target)}`);
  }

  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.listeners.clear();
  }

  /** Register a callback fired (debounced) when relevant DOM nodes are added. */
  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  /** Whether new content has arrived since the last consume(). */
  isDirty(): boolean {
    return this.dirty;
  }

  /** Reset the dirty flag after the controller has processed new content. */
  consume(): void {
    this.dirty = false;
  }

  private onMutations(mutations: MutationRecord[]): void {
    let relevant = false;
    for (const m of mutations) {
      if (m.addedNodes.length === 0) continue;
      for (const node of m.addedNodes) {
        if (node instanceof HTMLElement && this.looksRelevant(node)) {
          relevant = true;
          break;
        }
      }
      if (relevant) break;
    }
    if (!relevant) return;
    this.dirty = true;
    this.notifyDebounced();
  }

  private looksRelevant(node: HTMLElement): boolean {
    if (node.getAttribute?.('role') === 'article') return true;
    return !!node.querySelector?.('[role="article"], [role="feed"]');
  }

  private notifyDebounced(): void {
    if (this.debounceTimer !== null) return;
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      for (const l of this.listeners) {
        try {
          l();
        } catch (err) {
          logger.warn('mutation-monitor', 'listener error', err);
        }
      }
    }, 250);
  }

  private resolveTarget(): Node {
    return (
      document.querySelector('[role="feed"]') ??
      document.querySelector('[role="main"]') ??
      document.body
    );
  }
}

function describe(node: Node): string {
  if (node instanceof HTMLElement) {
    return `<${node.tagName.toLowerCase()} role="${node.getAttribute('role') ?? ''}">`;
  }
  return node.nodeName;
}
