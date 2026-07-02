import type {
  CommentRecord,
  ExtractionConfig,
  GroupInfo,
  PostRecord,
  ProgressState,
  StoredResults,
} from '@/types';
import { DEFAULT_CONFIG } from '@/types';

/**
 * Thin, typed wrapper over `chrome.storage.local`.
 *
 * Two namespaces are used:
 *   - CONFIG_KEY  : the user's last-used extraction configuration.
 *   - RESULTS_KEY : the latest extracted dataset + progress snapshot.
 *
 * Everything lives on the user's machine; nothing is ever transmitted.
 */
const CONFIG_KEY = 'fbx.config';
const RESULTS_KEY = 'fbx.results';

export const storage = {
  async getConfig(): Promise<ExtractionConfig> {
    const data = await chrome.storage.local.get(CONFIG_KEY);
    return { ...DEFAULT_CONFIG, ...(data[CONFIG_KEY] ?? {}) };
  },

  async setConfig(config: ExtractionConfig): Promise<void> {
    await chrome.storage.local.set({ [CONFIG_KEY]: config });
  },

  async getResults(): Promise<StoredResults> {
    const data = await chrome.storage.local.get(RESULTS_KEY);
    return (
      data[RESULTS_KEY] ?? {
        posts: [],
        comments: [],
        groupInfo: null,
        config: null,
        progress: null,
      }
    );
  },

  async setResults(results: StoredResults): Promise<void> {
    await chrome.storage.local.set({ [RESULTS_KEY]: results });
  },

  async saveDataset(payload: {
    posts: PostRecord[];
    comments: CommentRecord[];
    groupInfo: GroupInfo | null;
    config: ExtractionConfig | null;
    progress: ProgressState | null;
  }): Promise<void> {
    await this.setResults(payload);
  },

  async clearResults(): Promise<void> {
    await chrome.storage.local.remove(RESULTS_KEY);
  },

  /** Subscribe to results changes (used by the popup for live updates). */
  onResultsChanged(cb: (results: StoredResults) => void): () => void {
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area === 'local' && changes[RESULTS_KEY]?.newValue) {
        cb(changes[RESULTS_KEY].newValue as StoredResults);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  },
};
