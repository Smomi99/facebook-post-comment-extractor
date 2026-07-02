# FB Group Extractor

A modern **Manifest V3 Chrome Extension** that extracts **publicly visible Facebook Group posts and comments** from the group you are currently viewing, filtered by a date range, and exports them to **CSV / Excel (.xlsx) / JSON**.

Built with **TypeScript + Vite**, a clean modular architecture, and heuristic (not CSS-class-based) DOM detection so it is resilient to Facebook UI changes.

> **Intended use:** research, analytics and reporting.
> The extension only reads content that is **already visible to you in your browser**. It does **not** bypass authentication or access controls, does **not** read cookies/credentials/tokens, and **never uploads anything** — all processing is 100% local.

---

## ✨ Features

- **Date-range filtering (core feature).** Only posts whose timestamp falls inside `[Start Date, End Date]` are collected.
- **Robust timestamp parsing.** Handles `Today`, `Yesterday`, `5 minutes ago`, `2 hours ago`, `June 5 at 10:30 AM`, `May 22`, `July 1, 2026`, `June 2026`, compact forms (`5m`, `2h`, `3d`), epoch and ISO — all normalized to ISO-8601 before comparison.
- **Two extraction strategies:**
  - **Fast Mode** – assumes reverse-chronological order and stops early once posts fall older than the start date (configurable *Smart Early Stop* threshold).
  - **Safe Mode** – ignores ordering; scrolls until a limit or stop (handles pinned / non-chronological feeds).
- **Posts + Comments + Replies** with full parent-child relationships (`parentPostId`, `parentCommentId`).
- **Heuristic detection** using ARIA roles, permalink anchors, reaction/comment sections, profile links and text density — with automatic fallback across multiple strategies.
- **MutationObserver-driven** incremental scanning (no repeated full-DOM sweeps) + dedup caches.
- **Pause / Resume / Stop** controls and a live **progress panel** (processed, collected, comments, ETA, progress bar, current post).
- **DEBUG mode** with a live console showing parsed timestamps, ISO values, date-comparison results (Accepted / Too New / Too Old) and the detection strategy used.
- **Exports:** CSV (posts + comments), Excel workbook (two sheets: `Posts`, `Comments`), and nested JSON.

---

## 📁 Project Structure

```
.
├── manifest.config.ts          # Manifest V3 (via @crxjs)
├── vite.config.ts              # Vite + @crxjs build
├── tsconfig.json
├── scripts/
│   └── generate-icons.mjs       # Generates the PNG icons (no deps)
└── src/
    ├── assets/                  # icon16/48/128.png
    ├── background/
    │   └── service-worker.ts    # Minimal MV3 worker (seeds defaults)
    ├── content/
    │   ├── index.ts             # Content-script entry + messaging
    │   └── controller.ts        # Extraction engine / state machine
    ├── scraper/
    │   ├── post-detector.ts     # Heuristic post detection
    │   ├── comment-detector.ts  # Heuristic comment/reply detection
    │   ├── timestamp-parser.ts  # Facebook timestamp → ISO
    │   ├── date-filter.ts       # Inclusive date-range comparison
    │   ├── post-parser.ts       # Post field extraction
    │   ├── comment-parser.ts    # Comment field extraction
    │   ├── mutation-monitor.ts  # MutationObserver wrapper
    │   └── group-info.ts        # Group name / URL / id detection
    ├── exporter/
    │   ├── csv.ts               # RFC-4180 CSV
    │   ├── xlsx.ts              # SheetJS workbook (2 sheets)
    │   ├── json.ts              # Nested JSON export
    │   └── index.ts             # Download orchestration
    ├── storage/
    │   └── index.ts             # Typed chrome.storage.local wrapper
    ├── popup/
    │   ├── popup.html
    │   ├── popup.css
    │   └── popup.ts             # Popup UI controller
    ├── types/
    │   └── index.ts             # Shared types + message protocol
    └── utils/
        ├── dom.ts               # DOM helpers (counts, URLs, ids)
        └── logger.ts            # DEBUG-aware logger
```

