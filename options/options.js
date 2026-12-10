document.addEventListener('DOMContentLoaded', () => {
  const geminiApiKeyEl = document.getElementById('geminiApiKey');
  const grokApiKeyEl = document.getElementById('grokApiKey');
  const stealthModeEl = document.getElementById('stealthMode');
  const autoSolveEl = document.getElementById('autoSolve');
  const unlockCopyEl = document.getElementById('unlockCopy');
  const saveBtn = document.getElementById('saveBtn');
  const clearCacheBtn = document.getElementById('clearCacheBtn');
  const statusMessage = document.getElementById('statusMessage');
  const testGeminiBtn = document.getElementById('testGeminiBtn');
  const testGroqBtn = document.getElementById('testGroqBtn');
  const geminiTestStatus = document.getElementById('geminiTestStatus');
  const groqTestStatus = document.getElementById('groqTestStatus');

  let statusTimer = null;

  function showBannerStatus(text) {
    statusMessage.textContent = text;
    statusMessage.classList.remove('hidden');
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMessage.classList.add('hidden');
    }, 2800);
  }

  // Load saved settings
  chrome.storage.sync.get(
    ['geminiApiKey', 'grokApiKey', 'stealthMode', 'autoSolve', 'unlockCopy'],
    (items) => {
      if (chrome.runtime.lastError || !items) return;
      if (items.geminiApiKey) geminiApiKeyEl.value = items.geminiApiKey;
      if (items.grokApiKey) grokApiKeyEl.value = items.grokApiKey;
      stealthModeEl.checked = items.stealthMode !== false; // default true
      autoSolveEl.checked = items.autoSolve === true; // default false
      unlockCopyEl.checked = items.unlockCopy !== false; // default true
    }
  );

  // Show/hide API key toggles
  document.querySelectorAll('.eye-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-target');
      const input = document.getElementById(targetId);
      if (!input) return;
      input.type = input.type === 'password' ? 'text' : 'password';
    });
  });

  // Verify API keys against provider endpoint via background worker
  function verifyKey(provider, inputEl, buttonEl, statusEl) {
    const apiKey = inputEl.value.trim();
    statusEl.classList.remove('hidden', 'ok', 'err');

    if (!apiKey) {
      statusEl.textContent = 'Enter an API key first.';
      statusEl.classList.add('err');
      return;
    }

    buttonEl.disabled = true;
    buttonEl.textContent = 'Checking...';

    chrome.runtime.sendMessage({ action: 'TEST_API_KEY', provider, apiKey }, (res) => {
      buttonEl.disabled = false;
      buttonEl.textContent = 'Verify';

      if (chrome.runtime.lastError) {
        statusEl.textContent = 'Could not reach extension service worker.';
        statusEl.classList.add('err');
        return;
      }

      if (res && res.success) {
        statusEl.textContent = res.message;
        statusEl.classList.add('ok');
      } else {
        statusEl.textContent = res?.error || 'Key verification failed.';
        statusEl.classList.add('err');
      }
    });
  }

  testGeminiBtn.addEventListener('click', () => {
    verifyKey('gemini', geminiApiKeyEl, testGeminiBtn, geminiTestStatus);
  });

  testGroqBtn.addEventListener('click', () => {
    verifyKey('groq', grokApiKeyEl, testGroqBtn, groqTestStatus);
  });

  // Save settings
  saveBtn.addEventListener('click', () => {
    const geminiApiKey = geminiApiKeyEl.value.trim();
    const grokApiKey = grokApiKeyEl.value.trim();

    chrome.storage.sync.set({
      geminiApiKey,
      grokApiKey,
      stealthMode: stealthModeEl.checked,
      autoSolve: autoSolveEl.checked,
      unlockCopy: unlockCopyEl.checked
    }, () => {
      if (chrome.runtime.lastError) {
        showBannerStatus('Failed to save settings.');
        return;
      }
      showBannerStatus('Settings saved successfully');
    });
  });

  // Clear cached answers & history
  clearCacheBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'CLEAR_HISTORY' }, () => {
      showBannerStatus('History and answer cache cleared');
    });
  });
});
