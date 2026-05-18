/**
 * Claude Token Tracker — Content Script v2
 * Fixes: counts BOTH human + Claude output tokens separately.
 * New compact widget sits flush below the textarea as a slim bar.
 */

(function () {
  "use strict";

  const CONTEXT_WINDOW = ClaudeTokenizer.CONTEXT_WINDOW;
  const WIDGET_ID = "ctt-widget";
  const STORAGE_KEY_PREFIX = "ctt_session_";

  // ─── State ────────────────────────────────────────────────────────────────
  let state = {
    inputTokens: 0,      // human messages total
    outputTokens: 0,     // Claude response messages total
    typingTokens: 0,     // live draft in the input box
    enabled: true,
    manualReset: false,
    expanded: false,     // whether detail panel is open
  };

  let domObserver = null;
  let inputObserver = null;
  let routeObserver = null;
  let lastUrl = location.href;
  let streamingTimer = null;

  // ─── Selectors ────────────────────────────────────────────────────────────
  const SEL = {
    input: [
      "div[contenteditable='true'][data-placeholder]",
      ".ProseMirror",
      "div[contenteditable='true']",
    ],
    // The outer form/fieldset wrapping the input — widget goes INSIDE this, at the bottom
    inputWrap: [
      "fieldset",
      "form",
      "[class*='composer']",
      "[class*='input-area']",
    ],
    // Human turn wrappers
    humanTurn: [
      "[data-testid='human-turn']",
      "[class*='HumanTurn']",
      "[class*='human-turn']",
    ],
    // Claude (assistant) turn wrappers
    claudeTurn: [
      "[data-testid='ai-turn']",
      "[class*='AssistantTurn']",
      "[class*='assistant-turn']",
      "[class*='AiTurn']",
    ],
    // Conversation scroll root
    conversation: [
      "[data-testid='conversation-turn']",
      "[class*='ConversationContainer']",
      ".flex-1.overflow-y-auto",
      "main",
    ],
  };

  // ─── DOM helpers ──────────────────────────────────────────────────────────
  function queryFirst(sels, root = document) {
    for (const s of sels) {
      try { const el = root.querySelector(s); if (el) return el; } catch (_) {}
    }
    return null;
  }
  function queryAll(sels, root = document) {
    for (const s of sels) {
      try {
        const els = root.querySelectorAll(s);
        if (els && els.length) return Array.from(els);
      } catch (_) {}
    }
    return [];
  }

  // ─── Token counting — separated by role ───────────────────────────────────

  /**
   * Count tokens for all human messages in the conversation.
   */
  function countHumanTokens() {
    // Primary: use [data-testid="human-turn"]
    let turns = queryAll(SEL.humanTurn);

    // Fallback: find all turns, pick human ones by position (odd turns = human in Claude UI)
    if (!turns.length) {
      const allTurns = document.querySelectorAll(
        "[data-testid='human-turn'],[data-testid='ai-turn']," +
        "[class*='ConversationTurn'],[class*='conversation-turn']"
      );
      if (allTurns.length) {
        turns = Array.from(allTurns).filter((_, i) => i % 2 === 0); // 0-indexed even = human first
      }
    }

    return turns.reduce((sum, el) => sum + ClaudeTokenizer.countTokens(el), 0);
  }

  /**
   * Count tokens for all Claude (assistant) messages in the conversation.
   * This is the key fix — previously output tokens were often missed or merged.
   */
  function countOutputTokens() {
    let tokens = 0;
    
    // Primary: use [data-testid="ai-turn"]
    let turns = queryAll(SEL.claudeTurn);

    // Fallback: interleaved odd positions
    if (!turns.length) {
      const allTurns = document.querySelectorAll(
        "[data-testid='human-turn'],[data-testid='ai-turn']," +
        "[class*='ConversationTurn'],[class*='conversation-turn']"
      );
      if (allTurns.length) {
        turns = Array.from(allTurns).filter((_, i) => i % 2 === 1); // 1-indexed odd = Claude responses
      }
    }

    // Add normal AI turn tokens
    tokens += turns.reduce((sum, el) => sum + ClaudeTokenizer.countTokens(el), 0);

    // Helper: all turn selectors so we can exclude content inside normal chat turns
    const allTurnSelectors = [...SEL.claudeTurn, ...SEL.humanTurn, "[data-testid='human-turn']", "[data-testid='ai-turn']"].join(",");

    // FIX: Include tokens from streaming output in external panels (like Artifacts on the right side)
    // Artifact code views use group/line and data-diff-line elements.
    const diffLines = document.querySelectorAll("[data-diff-line], .group\\/line");
    if (diffLines.length > 0) {
      const diffWrapper = document.createElement("div");
      diffLines.forEach(line => {
        // Only include if it's outside the standard chat turns
        if (!line.closest(allTurnSelectors)) {
          // Avoid double counting if selectors are nested
          if (!line.parentElement || !line.parentElement.closest("[data-diff-line], .group\\/line")) {
            diffWrapper.appendChild(line.cloneNode(true));
          }
        }
      });
      if (diffWrapper.childNodes.length > 0) {
        // Use countElementTokens to avoid extra message overhead per block
        tokens += ClaudeTokenizer.countElementTokens(diffWrapper);
      }
    }

    // Also look for .prose or markdown containers that are NOT inside human turns or AI turns (Artifact prose)
    const extraProse = document.querySelectorAll(".prose, [class*='prose'], [class*='markdown']");
    extraProse.forEach(el => {
      // Make sure this isn't inside any main conversation turn
      if (!el.closest(allTurnSelectors)) {
        tokens += ClaudeTokenizer.countElementTokens(el);
      }
    });

    return tokens;
  }

  function getInputText() {
    const el = queryFirst(SEL.input);
    return el ? (el.innerText || el.textContent || "") : "";
  }

  function refreshConversationCount() {
    if (state.manualReset) return;

    const human = countHumanTokens();
    const output = countOutputTokens();

    // Only update if we got meaningful data (avoid resetting to 0 on bad reads)
    if (human + output > 0) {
      state.inputTokens = human;
      state.outputTokens = output;
      saveSession();
    }
  }

  // ─── Widget ───────────────────────────────────────────────────────────────

  function getWidget() { return document.getElementById(WIDGET_ID); }

  function createWidget() {
    const w = document.createElement("div");
    w.id = WIDGET_ID;
    w.setAttribute("role", "region");
    w.setAttribute("aria-label", "Token Usage");

    w.innerHTML = `
      <div class="ctt-bar-row">
        <div class="ctt-label-left">
          <svg class="ctt-icon" viewBox="0 0 14 14" fill="none">
            <rect x="0" y="6"  width="2.5" height="6" rx="1" fill="currentColor" opacity="0.35"/>
            <rect x="3" y="3"  width="2.5" height="9" rx="1" fill="currentColor" opacity="0.55"/>
            <rect x="6" y="5"  width="2.5" height="7" rx="1" fill="currentColor" opacity="0.75"/>
            <rect x="9" y="1"  width="2.5" height="11" rx="1" fill="currentColor" opacity="0.9"/>
            <rect x="12" y="0" width="2"   height="12" rx="1" fill="currentColor"/>
          </svg>
          <span class="ctt-main-label" id="ctt-main-label">Used: <strong id="ctt-total-num">0</strong> / 200,000</span>
        </div>
        <div class="ctt-bar-track">
          <div class="ctt-bar-fill" id="ctt-bar-fill"></div>
          <div class="ctt-bar-typing" id="ctt-bar-typing"></div>
        </div>
        <div class="ctt-label-right">
          <span class="ctt-pct" id="ctt-pct">0.0%</span>
          <button class="ctt-expand-btn" id="ctt-expand-btn" title="Details">▾</button>
          <button class="ctt-reset-btn" id="ctt-reset-btn" title="Reset">↺</button>
        </div>
      </div>

      <div class="ctt-detail" id="ctt-detail" hidden>
        <div class="ctt-detail-grid">
          <div class="ctt-detail-item">
            <span class="ctt-detail-label">You (input)</span>
            <span class="ctt-detail-val" id="ctt-d-input">0</span>
          </div>
          <div class="ctt-detail-item">
            <span class="ctt-detail-label">Claude (output)</span>
            <span class="ctt-detail-val" id="ctt-d-output">0</span>
          </div>
          <div class="ctt-detail-item">
            <span class="ctt-detail-label">System/Overhead</span>
            <span class="ctt-detail-val" id="ctt-d-sys" title="Base prompts and formatting overhead">0</span>
          </div>
          <div class="ctt-detail-item">
            <span class="ctt-detail-label">Typing/Draft</span>
            <span class="ctt-detail-val ctt-typing-val" id="ctt-d-typing">+0</span>
          </div>
          <div class="ctt-detail-item">
            <span class="ctt-detail-label">Remaining</span>
            <span class="ctt-detail-val" id="ctt-d-remaining">200,000</span>
          </div>
        </div>
        <p class="ctt-disclaimer">Estimated · ~4 chars/token prose · ~2.8 chars/token code</p>
      </div>
    `;

    w.querySelector("#ctt-reset-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      state.inputTokens = 0;
      state.outputTokens = 0;
      state.typingTokens = 0;
      state.manualReset = true;
      saveSession();
      updateWidget();
    });

    w.querySelector("#ctt-expand-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      state.expanded = !state.expanded;
      const detail = w.querySelector("#ctt-detail");
      const btn = w.querySelector("#ctt-expand-btn");
      detail.hidden = !state.expanded;
      btn.textContent = state.expanded ? "▴" : "▾";
      btn.title = state.expanded ? "Hide details" : "Details";
    });

    return w;
  }

  function updateWidget() {
    const w = getWidget();
    if (!w || !state.enabled) return;

    const inp = Math.max(0, state.inputTokens);
    const out = Math.max(0, state.outputTokens);
    const typ = Math.max(0, state.typingTokens);
    const sys = (inp > 0 || out > 0 || typ > 0) ? ClaudeTokenizer.SYSTEM_PROMPT_OVERHEAD : 0;
    
    // Only apply system overhead if there's actually a conversation
    const used = inp + out + sys;
    const total = used + typ;
    const remaining = Math.max(0, CONTEXT_WINDOW - total);

    const usedPct = Math.min(100, (used / CONTEXT_WINDOW) * 100);
    const typPct  = Math.min(100 - usedPct, (typ / CONTEXT_WINDOW) * 100);
    const totalPct = Math.min(100, (total / CONTEXT_WINDOW) * 100);

    const tier = totalPct >= 90 ? "danger" : totalPct >= 70 ? "warn" : "ok";

    // Bar
    const fill = w.querySelector("#ctt-bar-fill");
    const typing = w.querySelector("#ctt-bar-typing");
    fill.style.width = usedPct.toFixed(3) + "%";
    fill.dataset.tier = tier;
    typing.style.width = typPct.toFixed(3) + "%";

    // Main row
    w.querySelector("#ctt-total-num").textContent = ClaudeTokenizer.formatTokens(used);
    const pctEl = w.querySelector("#ctt-pct");
    pctEl.textContent = totalPct.toFixed(1) + "%";
    pctEl.dataset.tier = tier;

    // Detail panel
    w.querySelector("#ctt-d-input").textContent    = ClaudeTokenizer.formatTokens(inp);
    w.querySelector("#ctt-d-output").textContent   = ClaudeTokenizer.formatTokens(out);
    w.querySelector("#ctt-d-sys").textContent      = ClaudeTokenizer.formatTokens(sys);
    w.querySelector("#ctt-d-typing").textContent   = "+" + ClaudeTokenizer.formatTokens(typ);
    w.querySelector("#ctt-d-remaining").textContent = ClaudeTokenizer.formatTokens(remaining);
    w.querySelector("#ctt-d-remaining").dataset.tier = tier;
  }

  // ─── Injection ────────────────────────────────────────────────────────────

  function injectWidget() {
    if (getWidget()) return;
    if (!state.enabled) return;

    // Strategy A: inject INSIDE the fieldset/form, as last child (sits below textarea)
    let container = queryFirst(SEL.inputWrap);

    // Strategy B: use the input's parent
    if (!container) {
      const inp = queryFirst(SEL.input);
      if (inp) container = inp.closest("form") || inp.closest("fieldset") || inp.parentElement;
    }

    if (!container) return;

    const widget = createWidget();
    // Append as last child inside the container so it sits below the textarea naturally
    container.appendChild(widget);

    refreshConversationCount();
    updateWidget();
    startInputObserver();
  }

  // ─── Input observer ───────────────────────────────────────────────────────

  function startInputObserver() {
    if (inputObserver) inputObserver.disconnect();
    const inputEl = queryFirst(SEL.input);
    if (!inputEl) return;

    const onInput = () => {
      state.typingTokens = ClaudeTokenizer.countTokens(getInputText());
      updateWidget();
    };

    inputEl.addEventListener("input", onInput);
    inputEl.addEventListener("keyup", onInput);
    inputObserver = new MutationObserver(onInput);
    inputObserver.observe(inputEl, { childList: true, subtree: true, characterData: true });
  }

  // ─── Conversation observer ────────────────────────────────────────────────

  function startDomObserver() {
    if (domObserver) domObserver.disconnect();

    domObserver = new MutationObserver((mutations) => {
      let shouldRecount = false;
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE && (node.textContent || "").length > 20) {
            shouldRecount = true;
            break;
          }
        }
        // Also recount on characterData changes (streaming text)
        if (m.type === "characterData" && (m.target.textContent || "").length > 10) {
          shouldRecount = true;
        }
        if (shouldRecount) break;
      }

      if (shouldRecount && !state.manualReset) {
        clearTimeout(streamingTimer);
        // Short debounce during streaming, longer after silence (response done)
        streamingTimer = setTimeout(() => {
          refreshConversationCount();
          updateWidget();
        }, 700);
      }
    });

    const root = queryFirst(SEL.conversation) || document.body;
    domObserver.observe(root, { childList: true, subtree: true, characterData: true });
  }

  // ─── Route change ─────────────────────────────────────────────────────────

  function onRouteChange() {
    const cur = location.href;
    if (cur === lastUrl) return;
    lastUrl = cur;

    const old = getWidget();
    if (old) old.remove();

    state.typingTokens = 0;
    state.manualReset = false;

    setTimeout(() => {
      loadSession();
      injectWidget();
      startDomObserver();
    }, 1200);
  }

  function startRouteObserver() {
    if (routeObserver) routeObserver.disconnect();

    const origPush = history.pushState.bind(history);
    const origReplace = history.replaceState.bind(history);
    history.pushState = (...a) => { origPush(...a); onRouteChange(); };
    history.replaceState = (...a) => { origReplace(...a); onRouteChange(); };
    window.addEventListener("popstate", onRouteChange);

    routeObserver = new MutationObserver(() => {
      if (location.href !== lastUrl) onRouteChange();
      if (!getWidget() && state.enabled) setTimeout(injectWidget, 500);
    });
    routeObserver.observe(document.body, { childList: true, subtree: false });
  }

  // ─── Session persistence ──────────────────────────────────────────────────

  function sessionKey() {
    const m = location.pathname.match(/\/chat\/([^/]+)/);
    return STORAGE_KEY_PREFIX + (m ? m[1] : "home");
  }

  function saveSession() {
    try {
      chrome.storage.local.set({
        [sessionKey()]: {
          inputTokens: state.inputTokens,
          outputTokens: state.outputTokens,
          ts: Date.now(),
        },
      });
    } catch (_) {}
  }

  function loadSession() {
    try {
      chrome.storage.local.get([sessionKey(), "ctt_enabled"], (res) => {
        const saved = res[sessionKey()];
        if (saved && !state.manualReset) {
          state.inputTokens  = saved.inputTokens  || 0;
          state.outputTokens = saved.outputTokens || 0;
        }
        if (typeof res.ctt_enabled !== "undefined") state.enabled = res.ctt_enabled;
        updateWidget();
      });
    } catch (_) {}
  }

  // ─── Message listener ─────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "GET_STATE") {
      sendResponse({
        usedTokens: (Math.max(0, state.inputTokens) + Math.max(0, state.outputTokens) + ((state.inputTokens > 0 || state.outputTokens > 0 || state.typingTokens > 0) ? ClaudeTokenizer.SYSTEM_PROMPT_OVERHEAD : 0)),
        inputTokens: state.inputTokens,
        outputTokens: state.outputTokens,
        typingTokens: state.typingTokens,
        enabled: state.enabled,
        contextWindow: CONTEXT_WINDOW,
        url: location.href,
      });
    } else if (msg.type === "SET_ENABLED") {
      state.enabled = msg.value;
      chrome.storage.local.set({ ctt_enabled: msg.value });
      const w = getWidget();
      if (w) w.style.display = msg.value ? "" : "none";
      else if (msg.value) injectWidget();
      sendResponse({ ok: true });
    } else if (msg.type === "RESET") {
      state.inputTokens = 0;
      state.outputTokens = 0;
      state.typingTokens = 0;
      state.manualReset = true;
      saveSession();
      updateWidget();
      sendResponse({ ok: true });
    } else if (msg.type === "TOKEN_DATA") {
      if (msg.inputTokens)  { state.inputTokens  = msg.inputTokens;  }
      if (msg.outputTokens) { state.outputTokens = msg.outputTokens; }
      updateWidget();
    }
    return true;
  });

  // ─── Init ─────────────────────────────────────────────────────────────────

  function init() {
    loadSession();

    const tryInject = () => {
      if (queryFirst(SEL.input)) {
        injectWidget();
        startDomObserver();
        startRouteObserver();
      } else {
        setTimeout(tryInject, 800);
      }
    };

    if (document.readyState === "complete" || document.readyState === "interactive") {
      setTimeout(tryInject, 1000);
    } else {
      window.addEventListener("load", () => setTimeout(tryInject, 1000));
    }
  }

  init();
})();