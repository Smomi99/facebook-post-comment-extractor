import './popup.css';
import type {
  CommentRecord,
  ContentToPopup,
  DateStrategy,
  DebugLine,
  ExportFormat,
  ExtractionConfig,
  ExtractionStatus,
  GroupInfo,
  PopupToContent,
  PostRecord,
  ProgressState,
} from '@/types';
import { storage } from '@/storage';
import { exportData } from '@/exporter';

/**
 * Popup controller.
 *
 * Responsibilities:
 *  - Detect the active Facebook tab and confirm a content script is present.
 *  - Load/save the extraction configuration.
 *  - Send control commands (start/pause/resume/stop/clear) to the content script.
 *  - Render live progress, results counts and the debug console.
 *  - Trigger local file exports (CSV / XLSX / JSON).
 */

let activeTabId: number | null = null;
let groupInfo: GroupInfo | null = null;
let posts: PostRecord[] = [];
let comments: CommentRecord[] = [];

/* ------------------------------- Helpers -------------------------------- */

const $ = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

/** Send a message to the content script; resolves null if it isn't available. */
function sendToContent<T = unknown>(message: PopupToContent): Promise<T | null> {
  return new Promise((resolve) => {
    if (activeTabId == null) return resolve(null);
    chrome.tabs.sendMessage(activeTabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
      } else {
        resolve(response as T);
      }
    });
  });
}

/* ------------------------------- Config --------------------------------- */

function readConfigFromForm(): ExtractionConfig {
  return {
    startDate: ($('startDate') as HTMLInputElement).value,
    endDate: ($('endDate') as HTMLInputElement).value,
    maxPosts: intVal('maxPosts', 0),
    maxCommentsPerPost: intVal('maxCommentsPerPost', 0),
    includeComments: checked('includeComments'),
    includeReplies: checked('includeReplies'),
    autoScroll: checked('autoScroll'),
    dateStrategy: ($('dateStrategy') as HTMLSelectElement).value as DateStrategy,
    earlyStopThreshold: intVal('earlyStopThreshold', 10),
    maxScrollCycles: intVal('maxScrollCycles', 400),
    debug: checked('debug'),
  };
}

function applyConfigToForm(cfg: ExtractionConfig): void {
  ($('startDate') as HTMLInputElement).value = cfg.startDate;
  ($('endDate') as HTMLInputElement).value = cfg.endDate;
  ($('maxPosts') as HTMLInputElement).value = String(cfg.maxPosts);
  ($('maxCommentsPerPost') as HTMLInputElement).value = String(cfg.maxCommentsPerPost);
  ($('includeComments') as HTMLInputElement).checked = cfg.includeComments;
  ($('includeReplies') as HTMLInputElement).checked = cfg.includeReplies;
  ($('autoScroll') as HTMLInputElement).checked = cfg.autoScroll;
  ($('dateStrategy') as HTMLSelectElement).value = cfg.dateStrategy;
  ($('earlyStopThreshold') as HTMLInputElement).value = String(cfg.earlyStopThreshold);
  ($('maxScrollCycles') as HTMLInputElement).value = String(cfg.maxScrollCycles);
  ($('debug') as HTMLInputElement).checked = cfg.debug;
  toggleDebugCard(cfg.debug);
}