---

## 🔧 Build Instructions

**Prerequisites:** Node.js ≥ 18.

```bash
# 1. Install dependencies
npm install

# 2. (Optional) regenerate icons
npm run icons

# 3. Type-check
npm run typecheck

# 4. Production build → ./dist
npm run build
```

For live development with hot reload:

```bash
npm run dev
```

---

## 🧩 Installation Guide (Load Unpacked)

1. Run `npm run build` to produce the `dist/` folder.
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the **`dist/`** folder.
5. The **FB Group Extractor** icon appears in your toolbar. Pin it for convenience.

> When you change the code, run `npm run build` again and click the **reload** ↻ icon on the extension card. In `npm run dev` mode most changes hot-reload automatically.

---

## 🚀 Usage

1. Open any **Facebook Group** in a tab and let the feed load.
2. Click the extension icon to open the popup.
3. Confirm the **Group Information** panel shows the correct name/URL.
4. Set your **Start Date** and **End Date** (leave blank for no bound).
5. Adjust **Extraction Options**:
   - *Max posts* / *Max comments per post* (`0` = unlimited).
   - *Date strategy*: **Fast** (recommended) or **Safe**.
   - *Early-stop threshold*, *Max scroll cycles*.
   - Toggle *Include comments*, *Include replies*, *Auto scroll*.
6. Click **▶ Start**. Watch the **Progress** panel.
7. Use **⏸ Pause / ⏵ Resume / ⏹ Stop** at any time.
8. Export with **CSV**, **Excel**, or **JSON**. Use **🗑 Clear** to reset.

Enable the **Debug** toggle (top-right) to reveal the live debug console.

---

## 📊 Exported Fields

**Posts:** `postId, postUrl, postText, authorName, authorProfileUrl, timestamp, isoTimestamp, reactionCount, commentCount, shareCount, mediaType, imageUrls, videoUrl, externalLink, strategy`

**Comments:** `parentPostId, commentId, parentCommentId, commentText, authorName, authorProfileUrl, timestamp, isoTimestamp, reactionCount, replyCount, isReply, isAdminComment, isPinned, strategy`

- **CSV** produces two files (`*_posts_*.csv`, `*_comments_*.csv`).
- **Excel** produces one `.xlsx` with worksheets **Posts** and **Comments**.
- **JSON** nests comments under each post *and* includes flat arrays plus export metadata.

---

## 🧠 How Date Filtering Works

1. On **Start**, the Start/End dates are turned into an inclusive local-time range (`start 00:00:00` → `end 23:59:59`).
2. For every detected post: expand *See more* → parse the timestamp → normalize to ISO → compare.
3. `start ≤ post ≤ end` ⇒ **collect**; otherwise **skip** (logged as *Too New* / *Too Old* / *Unknown Date*).
4. **Fast Mode**: once `earlyStopThreshold` consecutive *Too Old* posts are seen, extraction stops (feeds are usually newest-first).
5. **Safe Mode**: ordering is ignored; scrolling continues until *Max posts*, *Max scroll cycles*, or **Stop**.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full design and extension points (Pages / other platforms).

---

## 🔒 Privacy

- All processing happens **locally in your browser**.
- **No** network requests, **no** telemetry, **no** uploads.
- **Never** reads cookies, credentials or authentication tokens.
- Runs only after you explicitly click **Start**.
- Configuration and results are stored in `chrome.storage.local` on your machine and can be cleared anytime.

---

## ⚠️ Notes & Limitations

- Facebook's DOM changes frequently. The detectors are heuristic and multi-strategy to stay resilient, but extreme layout changes may still require selector tweaks (see `post-detector.ts` / `comment-detector.ts`).
- Only content **rendered in your viewport/DOM** can be extracted. Comment/reply expansion is best-effort and bounded.
- Respect Facebook's Terms of Service and applicable laws. Use only on groups and data you are authorized to access.

## License

MIT
