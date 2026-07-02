import type { CommentRecord, ExportFormat, GroupInfo, PostRecord } from '@/types';
import { commentsToCsv, postsToCsv } from './csv';
import { buildWorkbook } from './xlsx';
import { buildJson } from './json';

/**
 * Export orchestration. Turns collected records into downloadable files and
 * triggers the browser download entirely client-side (no network involved).
 */
export function exportData(
  format: ExportFormat,
  posts: PostRecord[],
  comments: CommentRecord[],
  group: GroupInfo | null,
): void {
  const stamp = timestampSlug();
  const base = slugify(group?.groupName || 'facebook-group');

  switch (format) {
    case 'csv': {
      // CSV can't hold two tables, so download posts and comments separately.
      download(new Blob([postsToCsv(posts)], { type: 'text/csv;charset=utf-8' }), `${base}_posts_${stamp}.csv`);
      download(
        new Blob([commentsToCsv(comments)], { type: 'text/csv;charset=utf-8' }),
        `${base}_comments_${stamp}.csv`,
      );
      break;
    }
    case 'xlsx': {
      const buffer = buildWorkbook(posts, comments);
      download(
        new Blob([buffer], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        `${base}_${stamp}.xlsx`,
      );
      break;
    }
    case 'json': {
      const json = buildJson(posts, comments, group);
      download(new Blob([json], { type: 'application/json;charset=utf-8' }), `${base}_${stamp}.json`);
      break;
    }
  }
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on the next tick so the download has time to start.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'group';
}

function timestampSlug(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(
    d.getMinutes(),
  )}`;
}
