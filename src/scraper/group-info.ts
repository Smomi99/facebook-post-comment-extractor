import type { GroupInfo } from '@/types';
import { textOf } from '@/utils/dom';

/**
 * Detect whether the current page is a Facebook Group and extract its basic,
 * publicly visible metadata (name, canonical URL, id).
 */
export function detectGroupInfo(): GroupInfo {
  const url = location.href;
  const match = location.pathname.match(/\/groups\/([^/?#]+)/);
  const isGroup = !!match;
  const groupId = match ? decodeURIComponent(match[1]) : '';
  const groupUrl = isGroup ? `${location.origin}/groups/${groupId}` : url;

  const groupName = isGroup ? detectGroupName() : '';

  return { groupName, groupUrl, groupId, isGroup };
}

/** Best-effort group name from the page header / title / og:title. */
function detectGroupName(): string {
  // 1) Primary heading in the group header.
  const heading = document.querySelector(
    '[role="main"] h1, a[href*="/groups/"] h1, h1 a[href*="/groups/"]',
  );
  const headingText = textOf(heading);
  if (headingText) return headingText;

  // 2) og:title meta.
  const og = document
    .querySelector('meta[property="og:title"]')
    ?.getAttribute('content');
  if (og) return og.replace(/\s*\|\s*Facebook\s*$/i, '').trim();

  // 3) Document title.
  const title = document.title.replace(/\s*\|\s*Facebook\s*$/i, '').trim();
  return title || '';
}
