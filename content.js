// Listen for messages from the background script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'replaceText') {
    handleTextReplacement(request.text, request.language);
  } else if (request.action === 'showError') {
    alert(`AI Text Corrector Error:\n${request.message}`);
  }
});

// We keep track of any active tooltip
let currentTooltip = null;

// Function to handle the actual replacement process
async function handleTextReplacement(originalText, language) {
  const activeElement = document.activeElement;

  // Ensure we are in an input or textarea
  if (!activeElement ||
      (activeElement.tagName !== 'INPUT' && activeElement.tagName !== 'TEXTAREA' && !activeElement.isContentEditable)) {
    console.warn("AI Text Corrector: No active input/textarea found.");
    return;
  }

  // Save the selection before we lose focus
  const selectionStart = activeElement.selectionStart;
  const selectionEnd = activeElement.selectionEnd;
  
  // For contenteditable elements (like Gemini, ChatGPT, etc.)
  let savedRange = null;
  const sel = window.getSelection();
  if (sel.rangeCount > 0) {
    savedRange = sel.getRangeAt(0).cloneRange();
  }

  try {
    // Send message to background to process text via API
    chrome.runtime.sendMessage(
      { action: 'processText', text: originalText, language: language },
      (response) => {
        if (chrome.runtime.lastError) {
          console.error("Extension Error:", chrome.runtime.lastError.message);
          return;
        }

        if (response && response.success) {
          // Check user preference for preview and dark mode
          chrome.storage.local.get(['enablePreview', 'darkMode'], (result) => {
            if (result.enablePreview === false) {
              // Direct insertion
              insertTextAtCursor(activeElement, response.newText, selectionStart, selectionEnd, savedRange);
            } else {
              const isDark = result.darkMode === true || (result.darkMode === undefined && window.matchMedia('(prefers-color-scheme: dark)').matches);
              // Show fast inline UI
              showInlinePreview(activeElement, originalText, response.newText, selectionStart, selectionEnd, savedRange, isDark);
            }
          });
        } else if (response && response.error) {
          alert(`AI Text Corrector API Error:\n${response.error}`);
        }
      }
    );
  } catch (err) {
    console.error("AI Text Corrector Error:", err);
  }
}

// Function to insert text at the cursor/selection using document.execCommand
// This preserves the browser's native Undo (Ctrl+Z) history
function insertTextAtCursor(element, newText, start, end, savedRange) {
  element.focus();
  
  if (start !== undefined && end !== undefined && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA')) {
    element.selectionStart = start;
    element.selectionEnd = end;
  } else if (savedRange) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }

  // document.execCommand is deprecated but still the only reliable way to preserve Undo history
  const success = document.execCommand('insertText', false, newText);

  if (!success) {
    if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA') {
      const s = element.selectionStart;
      const e = element.selectionEnd;
      const text = element.value;

      element.value = text.slice(0, s) + newText + text.slice(e);

      // Move cursor after inserted text
      element.selectionStart = element.selectionEnd = s + newText.length;

      element.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
}

// Visual Diff generator (LCS Word-level) — DOM-based, no innerHTML (XSS-safe)
function generateWordDiff(oldStr, newStr, c) {
  if (!c) c = {
    insertBg: '#dcfce7', insertColor: '#166534', insertBorder: '#22c55e',
    deleteBg: '#fee2e2', deleteColor: '#991b1b',
  };

  const oldWords = oldStr.split(/(\s+)/);
  const newWords = newStr.split(/(\s+)/);

  const matrix = Array(oldWords.length + 1).fill(null).map(() => Array(newWords.length + 1).fill(0));
  for (let i = 1; i <= oldWords.length; i++) {
    for (let j = 1; j <= newWords.length; j++) {
      if (oldWords[i-1] === newWords[j-1]) {
        matrix[i][j] = matrix[i-1][j-1] + 1;
      } else {
        matrix[i][j] = Math.max(matrix[i-1][j], matrix[i][j-1]);
      }
    }
  }

  let i = oldWords.length;
  let j = newWords.length;
  const result = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldWords[i-1] === newWords[j-1]) {
      result.unshift({ type: 'equal', value: oldWords[i-1] });
      i--; j--;
    } else if (j > 0 && (i === 0 || matrix[i][j-1] >= matrix[i-1][j])) {
      result.unshift({ type: 'insert', value: newWords[j-1] });
      j--;
    } else if (i > 0 && (j === 0 || matrix[i][j-1] < matrix[i-1][j])) {
      result.unshift({ type: 'delete', value: oldWords[i-1] });
      i--;
    }
  }

  // Build DOM nodes safely — textContent prevents any HTML injection
  const fragment = document.createDocumentFragment();
  result.forEach(part => {
    if (part.type === 'insert') {
      const span = document.createElement('span');
      span.style.cssText = `background:${c.insertBg};color:${c.insertColor};border-bottom:2px solid ${c.insertBorder};border-radius:2px;`;
      span.textContent = part.value;
      fragment.appendChild(span);
    } else if (part.type === 'delete') {
      const del = document.createElement('del');
      del.style.cssText = `background:${c.deleteBg};color:${c.deleteColor};text-decoration:line-through;border-radius:2px;opacity:0.6;`;
      del.contentEditable = 'false';
      del.textContent = part.value;
      fragment.appendChild(del);
    } else {
      fragment.appendChild(document.createTextNode(part.value));
    }
  });
  return fragment;
}

