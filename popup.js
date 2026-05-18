/**
 * Claude Token Tracker — Popup Script
 */

"use strict";

const CONTEXT_WINDOW = 200000;

function fmt(n) {
  return Math.round(n).toLocaleString("en-US");
}

function tierClass(pct) {
  if (pct >= 90) return "danger";
  if (pct >= 70) return "warn";
  return "ok";
}

function showStatus(msg, durationMs = 2000) {
  const el = document.getElementById("status-msg");
  el.textContent = msg;
  el.style.opacity = "1";
  setTimeout(() => { el.style.opacity = "0"; }, durationMs);
}

function render(state) {
  const used = state.usedTokens || 0;
  const typing = state.typingTokens || 0;
  const total = used + typing;
  const pct = Math.min(100, (total / CONTEXT_WINDOW) * 100);
  const remaining = Math.max(0, CONTEXT_WINDOW - total);
  const tier = tierClass(pct);

  document.getElementById("not-on-claude").style.display = "none";
  document.getElementById("tracker-content").style.display = "";

  // URL badge
  const urlBadge = document.getElementById("tab-url");
  if (state.url) {
    try {
      const u = new URL(state.url);
      urlBadge.textContent = u.hostname + u.pathname.slice(0, 30);
    } catch (_) {
      urlBadge.textContent = state.url.slice(0, 40);
    }
  }

  // Progress bar
  const bar = document.getElementById("popup-bar");
  bar.style.width = pct.toFixed(2) + "%";
  bar.className = "bar-fill " + tier;

  document.getElementById("popup-used-label").textContent = fmt(used) + " used";
  document.getElementById("popup-pct").textContent = pct.toFixed(1) + "%";

  document.getElementById("popup-used").textContent = fmt(used);
  document.getElementById("popup-used").className = "stat-value " + tier;

  document.getElementById("popup-typing").textContent = typing > 0 ? "+" + fmt(typing) : "0";
  document.getElementById("popup-remaining").textContent = fmt(remaining);
  document.getElementById("popup-remaining").className = "stat-value " + tier;

  // Toggle state
  document.getElementById("toggle-enabled").checked = state.enabled !== false;
}

function loadState() {
  chrome.runtime.sendMessage({ type: "GET_TAB_STATE" }, (response) => {
    if (chrome.runtime.lastError || !response || response.error) {
      // Not on a claude.ai tab or content script not ready
      document.getElementById("not-on-claude").style.display = "";
      document.getElementById("tracker-content").style.display = "none";
      return;
    }

    if (!response.url || !response.url.includes("claude.ai")) {
      document.getElementById("not-on-claude").style.display = "";
      document.getElementById("tracker-content").style.display = "none";
      return;
    }

    render(response);
  });
}

// ─── Event Listeners ──────────────────────────────────────────────────────────

document.getElementById("toggle-enabled").addEventListener("change", (e) => {
  chrome.runtime.sendMessage({ type: "TOGGLE_ENABLED", value: e.target.checked }, () => {
    showStatus(e.target.checked ? "Widget enabled" : "Widget hidden");
  });
});

document.getElementById("btn-reset").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "RESET_TAB" }, () => {
    showStatus("Token count reset ✓");
    setTimeout(loadState, 300);
  });
});

// ─── Init ─────────────────────────────────────────────────────────────────────

loadState();

// Refresh every 2 seconds while popup is open
setInterval(loadState, 2000);