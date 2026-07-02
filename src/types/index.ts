/**
 * Shared type definitions used across the popup, content script and background.
 *
 * These types form the single source of truth for the message protocol and the
 * shape of extracted data. Keep them free of any runtime/DOM dependencies so
 * they can be imported anywhere.
 */

/** Extraction strategy for how the date range is applied while scrolling. */
export type DateStrategy = 'fast' | 'safe';

/** Media classification for a post. */
export type MediaType = 'none' | 'image' | 'video' | 'link' | 'mixed';

/** High level runtime status of the extraction engine. */
export type ExtractionStatus =
  | 'idle'
  | 'starting'
  | 'running'
  | 'paused'
  | 'stopping'
  | 'done'
  | 'error';

/** User-configurable options that drive an extraction run. */
export interface ExtractionConfig {
  /** ISO date (YYYY-MM-DD) inclusive lower bound. Empty = no lower bound. */
  startDate: string;
  /** ISO date (YYYY-MM-DD) inclusive upper bound. Empty = no upper bound. */
  endDate: string;
  /** Hard cap on collected posts. 0 = unlimited. */
  maxPosts: number;
  /** Hard cap on comments extracted per post. 0 = unlimited. */
  maxCommentsPerPost: number;
  /** Whether to extract comments for collected posts. */
  includeComments: boolean;
  /** Whether to extract nested replies under comments. */
  includeReplies: boolean;
  /** Whether the engine auto-scrolls to load more content. */
  autoScroll: boolean;
  /** 'fast' assumes reverse-chronological order; 'safe' ignores ordering. */
  dateStrategy: DateStrategy;
  /**
   * Number of consecutive too-old posts before the engine assumes the rest of
   * the feed is out of range and stops (Fast Mode only).
   */
  earlyStopThreshold: number;
  /** Maximum number of scroll cycles before giving up (safety valve). */
  maxScrollCycles: number;
  /** Emit verbose debug logs to the console and the debug channel. */
  debug: boolean;
}

/** A single extracted post. */
export interface PostRecord {
  postId: string;
  postUrl: string;
  postText: string;
  authorName: string;
  authorProfileUrl: string;
  /** Raw timestamp text as displayed by Facebook. */
  timestamp: string;
  /** Normalized ISO-8601 timestamp (or '' when unparseable). */
  isoTimestamp: string;
  reactionCount: number;
  commentCount: number;
  shareCount: number;
  mediaType: MediaType;
  imageUrls: string[];
  videoUrl: string;
  externalLink: string;
  /** Detection strategy that matched this post (debug/analytics). */
  strategy: string;
  /** Epoch ms when this record was extracted. */
  extractedAt: number;
}

/** A single extracted comment or reply. */
export interface CommentRecord {
  parentPostId: string;
  commentId: string;
  commentText: string;
  authorName: string;
  authorProfileUrl: string;
  timestamp: string;
  isoTimestamp: string;
  reactionCount: number;
  replyCount: number;
  isReply: boolean;
  isAdminComment: boolean;
  isPinned: boolean;
  /** For replies, the id of the parent comment (else ''). */
  parentCommentId: string;
  strategy: string;
  extractedAt: number;
}

/** Basic information about the Facebook Group currently open. */
export interface GroupInfo {
  groupName: string;
  groupUrl: string;
  groupId: string;
  isGroup: boolean;
}

/** Live progress reported by the engine to the popup. */
export interface ProgressState {
  status: ExtractionStatus;
  statusMessage: string;
  postsProcessed: number;
  postsCollected: number;
  commentsCollected: number;
  currentPost: string;
  /** 0..100; -1 when indeterminate. */
  progressPercent: number;
  /** Estimated remaining time in ms; -1 when unknown. */
  etaMs: number;
  startedAt: number;
  updatedAt: number;
  scrollCycles: number;
  error?: string;
}

/** Full snapshot persisted to chrome.storage.local. */
export interface StoredResults {
  posts: PostRecord[];
  comments: CommentRecord[];
  groupInfo: GroupInfo | null;
  config: ExtractionConfig | null;
  progress: ProgressState | null;
}

/** Result of comparing a parsed date against the configured range. */
export type DateComparison = 'accepted' | 'too-new' | 'too-old' | 'unknown';

export type ExportFormat = 'csv' | 'xlsx' | 'json';

/* -------------------------------------------------------------------------- */
/*  Messaging protocol (popup/background <-> content script)                  */
/* -------------------------------------------------------------------------- */

export type PopupToContent =
  | { type: 'PING' }
  | { type: 'GET_GROUP_INFO' }
  | { type: 'START'; config: ExtractionConfig }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'STOP' }
  | { type: 'GET_STATE' }
  | { type: 'CLEAR' };

export type ContentToPopup =
  | { type: 'PONG' }
  | { type: 'GROUP_INFO'; groupInfo: GroupInfo }
  | { type: 'PROGRESS'; progress: ProgressState }
  | { type: 'RESULTS'; posts: PostRecord[]; comments: CommentRecord[] }
  | { type: 'DEBUG'; line: DebugLine }
  | { type: 'ERROR'; message: string };

/** A structured debug log line surfaced in the popup debug console. */
export interface DebugLine {
  ts: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  tag: string;
  message: string;
}

/** Default configuration used on first run and for "reset". */
export const DEFAULT_CONFIG: ExtractionConfig = {
  startDate: '',
  endDate: '',
  maxPosts: 200,
  maxCommentsPerPost: 50,
  includeComments: true,
  includeReplies: false,
  autoScroll: true,
  dateStrategy: 'fast',
  earlyStopThreshold: 10,
  maxScrollCycles: 400,
  debug: false,
};
