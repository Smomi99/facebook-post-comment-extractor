# Architecture & Developer Documentation

This document describes the internal design of **FB Group Extractor**, the data
flow between components, the key TypeScript modules, and how to extend the
project to new surfaces (Facebook Pages, other platforms).

---

## 1. Component Overview

```
┌───────────────┐   chrome.tabs.sendMessage    ┌───────────────────────────┐
│    Popup      │ ───────────────────────────► │      Content Script       │
│ (popup.ts)    │                              │      (content/index.ts)   │
│  - form/UI    │ ◄─────────────────────────── │  - message router         │
│  - progress   │   chrome.runtime.sendMessage │  - persists to storage    │
│  - export     │   (PROGRESS/RESULTS/DEBUG)   │  - owns the controller    │
└──────┬────────┘                              └────────────┬──────────────┘
       │ chrome.storage.local                               │
       ▼                                                     ▼
┌───────────────┐                              ┌───────────────────────────┐
│  storage/     │ ◄──────────────────────────► │  ExtractionController     │
│  (typed)      │      config + results        │  (content/controller.ts)  │
└───────────────┘                              │  - state machine          │
                                               │  - scroll loop             │
                                               │  - dedup caches            │
                                               └────────────┬──────────────┘
                                                            │ uses
              ┌─────────────────────────────────────────────┼───────────────────────┐
              ▼                     ▼                        ▼                        ▼
       PostDetector          CommentDetector          Post/CommentParser       MutationMonitor
       (heuristics)          (heuristics)             (field extraction)       (incremental)
                                   │
                                   ▼
                          TimestampParser ─► DateFilter
```

The **background service worker** is intentionally minimal — it only seeds
default configuration on install. All heavy work happens in the content script
(which has DOM access) and the popup (which renders UI and triggers exports).

---

## 2. Message Protocol

Defined in [`src/types/index.ts`](../src/types/index.ts):

- **Popup → Content** (`PopupToContent`): `PING`, `GET_GROUP_INFO`, `GET_STATE`,
  `START { config }`, `PAUSE`, `RESUME`, `STOP`, `CLEAR`.
- **Content → Popup** (`ContentToPopup`): `PONG`, `GROUP_INFO`, `PROGRESS`,
  `RESULTS`, `DEBUG`, `ERROR`.

The popup sends commands with `chrome.tabs.sendMessage`; the content script
streams progress/results/debug with `chrome.runtime.sendMessage`. Because the
popup can be closed at any time, the content script **also persists** the full
dataset + progress to `chrome.storage.local` (debounced), so reopening the popup
restores state and exports still work.

---

## 3. Extraction Engine (`ExtractionController`)

A small state machine: `idle → starting → running ⇄ paused → stopping → done`
(or `error`).

**Main loop** (`runLoop`):

1. Wait for the feed (`[role="feed"]` / `[role="article"]`).
2. Detect posts not yet processed (tracked via a `WeakSet<HTMLElement>`).
3. For each post: expand *See more* → parse → date-compare → collect/skip.
4. If collected and comments are enabled: expand + detect + parse comments/replies.
5. Check stop conditions: max posts, **Smart Early Stop**, max scroll cycles, user Stop.
6. Auto-scroll one step; detect end-of-feed via height + `MutationMonitor` dirty flag.

**Dedup caches:** `WeakSet` of processed DOM nodes, `Set<string>` of post ids and
comment ids — guaranteeing each item is extracted once.

**Smart Early Stop:** in **Fast Mode** with a bounded range, `consecutiveTooOld`
increments on each *Too Old* post and resets otherwise; when it reaches
`earlyStopThreshold` the run stops.

---

## 4. Timestamp Parsing (highest priority)

[`timestamp-parser.ts`](../src/scraper/timestamp-parser.ts) converts any Facebook
timestamp string into a `Date`/ISO via ordered strategies:

