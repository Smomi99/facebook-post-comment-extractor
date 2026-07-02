import { DEFAULT_CONFIG } from '@/types';
import { storage } from '@/storage';

/**
 * Background service worker.
 *
 * Intentionally minimal: the heavy lifting lives in the content script and the
 * popup talks to it directly via `chrome.tabs.sendMessage`. The worker only
 * seeds default configuration on first install. It performs no network I/O.
 */
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    const existing = await storage.getConfig();
    await storage.setConfig({ ...DEFAULT_CONFIG, ...existing });
  }
});
