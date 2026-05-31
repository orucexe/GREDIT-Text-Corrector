document.addEventListener('DOMContentLoaded', () => {
  const apiKeyInput = document.getElementById('apiKey');
  const targetLangSelect = document.getElementById('targetLang');
  const enablePreviewCheckbox = document.getElementById('enablePreview');
  const academicModeCheckbox = document.getElementById('academicMode');
  const darkModeCheckbox = document.getElementById('darkMode');
  const saveBtn = document.getElementById('saveBtn');
  const statusDiv = document.getElementById('status');

  function applyTheme(dark) {
    document.documentElement.classList.toggle('dark', dark);
  }

  // Live toggle — apply immediately without saving
  darkModeCheckbox.addEventListener('change', () => {
    applyTheme(darkModeCheckbox.checked);
  });

  // Load saved settings
  chrome.storage.local.get(['apiKey', 'targetLang', 'groqApiKey', 'enablePreview', 'academicMode', 'darkMode'], (result) => {
    // Migrate old settings
    if (!result.apiKey && result.groqApiKey) {
      result.apiKey = result.groqApiKey;
      chrome.storage.local.set({ apiKey: result.groqApiKey });
    }

    if (result.apiKey) apiKeyInput.value = result.apiKey;
    if (result.targetLang) targetLangSelect.value = result.targetLang;

    // Default to true if not set
    if (result.enablePreview !== undefined) {
      enablePreviewCheckbox.checked = result.enablePreview;
    } else {
      enablePreviewCheckbox.checked = true;
    }

    // Default to false if not set
    if (result.academicMode !== undefined) {
      academicModeCheckbox.checked = result.academicMode;
    }

    // Dark mode: default to system preference if not set
    if (result.darkMode !== undefined) {
      darkModeCheckbox.checked = result.darkMode;
    } else {
      darkModeCheckbox.checked = window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    applyTheme(darkModeCheckbox.checked);
  });

  // Save settings on button click
  saveBtn.addEventListener('click', () => {
    const apiKey = apiKeyInput.value.trim();
    const targetLang = targetLangSelect.value;
    const enablePreview = enablePreviewCheckbox.checked;
    const academicMode = academicModeCheckbox.checked;
    const darkMode = darkModeCheckbox.checked;

    chrome.storage.local.set({ apiKey, targetLang, enablePreview, academicMode, darkMode }, () => {
      statusDiv.style.opacity = '1';
      setTimeout(() => {
        statusDiv.style.opacity = '0';
      }, 2000);
    });
  });
});