| Order | Strategy      | Examples                                              |
|------:|---------------|-------------------------------------------------------|
| 1     | just-now      | `Just now`, `now`                                     |
| 2     | relative      | `5 minutes ago`, `2 hours ago`, `3d`, `2w`, `5m`      |
| 3     | day-word      | `Today`, `Yesterday at 4:05 PM`                       |
| 4     | epoch         | `1717579800`, `1717579800000`                         |
| 5     | absolute      | `June 5 at 10:30 AM`, `May 22`, `July 1, 2026`, ISO   |
| 6     | month-year    | `June 2026` → 1st of month                            |

The parser prefers the **richest** timestamp source. Parsers therefore read the
anchor's `aria-label` / `title` (which Facebook often fills with a full absolute
date) before falling back to abbreviated visible text — see
`pickBestTimestampText` in `post-parser.ts`. Missing years are inferred as the
current year, rolling back one year if that would be in the future.

`DateFilter.compare(iso)` returns `accepted | too-new | too-old | unknown`, with
inclusive day-granularity bounds.

---

## 5. Heuristic Detection (no fragile CSS classes)

**Posts** (`post-detector.ts`) — strategies tried in order, each validated by a
score (`≥ 3`) built from: permalink anchor (+3), reaction/comment bar (+1),
profile link (+1), text density (+1):

1. `feed-article` — `[role="article"]` directly inside `[role="feed"]`.
2. `article` — any top-level (non-nested) `[role="article"]`.
3. `permalink` — climb up from a `/posts/`·`/permalink/`·`story_fbid` anchor.

Top-level posts are distinguished from comments by checking they are **not**
nested inside another `role="article"`.

**Comments** (`comment-detector.ts`) — strategies: nested articles →
`aria-label` "Comment by…" → list items. Depth (article-nesting) flags replies.

Both detectors de-duplicate ancestor/descendant overlaps and skip invisible
nodes.

---

## 6. Performance

- **MutationObserver** (`mutation-monitor.ts`) sets a debounced *dirty* flag when
  relevant nodes are added, so the controller only re-scans when it's worth it
  and can detect end-of-feed.
- Dedup caches avoid re-parsing nodes/ids.
- Field extraction is scoped to the post/comment element and prefers the first
  matching semantic selector rather than broad document queries.

---

## 7. Exporters

- `csv.ts` — RFC-4180 quoting, arrays joined with `" | "`, UTF-8 BOM for Excel.
- `xlsx.ts` — SheetJS workbook with `Posts` and `Comments` sheets.
- `json.ts` — comments nested under posts + flat arrays + export metadata.
- `index.ts` — builds a `Blob` and triggers a client-side download (no network).

---

## 8. Extending to Pages / Other Platforms

The engine is decoupled from *what a post looks like*. To add a new surface:

1. **Add a detector** implementing the same shape as `PostDetector.detect()` /
   `CommentDetector.detect()` for the new DOM.
2. **Add a parser** producing `PostRecord` / `CommentRecord` (types are platform
   agnostic).
3. **Select the strategy** in `ExtractionController` based on `location.host` /
   URL pattern (e.g. a `PlatformAdapter` interface exposing `detectPosts`,
   `detectComments`, `parsePost`, `parseComment`, `groupInfo`).
4. Update `manifest.config.ts` `matches` / `host_permissions` for the new host.

Because `TimestampParser`, `DateFilter`, the exporters, storage and the popup are
platform-independent, only detection/parsing needs per-platform code — making a
`PlatformAdapter` abstraction the natural next refactor.

---

## 9. Debug Mode

Enabling **Debug** sets `logger.setDebug(true)`. Every parse/compare emits a
structured `DebugLine` (`ts, level, tag, message`) that is:

- printed to the page console (`[FBX][tag] …`), and
- forwarded via the `DEBUG` message to the popup's live console.

Typical tags: `controller`, `date-check`, `post-detector`, `comment-detector`,
`post-parser`, `comment-parser`, `timestamp`, `mutation-monitor`.
