document.addEventListener('DOMContentLoaded', () => {
  const solveBtn = document.getElementById('solveBtn');
  const solveBtnText = document.getElementById('solveBtnText');
  const optionsBtn = document.getElementById('optionsBtn');
  const bannerSettingsBtn = document.getElementById('bannerSettingsBtn');
  const apiKeyBanner = document.getElementById('apiKeyBanner');
  const inlineAlert = document.getElementById('inlineAlert');
  const inlineAlertText = document.getElementById('inlineAlertText');
  const inlineAlertClose = document.getElementById('inlineAlertClose');
  const historyList = document.getElementById('historyList');
  const historyCount = document.getElementById('historyCount');
  const historyCaption = document.getElementById('historyCaption');
  const activationToggle = document.getElementById('activationToggle');
  const statusPill = document.getElementById('statusPill');
  const statusLabel = document.getElementById('statusLabel');
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');
  const clearConfirmGroup = document.getElementById('clearConfirmGroup');
  const confirmClearBtn = document.getElementById('confirmClearBtn');
  const cancelClearBtn = document.getElementById('cancelClearBtn');
  const shortcutKbd = document.getElementById('shortcutKbd');

  // Platform-accurate shortcut hint
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  shortcutKbd.textContent = isMac ? 'Cmd + Shift + Q' : 'Ctrl + Shift + Q';

  function showAlert(message) {
    inlineAlertText.textContent = message;
    inlineAlert.classList.remove('hidden');
  }

  function hideAlert() {
    inlineAlert.classList.add('hidden');
  }

  inlineAlertClose.addEventListener('click', hideAlert);

  function updateActivationUI(isActive) {
    activationToggle.checked = isActive;
    solveBtn.disabled = !isActive;
    solveBtnText.textContent = isActive ? 'Solve Question on Page' : 'Extension Paused';
    statusPill.classList.toggle('paused', !isActive);
    statusLabel.textContent = isActive ? 'Active' : 'Paused';
  }

  // Load activation state
  chrome.storage.local.get({ isActive: true }, (res) => {
    if (chrome.runtime.lastError) return;
    updateActivationUI(res.isActive);
  });

  // Check if user has configured at least one API key
  chrome.storage.sync.get(['geminiApiKey', 'grokApiKey'], (items) => {
    if (chrome.runtime.lastError) return;
    const hasGemini = Boolean(items?.geminiApiKey && items.geminiApiKey.trim());
    const hasGroq = Boolean(items?.grokApiKey && items.grokApiKey.trim());
    apiKeyBanner.classList.toggle('hidden', hasGemini || hasGroq);
  });

  activationToggle.addEventListener('change', (e) => {
    const isActive = e.target.checked;
    chrome.storage.local.set({ isActive });
    updateActivationUI(isActive);
  });

  function renderOnboarding() {
    historyList.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'onboarding';

    const title = document.createElement('p');
    title.className = 'onboarding-title';
    title.textContent = 'Quick start guide';
    wrap.appendChild(title);

    const steps = [
      'Keep the switch Active at the top.',
      'Open Settings below and add your free Gemini or Groq API key.',
      'Refresh your quiz tab once after saving your key.',
      `Press ${isMac ? 'Cmd+Shift+Q' : 'Ctrl+Shift+Q'} or click Solve Question on Page.`
    ];

    steps.forEach((text, index) => {
      const row = document.createElement('div');
      row.className = 'onboarding-step';

      const num = document.createElement('span');
      num.className = 'step-num';
      num.textContent = String(index + 1);

      const desc = document.createElement('span');
      desc.textContent = text;

      row.appendChild(num);
      row.appendChild(desc);
      wrap.appendChild(row);
    });

    historyList.appendChild(wrap);
  }

  function renderHistory(hist) {
    const items = Array.isArray(hist) ? hist : [];
    const hasItems = items.length > 0;

    clearHistoryBtn.classList.toggle('hidden', !hasItems);
    clearConfirmGroup.classList.add('hidden');
    historyCount.classList.toggle('hidden', !hasItems);
    historyCount.textContent = String(items.length);
    historyCaption.classList.toggle('hidden', !hasItems);

    if (!hasItems) {
      renderOnboarding();
      return;
    }

    historyList.innerHTML = '';
    items.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'history-item';

      const top = document.createElement('div');
      top.className = 'history-item-top';

      const meta = document.createElement('div');
      meta.className = 'history-meta';

      if (item.qNumber) {
        const qPill = document.createElement('span');
        qPill.className = 'q-pill';
        qPill.textContent = `Q${item.qNumber}`;
        meta.appendChild(qPill);
      }

      const timeEl = document.createElement('span');
      timeEl.textContent = item.time ? new Date(item.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      meta.appendChild(timeEl);

      const ans = document.createElement('span');
      ans.className = 'answer-badge';
      ans.textContent = `Option ${item.answer || '?'}`;

      top.appendChild(meta);
      top.appendChild(ans);

      const questionEl = document.createElement('div');
      questionEl.className = 'history-question';
      const displayTitle = item.title || String(item.question || '').replace(/^Q\d+\s*-\s*/i, '') || 'Solved Question';
      questionEl.textContent = displayTitle;

      card.appendChild(top);
      card.appendChild(questionEl);

      if (item.justification) {
        const details = document.createElement('div');
        details.className = 'history-details hidden';

        const detailsMeta = document.createElement('div');
        detailsMeta.className = 'history-details-meta';
        const confPart = typeof item.confidence === 'number' ? `${item.confidence}% confidence` : '';
        const modelPart = item.modelUsed || '';
        detailsMeta.textContent = [confPart, modelPart].filter(Boolean).join(' • ');

        const justificationText = document.createElement('div');
        justificationText.textContent = item.justification;

        if (detailsMeta.textContent) details.appendChild(detailsMeta);
        details.appendChild(justificationText);
        card.appendChild(details);

        card.addEventListener('click', () => {
          details.classList.toggle('hidden');
        });
      }

      historyList.appendChild(card);
    });
  }

  chrome.storage.local.get({ history: [] }, (res) => {
    if (chrome.runtime.lastError) return;
    renderHistory(res.history);
  });

  // Two-step inline clear confirmation
  clearHistoryBtn.addEventListener('click', () => {
    clearHistoryBtn.classList.add('hidden');
    clearConfirmGroup.classList.remove('hidden');
  });

  cancelClearBtn.addEventListener('click', () => {
    clearConfirmGroup.classList.add('hidden');
    clearHistoryBtn.classList.remove('hidden');
  });

  confirmClearBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'CLEAR_HISTORY' }, () => {
      if (chrome.runtime.lastError) {
        chrome.storage.local.set({ history: [], sessionCounter: 1 }, () => renderHistory([]));
        return;
      }
      renderHistory([]);
    });
  });

  // Trigger Solve on Active Tab
  solveBtn.addEventListener('click', () => {
    hideAlert();
    solveBtn.disabled = true;
    solveBtnText.textContent = 'Starting solver...';

    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      const tab = tabs?.[0];
      if (!tab || !tab.id) {
        updateActivationUI(activationToggle.checked);
        showAlert('No active browser tab found.');
        return;
      }

      if (!/^(https?|file):\/\//i.test(tab.url || '')) {
        updateActivationUI(activationToggle.checked);
        showAlert('Cannot run on browser system pages. Switch to your quiz or exam tab first.');
        return;
      }

      const trySendMessage = () => new Promise((resolve, reject) => {
        chrome.tabs.sendMessage(tab.id, { action: 'TRIGGER_SOLVE' }, (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(response);
          }
        });
      });

      try {
        await trySendMessage();
        window.close();
      } catch (_) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content/content.js']
          });
          await new Promise(r => setTimeout(r, 200));
          await trySendMessage();
          window.close();
        } catch (_) {
          updateActivationUI(activationToggle.checked);
          showAlert('This page blocked extension access. Refresh the tab or open a standard quiz page.');
        }
      }
    });
  });

  function openOptions() {
    chrome.runtime.openOptionsPage();
  }

  optionsBtn.addEventListener('click', openOptions);
  bannerSettingsBtn.addEventListener('click', openOptions);
});
