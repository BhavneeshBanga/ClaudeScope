/**
 * Claude Token Tracker — Background Service Worker
 * Intercepts Claude API responses to extract real token usage when available.
 */

"use strict";

// ─── WebRequest Listener ─────────────────────────────────────────────────────
// Try to intercept streaming API responses for token metadata.
// Claude's streaming API may include usage info in the final event.

chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (!details.url.includes("claude.ai")) return;

    // We can only read headers via webRequest MV3 (not body without a service worker fetch proxy).
    // Check response headers for any x-token-usage or similar hints.
    const headers = details.responseHeaders || [];
    let inputTokens = null;

    for (const header of headers) {
      const name = header.name.toLowerCase();
      if (name === "x-input-tokens" || name === "x-token-count" || name === "anthropic-token-count") {
        const val = parseInt(header.value, 10);
        if (!isNaN(val)) inputTokens = val;
      }
    }

    if (inputTokens !== null) {
      // Forward real token data to the content script on that tab
      chrome.tabs.sendMessage(details.tabId, {
        type: "TOKEN_DATA",
        inputTokens,
        url: details.url,
      }).catch(() => {}); // tab may not have content script yet
    }
  },
  { urls: ["https://claude.ai/*"] },
  ["responseHeaders"]
);

// ─── Tab State Store ──────────────────────────────────────────────────────────

const tabState = {};

chrome.tabs.onRemoved.addListener((tabId) => {
  delete tabState[tabId];
});

// ─── Message Handling ─────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;

  if (msg.type === "STORE_STATE" && tabId) {
    tabState[tabId] = msg.state;
    sendResponse({ ok: true });
  } else if (msg.type === "GET_TAB_STATE") {
    // Popup requests state for the active tab
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs[0];
      if (!activeTab) {
        sendResponse({ error: "No active tab" });
        return;
      }
      // Ask the content script directly
      chrome.tabs.sendMessage(activeTab.id, { type: "GET_STATE" }, (response) => {
        if (chrome.runtime.lastError) {
          sendResponse({ error: chrome.runtime.lastError.message, tabId: activeTab.id });
        } else {
          sendResponse({ ...response, tabId: activeTab.id, tabUrl: activeTab.url });
        }
      });
    });
    return true; // async
  } else if (msg.type === "TOGGLE_ENABLED") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs[0];
      if (!activeTab) { sendResponse({ error: "No active tab" }); return; }
      chrome.tabs.sendMessage(activeTab.id, { type: "SET_ENABLED", value: msg.value }, (r) => {
        sendResponse(r || { ok: true });
      });
    });
    return true;
  } else if (msg.type === "RESET_TAB") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs[0];
      if (!activeTab) { sendResponse({ error: "No active tab" }); return; }
      chrome.tabs.sendMessage(activeTab.id, { type: "RESET" }, (r) => {
        sendResponse(r || { ok: true });
      });
    });
    return true;
  }

  return true;
});

// ─── Install / Update ─────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") {
    chrome.storage.local.set({ ctt_enabled: true });
    // Open claude.ai in a new tab on install
    chrome.tabs.create({ url: "https://claude.ai" });
  }
});