import * as XLSX from 'xlsx';
import type { CommentRecord, PostRecord } from '@/types';

/**
 * Excel (.xlsx) serialisation using SheetJS.
 *
 * Produces a workbook with two worksheets:
 *   - "Posts"    : one row per collected post
 *   - "Comments" : one row per collected comment/reply
 *
 * Array-valued fields (image URLs) are flattened to a " | "-separated string.
 * Returns an ArrayBuffer suitable for a Blob download.
 */
export function buildWorkbook(posts: PostRecord[], comments: CommentRecord[]): ArrayBuffer {
  const workbook = XLSX.utils.book_new();

  const postSheet = XLSX.utils.json_to_sheet(posts.map(flattenPost));
  XLSX.utils.book_append_sheet(workbook, postSheet, 'Posts');

  const commentSheet = XLSX.utils.json_to_sheet(comments.map(flattenComment));
  XLSX.utils.book_append_sheet(workbook, commentSheet, 'Comments');

  return XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
}

function flattenPost(post: PostRecord): Record<string, string | number | boolean> {
  return {
    ...post,
    imageUrls: post.imageUrls.join(' | '),
  };
}

function flattenComment(comment: CommentRecord): Record<string, string | number | boolean> {
  return { ...comment };
}
