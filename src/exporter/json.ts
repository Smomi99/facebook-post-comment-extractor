import type { CommentRecord, GroupInfo, PostRecord } from '@/types';

/**
 * JSON serialisation.
 *
 * The exported document nests comments under their parent post (via
 * `parentPostId`) while also including flat arrays, so downstream consumers can
 * use whichever shape they prefer.
 */
export interface JsonExport {
  meta: {
    exportedAt: string;
    generator: string;
    group: GroupInfo | null;
    postCount: number;
    commentCount: number;
  };
  posts: Array<PostRecord & { comments: CommentRecord[] }>;
  comments: CommentRecord[];
}

export function buildJson(
  posts: PostRecord[],
  comments: CommentRecord[],
  group: GroupInfo | null,
): string {
  const byPost = new Map<string, CommentRecord[]>();
  for (const c of comments) {
    const list = byPost.get(c.parentPostId) ?? [];
    list.push(c);
    byPost.set(c.parentPostId, list);
  }

  const nested = posts.map((p) => ({ ...p, comments: byPost.get(p.postId) ?? [] }));

  const doc: JsonExport = {
    meta: {
      exportedAt: new Date().toISOString(),
      generator: 'FB Group Extractor v1.0.0',
      group,
      postCount: posts.length,
      commentCount: comments.length,
    },
    posts: nested,
    comments,
  };

  return JSON.stringify(doc, null, 2);
}
