/**
 * Claude Token Tracker — Tokenizer
 * Approximates token counts using character-based heuristics.
 * Claude uses a BPE tokenizer similar to GPT; 1 token ≈ 4 chars for English prose,
 * ~2.8 chars for code (denser vocabulary, more symbols).
 */

(function (global) {
  "use strict";

  const CHARS_PER_TOKEN_PROSE = 4;
  const CHARS_PER_TOKEN_CODE = 2.8;
  const CONTEXT_WINDOW = 200000;

  // Overhead Constants (Estimated for Claude)
  const SYSTEM_PROMPT_OVERHEAD = 300;
  const MESSAGE_OVERHEAD = 8;
  const ATTACHMENT_OVERHEAD = 150;

  /**
   * Detects if a string is predominantly code.
   */
  function looksLikeCode(text) {
    if (!text || text.length < 20) return false;
    const codeIndicators = [
      /[{};]\s*\n/,          
      /^\s{2,}[a-zA-Z]/m,   
      /def |function |class |import |return |const |let |var /,
      /=>/,                   
      /\(\)\s*{/,            
      /\/\/.+/,              
      /\/\*[\s\S]*?\*\//,   
    ];
    let matches = 0;
    for (const re of codeIndicators) {
       if (re.test(text)) matches++;
    }
    return matches >= 2;
  }

  /**
   * Count tokens for raw text (e.g. from the input textarea).
   * Parses markdown code blocks (```) to apply code token density.
   */
  function countTextTokens(text) {
    if (!text || text.trim().length === 0) return 0;
    
    let codeChars = 0;
    let proseChars = 0;
    
    const fenceRe = /```[\s\S]*?```/g;
    let lastIndex = 0;
    let match;

    while ((match = fenceRe.exec(text)) !== null) {
      if (match.index > lastIndex) {
        proseChars += (match.index - lastIndex);
      }
      codeChars += match[0].length;
      lastIndex = fenceRe.lastIndex;
    }

    if (lastIndex < text.length) {
      const remaining = text.slice(lastIndex);
      if (looksLikeCode(remaining)) {
        codeChars += remaining.length;
      } else {
        proseChars += remaining.length;
      }
    }

    return Math.ceil(codeChars / CHARS_PER_TOKEN_CODE) + Math.ceil(proseChars / CHARS_PER_TOKEN_PROSE);
  }

  /**
   * Count tokens for a DOM element (rendered message).
   * Extracts <pre> and <code> blocks explicitly for code tracking.
   * Also estimates tokens for images and file attachments.
   */
  function countElementTokens(el) {
    if (!el) return 0;
    const clone = el.cloneNode(true);
    
    // Remove unwanted UI overhead elements
    clone.querySelectorAll("script, style, svg, button, [aria-hidden='true'], .copy-button, [data-line-number]").forEach(e => e.remove());
    
    let codeChars = 0;
    // Find rendered code blocks
    clone.querySelectorAll("pre, code, .code-block, [data-code]").forEach(codeNode => {
      codeChars += (codeNode.innerText || codeNode.textContent || "").length;
      // Remove them so they aren't counted twice in the prose step
      codeNode.remove();
    });
    
    // Remaining text is considered prose
    let proseChars = (clone.innerText || clone.textContent || "").trim().length;
    
    // Count images and attachments
    let imageCount = clone.querySelectorAll("img").length;
    let fileCount = clone.querySelectorAll("[class*='file-attachment'], [class*='Attachment']").length;

    let tokens = 0;
    tokens += Math.ceil(codeChars / CHARS_PER_TOKEN_CODE);
    tokens += Math.ceil(proseChars / CHARS_PER_TOKEN_PROSE);
    tokens += (imageCount * ATTACHMENT_OVERHEAD);
    tokens += (fileCount * ATTACHMENT_OVERHEAD);

    return tokens;
  }

  /**
   * Main token counter: accepts either raw text string or a DOM Element.
   * @param {string|Element} input
   */
  function countTokens(input) {
    if (typeof input === "string") {
      return countTextTokens(input);
    } else if (input instanceof Node) {
      // Add per-message overhead for elements that represent a turn
      return countElementTokens(input) + MESSAGE_OVERHEAD;
    }
    return 0;
  }

  function getContextWindow() {
    return CONTEXT_WINDOW;
  }

  function formatTokens(n) {
    return Math.round(n).toLocaleString("en-US");
  }

  global.ClaudeTokenizer = {
    countTokens,
    countElementTokens,
    getContextWindow,
    formatTokens,
    CONTEXT_WINDOW,
    SYSTEM_PROMPT_OVERHEAD
  };
})(typeof globalThis !== "undefined" ? globalThis : window);