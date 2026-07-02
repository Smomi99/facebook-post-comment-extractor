import type {
  CommentRecord,
  ContentToPopup,
  PopupToContent,
  PostRecord,
  ProgressState,
} from '@/types';
import { ExtractionController } from './controller';
import { storage } from '@/storage';
import { logger } from '@/utils/logger';
import { detectGroupInfo } from '@/scraper/group-info';

/**
 * Content-script entry point.
 *
 * Runs inside the Facebook tab. It receives commands from the popup, drives the
 * ExtractionController, persists results to chrome.storage.local (so the popup
 * can read/export them even after being reopened) and streams progress + debug
 * lines back to the popup while it is open.
 *
 * IMPORTANT: nothing here reads cookies, tokens or credentials, and no network
 * requests are made. Extraction only runs after an explicit START message.
 */

let lastProgress: ProgressState | null = null;
let latestPosts: PostRecord[] = [];
let latestComments: CommentRecord[] = [];
let persistTimer: number | null = null;

const controller = new ExtractionController({
  onProgress: (progress) => {
    lastProgress = progress;
    sendToPopup({ type: 'PROGRESS', progress });
    schedulePersist();
  },
  onData: (posts, comments) => {
    latestPosts = posts;
    latestComments = comments;
    sendToPopup({ type: 'RESULTS', posts, comments });
    schedulePersist();
  },
});

// Forward debug lines to the popup's live console.
logger.setSink((line) => sendToPopup({ type: 'DEBUG', line }));

/** Send a message to the popup; ignore "no receiver" errors when it's closed. */
function sendToPopup(message: ContentToPopup): void {
  try {
    chrome.runtime.sendMessage(message).catch(() => void 0);
  } catch {
    /* popup not open — state is still persisted to storage */
  }
}

/** Debounced persistence so a fast run doesn't hammer storage on every post. */
function schedulePersist(): void {
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    void persistNow();
  }, 500);
}

async function persistNow(): Promise<void> {
  const config = await storage.getConfig();
  await storage.saveDataset({
    posts: latestPosts,
    comments: latestComments,
    groupInfo: detectGroupInfo(),
    config,
    progress: lastProgress,
  });
}

chrome.runtime.onMessage.addListener(
  (message: PopupToContent, _sender, sendResponse) => {
    handleMessage(message, sendResponse);
    // Return true to keep the message channel open for async responses.
    return true;
  },
);

async function handleMessage(
  message: PopupToContent,
  sendResponse: (response?: unknown) => void,
): Promise<void> {
  try {
    switch (message.type) {
      case 'PING':
        sendResponse({ type: 'PONG' } satisfies ContentToPopup);
        break;

      case 'GET_GROUP_INFO':
        sendResponse({ type: 'GROUP_INFO', groupInfo: detectGroupInfo() } satisfies ContentToPopup);
        break;

      case 'GET_STATE':
        sendResponse({
          groupInfo: detectGroupInfo(),
          progress: lastProgress,
          posts: latestPosts,
          comments: latestComments,
          status: controller.getStatus(),
        });
        break;

      case 'START':
        sendResponse({ ok: true });
        // Fire and forget — progress flows via PROGRESS messages.
        void controller.start(message.config);
        break;

      case 'PAUSE':
        controller.pause();
        sendResponse({ ok: true });
        break;

      case 'RESUME':
        controller.resume();
        sendResponse({ ok: true });
        break;

      case 'STOP':
        controller.stop();
        sendResponse({ ok: true });
        break;

      case 'CLEAR':
        controller.clear();
        latestPosts = [];
        latestComments = [];
        await storage.clearResults();
        sendResponse({ ok: true });
        break;

      default:
        sendResponse({ ok: false, error: 'unknown message' });
    }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    logger.error('content', 'message handler error', errorMessage);
    sendToPopup({ type: 'ERROR', message: errorMessage });
    sendResponse({ ok: false, error: errorMessage });
  }
}

logger.info('content', `FB Group Extractor content script ready on ${location.host}`);
