# Claude Token Tracker

A Chrome Extension that shows a **live token usage counter** directly on [claude.ai](https://claude.ai), helping you monitor your context window consumption in real time.

---

## Screenshot

```
┌─────────────────────────────────────────────────────┐
│  ▐▌ Token Usage                   [↺ Reset]  [?]   │
│  ████████████████░░░░░░░░  67,430 / 200,000         │
│  Used: 67,430  ·  Typing: 0  ·  Remaining: 132,570  │
└─────────────────────────────────────────────────────┘
```

The widget appears below the chat input box and updates in real time as you read responses and compose messages.

---

## Features

- **Live token counter** — updates as Claude streams its response
- **Typing preview** — shows how many tokens your current draft will consume before you send
- **Color-coded progress bar** — green → yellow → red as you approach the 200K limit
- **Per-conversation session tracking** — persists across page refreshes for the same chat
- **Dark/light theme** — automatically matches Claude.ai's UI
- **Reset button** — clear the count whenever you start a fresh context
- **Popup summary** — click the extension icon for a quick stats overview and enable/disable toggle

---

## Installation

> No build tools required — pure vanilla JS, load unpacked directly.

1. **Clone this repository**
   ```bash
   git clone https://github.com/your-username/claude-token-tracker.git
   cd claude-token-tracker
   ```

2. **Open Chrome Extensions**
   Navigate to `chrome://extensions` in your browser.

3. **Enable Developer Mode**
   Toggle the **Developer mode** switch in the top-right corner.

4. **Load Unpacked**
   Click **Load unpacked** and select the `claude-token-tracker` folder you cloned.

5. **Go to claude.ai**
   Open [claude.ai](https://claude.ai) and start a conversation — the widget will appear below the chat input.

---

## How It Works

Token estimation uses character-based heuristics (the same approach used by most open-source tokenizer approximators):

| Content type | Ratio |
|---|---|
| English prose / chat | ~1 token per **4 characters** |
| Code blocks (fenced ` ``` `) | ~1 token per **3 characters** |

The extension scans the full conversation DOM on load, then watches for new messages using a `MutationObserver` to keep the count updated as Claude streams its response.

If Claude's API returns token usage headers in the future, the background service worker will use that real data automatically.

### Context Window

The default limit is **200,000 tokens** (Claude Sonnet / Claude 3.x models). This is hardcoded in `tokenizer.js`.

---

## File Structure

```
claude-token-tracker/
├── manifest.json       # MV3 extension manifest
├── content.js          # DOM injection + token counting logic
├── background.js       # Service worker + webRequest interception
├── tokenizer.js        # Token estimation engine
├── styles.css          # Widget styles (dark/light adaptive)
├── popup.html          # Toolbar popup UI
├── popup.js            # Popup logic
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## Known Limitations

- **Estimation only** — this is not official Claude token data. Actual token counts may differ by ±10–20% depending on language, symbols, and whitespace.
- **DOM-dependent** — Claude.ai occasionally updates their frontend; if they rename CSS classes, the selector heuristics may need updating.
- **No server-side data** — Claude's API responses are streamed and the extension cannot read response bodies via `webRequest` in Manifest V3. Only response headers are inspected.
- **Code detection is heuristic** — the extension guesses whether text is code based on patterns; it may misclassify some content.

---

## Privacy

This extension:
- ✅ Runs entirely in your browser
- ✅ Sends no data to any server
- ✅ Requires no login or API key
- ✅ Stores only token counts in `chrome.storage.local` (your device only)

---

## License

MIT — see [LICENSE](LICENSE) for details.

---

## Contributing

PRs welcome! If Claude.ai updates their DOM and the selectors break, please open an issue or submit a fix to the `SELECTORS` object in `content.js`.