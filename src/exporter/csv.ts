import type { CommentRecord, PostRecord } from '@/types';

/**
 * CSV serialisation. RFC-4180 compliant quoting; arrays are joined with " | ".
 * A UTF-8 BOM is prepended so Excel opens non-ASCII text correctly.
 */

const POST_COLUMNS: Array<keyof PostRecord> = [
  'postId',
  'postUrl',
  'postText',
  'authorName',
  'authorProfileUrl',
  'timestamp',
  'isoTimestamp',
  'reactionCount',
  'commentCount',
  'shareCount',
  'mediaType',
  'imageUrls',
  'videoUrl',
  'externalLink',
  'strategy',
];

const COMMENT_COLUMNS: Array<keyof CommentRecord> = [
  'parentPostId',
  'commentId',
  'parentCommentId',
  'commentText',
  'authorName',
  'authorProfileUrl',
  'timestamp',
  'isoTimestamp',
  'reactionCount',
  'replyCount',
  'isReply',
  'isAdminComment',
  'isPinned',
  'strategy',
];

export function postsToCsv(posts: PostRecord[]): string {
  return toCsv(POST_COLUMNS, posts);
}

export function commentsToCsv(comments: CommentRecord[]): string {
  return toCsv(COMMENT_COLUMNS, comments);
}

function toCsv<T>(columns: Array<keyof T>, rows: T[]): string {
  const header = columns.map((c) => escapeCsv(String(c))).join(',');
  const lines = rows.map((row) =>
    columns.map((col) => escapeCsv(formatValue(row[col]))).join(','),
  );
  return '﻿' + [header, ...lines].join('\r\n');
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join(' | ');
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function escapeCsv(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return '"' + value.replace(/"/g, '""') + '"';
  }
  return value;
}