function intVal(id: string, fallback: number): number {
  const raw = ($(id) as HTMLInputElement).value;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function checked(id: string): boolean {
  return ($(id) as HTMLInputElement).checked;
}

async function persistConfig(): Promise<void> {
  await storage.setConfig(readConfigFromForm());
}

/* ------------------------------ Rendering ------------------------------- */

function renderGroupInfo(info: GroupInfo | null): void {
  groupInfo = info;
  const nameEl = $('group-name');
  const urlEl = $('group-url') as HTMLAnchorElement;
  if (info?.isGroup) {
    nameEl.textContent = info.groupName || '(unnamed group)';
    urlEl.textContent = info.groupUrl;
    urlEl.href = info.groupUrl;
    $('not-group-banner').classList.add('hidden');
  } else {
    nameEl.textContent = '—';
    urlEl.textContent = '—';
    $('not-group-banner').classList.remove('hidden');
  }
}

function renderProgress(p: ProgressState | null): void {
  if (!p) return;
  $('stat-processed').textContent = String(p.postsProcessed);
  $('stat-collected').textContent = String(p.postsCollected);
  $('stat-comments').textContent = String(p.commentsCollected);
  $('stat-eta').textContent = formatEta(p.etaMs);
  $('status-msg').textContent = p.error ? `⚠ ${p.error}` : p.statusMessage;
  $('current-post').textContent = p.currentPost || '—';

  const fill = $('progress-fill');
  const label = $('progress-label');
  const running = p.status === 'running' || p.status === 'starting';
  if (p.progressPercent < 0) {
    fill.classList.toggle('indeterminate', running);
    label.textContent = running ? '…' : '';
  } else {
    fill.classList.remove('indeterminate');
    fill.style.width = `${p.progressPercent}%`;
    label.textContent = `${p.progressPercent}%`;
  }
  updateButtons(p.status);
}

function updateButtons(status: ExtractionStatus): void {
  const running = status === 'running' || status === 'starting';
  const paused = status === 'paused';
  setDisabled('btn-start', running || paused);
  setDisabled('btn-pause', !running);
  setDisabled('btn-resume', !paused);
  setDisabled('btn-stop', !(running || paused));
}

function setDisabled(id: string, disabled: boolean): void {
  ($(id) as HTMLButtonElement).disabled = disabled;
}

function renderCounts(): void {
  $('stat-collected').textContent = String(posts.length);
  $('stat-comments').textContent = String(comments.length);
}

function appendDebug(line: DebugLine): void {
  const log = $('debug-log');
  const el = document.createElement('div');
  el.className = `l-${line.level}`;
  const time = new Date(line.ts).toLocaleTimeString();
  el.textContent = `${time} [${line.tag}] ${line.message}`;
  log.appendChild(el);
  // Cap the console to the last 400 lines.
  while (log.childElementCount > 400) log.firstElementChild?.remove();
  log.scrollTop = log.scrollHeight;
}

function toggleDebugCard(show: boolean): void {
  $('debug-card').classList.toggle('hidden', !show);
}

function formatEta(ms: number): string {
  if (ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

/* --------------------------- Message handling --------------------------- */

chrome.runtime.onMessage.addListener((message: ContentToPopup) => {
  switch (message.type) {
    case 'PROGRESS':
      renderProgress(message.progress);
      break;
    case 'RESULTS':
      posts = message.posts;
      comments = message.comments;
      renderCounts();
      break;
    case 'GROUP_INFO':
      renderGroupInfo(message.groupInfo);
      break;
    case 'DEBUG':
      appendDebug(message.line);
      break;
    case 'ERROR':
      $('status-msg').textContent = `⚠ ${message.message}`;
      break;
  }
});

/* ------------------------------ Controls -------------------------------- */

function wireControls(): void {
  $('btn-start').addEventListener('click', async () => {
    await persistConfig();
    const config = readConfigFromForm();
    toggleDebugCard(config.debug);
    const res = await sendToContent<{ ok: boolean }>({ type: 'START', config });
    if (!res) notifyNoContent();
  });

  $('btn-pause').addEventListener('click', () => void sendToContent({ type: 'PAUSE' }));
  $('btn-resume').addEventListener('click', () => void sendToContent({ type: 'RESUME' }));
  $('btn-stop').addEventListener('click', () => void sendToContent({ type: 'STOP' }));

  $('btn-clear').addEventListener('click', async () => {
    await sendToContent({ type: 'CLEAR' });
    posts = [];
    comments = [];
    await storage.clearResults();
    renderCounts();
    $('status-msg').textContent = 'Cleared';
  });

  $('btn-csv').addEventListener('click', () => doExport('csv'));
  $('btn-xlsx').addEventListener('click', () => doExport('xlsx'));
  $('btn-json').addEventListener('click', () => doExport('json'));

  $('debug').addEventListener('change', () => {
    toggleDebugCard(checked('debug'));
    void persistConfig();
  });

  // Persist config on any change so it survives popup reopens.
  document
    .querySelectorAll('input, select')
    .forEach((el) => el.addEventListener('change', () => void persistConfig()));
}

async function doExport(format: ExportFormat): Promise<void> {
  // Prefer in-memory data; fall back to persisted results.
  if (posts.length === 0 && comments.length === 0) {
    const stored = await storage.getResults();
    posts = stored.posts;
    comments = stored.comments;
    if (!groupInfo) groupInfo = stored.groupInfo;
  }
  if (posts.length === 0 && comments.length === 0) {
    $('status-msg').textContent = 'Nothing to export yet.';
    return;
  }
  exportData(format, posts, comments, groupInfo);
  $('status-msg').textContent = `Exported ${format.toUpperCase()} (${posts.length} posts, ${comments.length} comments)`;
}

function notifyNoContent(): void {
  $('status-msg').textContent =
    'Could not reach the page. Make sure you are on a Facebook Group and reload the tab.';
  $('not-group-banner').classList.remove('hidden');
}

/* -------------------------------- Init ---------------------------------- */

async function init(): Promise<void> {
  wireControls();

  const cfg = await storage.getConfig();
  applyConfigToForm(cfg);

  const stored = await storage.getResults();
  posts = stored.posts;
  comments = stored.comments;
  renderCounts();
  if (stored.progress) renderProgress(stored.progress);
  if (stored.groupInfo) renderGroupInfo(stored.groupInfo);

  const tab = await getActiveTab();
  activeTabId = tab?.id ?? null;

  if (!tab || !/^https:\/\/([^/]*\.)?facebook\.com\//.test(tab.url ?? '')) {
    renderGroupInfo(null);
    $('status-msg').textContent = 'Open a Facebook Group tab to begin.';
    return;
  }

  // Ask the content script for the freshest state.
  const state = await sendToContent<{
    groupInfo: GroupInfo;
    progress: ProgressState | null;
    posts: PostRecord[];
    comments: CommentRecord[];
    status: ExtractionStatus;
  }>({ type: 'GET_STATE' });

  if (!state) {
    // Content script not injected yet (e.g. tab opened before install).
    renderGroupInfo(groupInfo);
    updateButtons('idle');
    $('status-msg').textContent =
      'Reload the Facebook tab so the extractor can attach, then reopen this popup.';
    return;
  }

  renderGroupInfo(state.groupInfo);
  if (state.posts.length || state.comments.length) {
    posts = state.posts;
    comments = state.comments;
    renderCounts();
  }
  if (state.progress) renderProgress(state.progress);
  else updateButtons(state.status);
}

document.addEventListener('DOMContentLoaded', () => void init());