// Show the interactive tooltip using Shadow DOM
function showInlinePreview(element, oldText, newText, start, end, savedRange, isDark = false) {
  if (currentTooltip) currentTooltip.remove();

  const rect = element.getBoundingClientRect();

  // Dark mode color palette
  const c = isDark ? {
    bg: '#1E293B',
    border: '#334155',
    shadow: '0 10px 15px -3px rgba(0,0,0,0.4), 0 4px 6px -2px rgba(0,0,0,0.3)',
    headerBg: '#0F172A',
    headerColor: '#CBD5E1',
    headerBorder: '#334155',
    mutedColor: '#64748B',
    editColor: '#E2E8F0',
    insertBg: '#064E3B',
    insertColor: '#A7F3D0',
    insertBorder: '#34D399',
    deleteBg: '#7F1D1D',
    deleteColor: '#FCA5A5',
  } : {
    bg: '#ffffff',
    border: '#e5e7eb',
    shadow: '0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -2px rgba(0,0,0,0.05)',
    headerBg: '#f9fafb',
    headerColor: '#4b5563',
    headerBorder: '#e5e7eb',
    mutedColor: '#9ca3af',
    editColor: '#111827',
    insertBg: '#dcfce7',
    insertColor: '#166534',
    insertBorder: '#22c55e',
    deleteBg: '#fee2e2',
    deleteColor: '#991b1b',
  };

  const host = document.createElement('div');
  host.style.position = 'absolute';
  host.style.zIndex = '2147483647';
  host.style.top = `${window.scrollY + rect.bottom + 5}px`;
  host.style.left = `${window.scrollX + rect.left}px`;
  host.style.fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  const shadow = host.attachShadow({ mode: 'open' });

  const container = document.createElement('div');
  container.style.background = c.bg;
  container.style.border = `1px solid ${c.border}`;
  container.style.borderRadius = '8px';
  container.style.boxShadow = c.shadow;
  container.style.width = '350px';
  container.style.display = 'flex';
  container.style.flexDirection = 'column';
  container.style.overflow = 'hidden';

  // Header — DOM-based, no innerHTML
  const header = document.createElement('div');
  header.style.background = c.headerBg;
  header.style.padding = '8px 12px';
  header.style.fontSize = '12px';
  header.style.fontWeight = '600';
  header.style.color = c.headerColor;
  header.style.borderBottom = `1px solid ${c.headerBorder}`;
  header.style.display = 'flex';
  header.style.justifyContent = 'space-between';

  const headerTitle = document.createElement('span');
  headerTitle.textContent = 'Gredit AI Preview (Edit mode)';

  const headerHint = document.createElement('span');
  headerHint.style.cssText = `font-size:10px;font-weight:normal;color:${c.mutedColor};`;
  const hintB = document.createElement('b');
  hintB.textContent = 'Tab';
  headerHint.append('Press ', hintB, ' to Accept');

  header.append(headerTitle, headerHint);

  // Editable box — DOM-based, no innerHTML
  const editBox = document.createElement('div');
  editBox.contentEditable = 'true';
  editBox.style.padding = '12px';
  editBox.style.fontSize = '14px';
  editBox.style.color = c.editColor;
  editBox.style.lineHeight = '1.5';
  editBox.style.maxHeight = '200px';
  editBox.style.overflowY = 'auto';
  editBox.style.whiteSpace = 'pre-wrap';
  editBox.style.outline = 'none';
  editBox.style.cursor = 'text';
  editBox.appendChild(generateWordDiff(oldText, newText, c));

  container.appendChild(header);
  container.appendChild(editBox);
  shadow.appendChild(container);

  document.body.appendChild(host);
  currentTooltip = host;

  setTimeout(() => {
    editBox.focus();
    // Move cursor to the end
    const range = document.createRange();
    range.selectNodeContents(editBox);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }, 10);

  editBox.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      
      // Before extracting text, we must remove the <del> elements so deleted text isn't included!
      editBox.querySelectorAll('del').forEach(el => el.remove());
      
      // Also, getting innerText of a contenteditable respects newlines.
      let finalText = editBox.innerText.replace(/\n$/, ''); // remove trailing newline sometimes added by contenteditable
      
      host.remove();
      currentTooltip = null;
      
      insertTextAtCursor(element, finalText, start, end, savedRange);
      saveFeedback(oldText, newText, finalText);
      
    } else if (e.key === 'Escape') {
      e.preventDefault();
      host.remove();
      currentTooltip = null;
      element.focus();
      
      // Restore original selection
      if (start !== undefined && end !== undefined && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA')) {
        element.selectionStart = start;
        element.selectionEnd = end;
      } else if (savedRange) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(savedRange);
      }
      
      saveFeedback(oldText, newText, oldText);
    }
  });

  const outsideClickListener = (e) => {
    if (!host.contains(e.target)) {
      host.remove();
      currentTooltip = null;
      document.removeEventListener('mousedown', outsideClickListener);
    }
  };
  document.addEventListener('mousedown', outsideClickListener);
}

// Save user feedback for active learning
function saveFeedback(original, proposed, finalized) {
  if (proposed === finalized) return; // No negative feedback

  chrome.storage.local.get(['userFeedbacks'], (data) => {
    let feedbacks = data.userFeedbacks || [];
    feedbacks.push({
      timestamp: Date.now(),
      original: original,
      proposed: proposed,
      finalized: finalized
    });
    if (feedbacks.length > 50) feedbacks.shift();
    chrome.storage.local.set({ userFeedbacks: feedbacks });
  });
}
