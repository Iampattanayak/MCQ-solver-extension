// Content Script for MCQ Solver AI

if (typeof window.mcqSolverInitialized === 'undefined') {
  window.mcqSolverInitialized = true;

  const HOST_ID = 'mcq-solver-host';
  const UNLOCK_STYLE_ID = 'mcq-solver-unlock-style';

  let lastPayload = null;
  let savedPopupPos = null; // { left, top } preserved across solves in this tab
  let uiAbortController = null;
  let bypassAbortController = null;

  // ------------------------------------------------------------------
  // Extension Context & Lifecycle Guards
  // ------------------------------------------------------------------

  function isContextValid() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function removeAllInjectedUI() {
    if (uiAbortController) {
      uiAbortController.abort();
      uiAbortController = null;
    }
    const host = document.getElementById(HOST_ID);
    if (host) host.remove();
  }

  function getOrCreateHostShadow() {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.style.cssText = 'all:initial; position:fixed; top:0; left:0; width:0; height:0; z-index:2147483647;';
      (document.body || document.documentElement).appendChild(host);
    }
    if (!host.shadowRoot) {
      host.attachShadow({ mode: 'open' });
    }
    return host.shadowRoot;
  }

  // ------------------------------------------------------------------
  // Safe Copy / Selection & Tab-Visibility Guard
  // ------------------------------------------------------------------

  function enableAntiCheatBypass() {
    if (bypassAbortController) return;
    bypassAbortController = new AbortController();
    const { signal } = bypassAbortController;

    // Unlock copy, cut, paste, contextmenu, and selection without breaking keyboard typing
    const stopPageBlock = (e) => {
      // Do not interfere with our own Shadow DOM UI
      if (e.target && e.target.id === HOST_ID) return;
      e.stopPropagation();
    };

    ['contextmenu', 'copy', 'cut', 'paste', 'selectstart'].forEach((evt) => {
      document.addEventListener(evt, stopPageBlock, { capture: true, signal });
    });

    // Block tab-switch / window-blur telemetry only on window/document, never on form inputs
    document.addEventListener('visibilitychange', (e) => {
      e.stopPropagation();
    }, { capture: true, signal });

    window.addEventListener('blur', (e) => {
      if (e.target === window || e.target === document) {
        e.stopPropagation();
      }
    }, { capture: true, signal });

    if (!document.getElementById(UNLOCK_STYLE_ID)) {
      const style = document.createElement('style');
      style.id = UNLOCK_STYLE_ID;
      style.textContent = `
        * {
          user-select: text !important;
          -webkit-user-select: text !important;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    }
  }

  function disableAntiCheatBypass() {
    if (bypassAbortController) {
      bypassAbortController.abort();
      bypassAbortController = null;
    }
    const style = document.getElementById(UNLOCK_STYLE_ID);
    if (style) style.remove();
  }

  function syncStateAndSettings() {
    if (!isContextValid()) return;
    chrome.storage.local.get({ isActive: true }, (localRes) => {
      if (chrome.runtime.lastError || !localRes) return;
      if (!localRes.isActive) {
        disableAntiCheatBypass();
        removeAllInjectedUI();
        return;
      }

      chrome.storage.sync.get({ unlockCopy: true, autoSolve: false }, (syncRes) => {
        if (chrome.runtime.lastError || !syncRes) return;
        if (syncRes.unlockCopy !== false) {
          enableAntiCheatBypass();
        } else {
          disableAntiCheatBypass();
        }

        if (syncRes.autoSolve) {
          setTimeout(() => {
            if (!isContextValid()) return;
            if (parseDOMForMCQ()) {
              extractAndSolve(false, true, null);
            }
          }, 1500);
        }
      });
    });
  }

  syncStateAndSettings();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.isActive) {
      if (changes.isActive.newValue === false) {
        disableAntiCheatBypass();
        removeAllInjectedUI();
      } else {
        syncStateAndSettings();
      }
    }
    if (area === 'sync' && changes.unlockCopy) {
      if (changes.unlockCopy.newValue === false) {
        disableAntiCheatBypass();
      } else {
        chrome.storage.local.get({ isActive: true }, (res) => {
          if (res && res.isActive) enableAntiCheatBypass();
        });
      }
    }
  });

  // ------------------------------------------------------------------
  // Messaging Listener
  // ------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request && request.action === 'TRIGGER_SOLVE') {
      if (!isContextValid()) {
        sendResponse({ success: false });
        return false;
      }
      chrome.storage.local.get({ isActive: true }, (res) => {
        if (chrome.runtime.lastError || !res.isActive) {
          sendResponse({ success: false });
          return;
        }
        extractAndSolve(false, false, request.screenshot || null);
        sendResponse({ success: true });
      });
      return true;
    }
    return false;
  });

  // ------------------------------------------------------------------
  // Question Extraction & Capture
  // ------------------------------------------------------------------

  function parseDOMForMCQ() {
    // 1. Common explicit question/option containers
    const questionEl = document.querySelector('.question, .qtext, .QuestionText, .que .qtext');
    const optionsEl = document.querySelector('.options, .answers, .mcq-options, .que .answer');
    if (questionEl && questionEl.innerText && questionEl.innerText.trim().length > 5) {
      const qText = questionEl.innerText.trim();
      const optText = optionsEl?.innerText ? optionsEl.innerText.trim() : '';
      return (optText ? `${qText}\n\n${optText}` : qText).slice(0, 6000);
    }

    // 2. Google Forms / ARIA radiogroup containers
    const ariaGroup = document.querySelector('[role="radiogroup"], .Qr7Oae');
    if (ariaGroup) {
      const container = ariaGroup.closest('[role="listitem"]') || ariaGroup.parentElement;
      if (container && container.innerText && container.innerText.trim().length > 10) {
        return container.innerText.replace(/\n+/g, '\n').trim().slice(0, 6000);
      }
    }

    // 3. Fallback: radio/checkbox input groups
    const inputs = document.querySelectorAll('input[type="radio"], input[type="checkbox"]');
    if (inputs.length > 0) {
      const first = inputs[0];
      const container = first.closest('fieldset')
        || first.closest('form')
        || first.parentElement?.parentElement?.parentElement
        || first.parentElement?.parentElement;

      if (container) {
        const clone = container.cloneNode(true);
        clone.querySelectorAll('.warning-banner, .alert, .navigation, .nav-btn, button, header, nav')
          .forEach(el => el.remove());
        const cleaned = clone.innerText ? clone.innerText.replace(/\n+/g, '\n').trim() : '';
        if (cleaned.length > 8) {
          return cleaned.slice(0, 6000);
        }
      }
    }

    return null;
  }

  function captureScreenshot() {
    if (!isContextValid()) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ action: 'CAPTURE_SCREENSHOT' }, (response) => {
          if (chrome.runtime.lastError || !response?.dataUrl) {
            resolve(null);
            return;
          }
          resolve({ image: response.dataUrl });
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function extractAndSolve(forceRecheck = false, silentIfFail = false, providedScreenshot = null) {
    if (!isContextValid()) {
      showNoticeModal({
        title: 'Page Refresh Needed',
        message: 'MCQ Solver AI was updated. Please refresh this tab (F5) to continue.',
        isError: true
      });
      return;
    }

    const syncStorage = await new Promise((resolve) => {
      chrome.storage.sync.get({ disclaimerShown: false, stealthMode: true }, (res) => {
        resolve(chrome.runtime.lastError ? { disclaimerShown: false, stealthMode: true } : res);
      });
    });

    if (!syncStorage.disclaimerShown) {
      const agreed = await showDisclaimerCard();
      if (!agreed) return;
      chrome.storage.sync.set({ disclaimerShown: true });
    }

    showLoadingIndicator(syncStorage.stealthMode);

    const selectedText = window.getSelection()?.toString().trim() || '';
    let domText = null;
    if (selectedText.length > 10) {
      domText = selectedText.slice(0, 6000);
    } else {
      domText = parseDOMForMCQ();
    }

    let screenshotData = providedScreenshot || null;
    if (!screenshotData) {
      const shot = await captureScreenshot();
      screenshotData = shot ? shot.image : null;
    }

    const pageTitle = (document.title || 'MCQ').substring(0, 50);
    const pageUrl = window.location.href;
    let payload = null;

    if (domText && screenshotData) {
      payload = { text: domText, image: screenshotData, type: 'multimodal', pageTitle, pageUrl };
    } else if (domText) {
      payload = { text: domText, type: 'text', pageTitle, pageUrl };
    } else if (screenshotData) {
      payload = { image: screenshotData, type: 'image', pageTitle, pageUrl };
    }

    if (!payload) {
      removeAllInjectedUI();
      if (!silentIfFail) {
        showNoticeModal({
          title: 'No Question Detected',
          message: 'Highlight the question and options on the page, then trigger MCQ Solver AI again.',
          isError: true
        });
      }
      return;
    }

    lastPayload = payload;
    await processPayload(payload, syncStorage.stealthMode, forceRecheck);
  }

  async function processPayload(payload, isStealth, forceRecheck) {
    if (!isContextValid()) {
      showNoticeModal({
        title: 'Extension Updated',
        message: 'Please refresh this page (F5) to reconnect MCQ Solver AI.',
        isError: true
      });
      return;
    }

    showLoadingIndicator(isStealth);

    try {
      chrome.runtime.sendMessage(
        { action: 'PROCESS_QUESTION', payload, forceRecheck },
        (response) => {
          if (chrome.runtime.lastError) {
            removeAllInjectedUI();
            showNoticeModal({
              title: 'Connection Lost',
              message: 'Please refresh this page and try again.',
              isError: true
            });
            return;
          }

          if (response && response.success) {
            showAnswerPopup(response.data, isStealth, Boolean(response.cached));
          } else {
            removeAllInjectedUI();
            const errMsg = response?.error || 'Could not solve this question.';
            const needsSettings = /api key/i.test(errMsg);
            showNoticeModal({
              title: needsSettings ? 'API Key Required' : 'Solver Error',
              message: errMsg,
              isError: true,
              showSettings: needsSettings,
              allowRetry: !needsSettings && Boolean(lastPayload),
              isStealth
            });
          }
        }
      );
    } catch (_) {
      removeAllInjectedUI();
      showNoticeModal({
        title: 'Extension Reloaded',
        message: 'Please refresh this page to continue.',
        isError: true
      });
    }
  }

  // ------------------------------------------------------------------
  // Shared Shadow DOM Styles
  // ------------------------------------------------------------------

  const BASE_SHADOW_STYLES = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", system-ui, sans-serif;
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    @keyframes mcq-spin {
      from { transform: rotate(0deg); }
      to   { transform: rotate(360deg); }
    }
    @keyframes mcq-pulse {
      0%, 100% { transform: scale(1); opacity: 0.85; }
      50%      { transform: scale(1.08); opacity: 0.55; }
    }
    @keyframes mcq-fade-in {
      from { opacity: 0; transform: translateY(6px) scale(0.98); }
      to   { opacity: 1; transform: translateY(0) scale(1); }
    }
    .mcq-card {
      position: fixed;
      width: 332px;
      background: rgba(255, 255, 255, 0.97);
      backdrop-filter: blur(14px);
      border: 1px solid rgba(226, 232, 240, 0.95);
      border-radius: 16px;
      box-shadow: 0 18px 40px -12px rgba(15, 23, 42, 0.22), 0 0 0 1px rgba(15, 23, 42, 0.04);
      color: #0f172a;
      overflow: hidden;
      animation: mcq-fade-in 0.18s ease-out;
      transition: opacity 0.2s ease, background-color 0.2s ease;
    }
    .mcq-card.stealth {
      width: 264px;
      opacity: 0.36;
      background: rgba(255, 255, 255, 0.72);
    }
    .mcq-card.stealth:hover {
      opacity: 1;
      background: rgba(255, 255, 255, 0.97);
    }
    .mcq-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      background: linear-gradient(180deg, #f8fafc 0%, #ffffff 100%);
      border-bottom: 1px solid #f1f5f9;
      cursor: grab;
      user-select: none;
    }
    .mcq-header:active {
      cursor: grabbing;
    }
    .mcq-brand {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .mcq-brand img {
      width: 20px;
      height: 20px;
      object-fit: contain;
      flex-shrink: 0;
    }
    .mcq-brand-title {
      font-size: 12.5px;
      font-weight: 700;
      color: #1e293b;
      letter-spacing: -0.2px;
      white-space: nowrap;
    }
    .mcq-cached-tag {
      font-size: 10px;
      font-weight: 600;
      color: #2563eb;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      padding: 1px 6px;
      border-radius: 999px;
    }
    .mcq-win-btns {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .mcq-icon-btn {
      width: 26px;
      height: 26px;
      border: none;
      background: transparent;
      color: #64748b;
      border-radius: 7px;
      cursor: pointer;
      font-size: 16px;
      line-height: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .mcq-icon-btn:hover {
      background: #e2e8f0;
      color: #0f172a;
    }
    .mcq-body {
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .mcq-answer-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 12px;
      text-align: center;
    }
    .mcq-answer-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .mcq-answer-text {
      font-size: 22px;
      font-weight: 800;
      letter-spacing: -0.4px;
      color: #0f172a;
    }
    .mcq-qnum {
      font-size: 11px;
      font-weight: 700;
      color: #475569;
      background: #e2e8f0;
      padding: 2px 7px;
      border-radius: 6px;
    }
    .mcq-meta-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      margin-top: 8px;
      flex-wrap: wrap;
    }
    .mcq-conf-pill {
      font-size: 11px;
      font-weight: 700;
      padding: 3px 9px;
      border-radius: 999px;
    }
    .mcq-recheck-btn {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      color: #475569;
      padding: 3px 9px;
      border-radius: 999px;
      font-family: inherit;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .mcq-recheck-btn:hover {
      border-color: #94a3b8;
      color: #0f172a;
      background: #f1f5f9;
    }
    .mcq-primary-btn {
      width: 100%;
      padding: 9px 12px;
      border: none;
      border-radius: 10px;
      background: linear-gradient(135deg, #0ea5e9 0%, #2563eb 52%, #6366f1 100%);
      color: #ffffff;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.22);
      transition: transform 0.15s ease, filter 0.15s ease;
    }
    .mcq-primary-btn:hover {
      transform: translateY(-1px);
      filter: brightness(1.05);
    }
    .mcq-secondary-btn {
      width: 100%;
      padding: 8px 12px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      background: #ffffff;
      color: #334155;
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .mcq-secondary-btn:hover {
      background: #f8fafc;
    }
    .mcq-details {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      background: #ffffff;
      overflow: hidden;
    }
    .mcq-details summary {
      padding: 8px 10px;
      font-size: 12px;
      font-weight: 600;
      color: #2563eb;
      cursor: pointer;
      user-select: none;
      list-style: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .mcq-details summary::-webkit-details-marker {
      display: none;
    }
    .mcq-details summary::after {
      content: '+';
      font-size: 14px;
      font-weight: 700;
      color: #64748b;
    }
    .mcq-details[open] summary::after {
      content: '−';
    }
    .mcq-details-body {
      padding: 0 10px 10px;
      border-top: 1px solid #f1f5f9;
      font-size: 12px;
      line-height: 1.5;
      color: #334155;
      max-height: 150px;
      overflow-y: auto;
    }
    .mcq-caution {
      font-size: 11px;
      font-weight: 600;
      padding: 6px 8px;
      border-radius: 7px;
      margin: 8px 0 6px;
    }
    .mcq-hist-item {
      padding: 7px 4px;
      border-bottom: 1px solid #f1f5f9;
      font-size: 11.5px;
    }
    .mcq-hist-item:last-child {
      border-bottom: none;
    }
    .mcq-footer-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-top: 2px;
      font-size: 11px;
      color: #64748b;
    }
    .mcq-link {
      color: #2563eb;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
    }
    .mcq-link:hover {
      text-decoration: underline;
    }
    .mcq-bubble {
      position: fixed;
      right: 20px;
      bottom: 20px;
      width: 46px;
      height: 46px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.96);
      border: 1.5px solid rgba(59, 130, 246, 0.35);
      box-shadow: 0 8px 22px rgba(15, 23, 42, 0.22);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: grab;
      user-select: none;
      transition: transform 0.15s ease, box-shadow 0.15s ease;
    }
    .mcq-bubble:hover {
      transform: scale(1.08);
      box-shadow: 0 10px 26px rgba(37, 99, 235, 0.3);
    }
    .mcq-bubble img {
      width: 30px;
      height: 30px;
      object-fit: contain;
      pointer-events: none;
    }
    .mcq-loader-wrap {
      position: fixed;
      right: 20px;
      bottom: 20px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .mcq-loader-normal {
      width: 54px;
      height: 54px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.95);
      box-shadow: 0 8px 24px rgba(37, 99, 235, 0.25);
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
    }
    .mcq-loader-ring {
      position: absolute;
      inset: 0;
      border-radius: 50%;
      border: 3px solid transparent;
      border-top-color: #0ea5e9;
      border-right-color: #6366f1;
      animation: mcq-spin 0.85s linear infinite;
    }
    .mcq-loader-normal img {
      width: 32px;
      height: 32px;
      object-fit: contain;
    }
    .mcq-loader-stealth {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.78);
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.15);
      display: flex;
      align-items: center;
      justify-content: center;
      animation: mcq-pulse 1.2s ease-in-out infinite;
    }
    .mcq-loader-stealth img {
      width: 22px;
      height: 22px;
      object-fit: contain;
    }
  `;

  // ------------------------------------------------------------------
  // Loading, Notice & Disclaimer Shadow DOM Views
  // ------------------------------------------------------------------

  function showLoadingIndicator(isStealth) {
    removeAllInjectedUI();
    const shadow = getOrCreateHostShadow();
    const logoUrl = chrome.runtime.getURL('icons/logo.png');

    shadow.innerHTML = `<style>${BASE_SHADOW_STYLES}</style>`;
    const wrap = document.createElement('div');
    wrap.className = 'mcq-loader-wrap';

    const inner = document.createElement('div');
    inner.className = isStealth ? 'mcq-loader-stealth' : 'mcq-loader-normal';

    if (!isStealth) {
      const ring = document.createElement('div');
      ring.className = 'mcq-loader-ring';
      inner.appendChild(ring);
    }

    const img = document.createElement('img');
    img.src = logoUrl;
    img.alt = 'Solving...';
    inner.appendChild(img);

    wrap.appendChild(inner);
    shadow.appendChild(wrap);
  }

  function showNoticeModal({ title, message, isError = false, showSettings = false, allowRetry = false, isStealth = false }) {
    removeAllInjectedUI();
    const shadow = getOrCreateHostShadow();
    const logoUrl = chrome.runtime.getURL('icons/logo.png');

    shadow.innerHTML = `<style>${BASE_SHADOW_STYLES}</style>`;

    const card = document.createElement('div');
    card.className = 'mcq-card';
    card.style.top = '20px';
    card.style.right = '20px';

    const header = document.createElement('div');
    header.className = 'mcq-header';
    const brand = document.createElement('div');
    brand.className = 'mcq-brand';
    const img = document.createElement('img');
    img.src = logoUrl;
    const brandTitle = document.createElement('span');
    brandTitle.className = 'mcq-brand-title';
    brandTitle.textContent = title;
    brand.appendChild(img);
    brand.appendChild(brandTitle);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'mcq-icon-btn';
    closeBtn.textContent = '×';
    closeBtn.title = 'Dismiss';
    closeBtn.addEventListener('click', removeAllInjectedUI);

    header.appendChild(brand);
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'mcq-body';

    const msgBox = document.createElement('div');
    msgBox.style.cssText = isError
      ? 'background:#fef2f2; border:1px solid #fecaca; color:#991b1b; padding:10px 12px; border-radius:10px; font-size:12.5px; line-height:1.45;'
      : 'background:#eff6ff; border:1px solid #bfdbfe; color:#1e3a8a; padding:10px 12px; border-radius:10px; font-size:12.5px; line-height:1.45;';
    msgBox.textContent = message;
    body.appendChild(msgBox);

    if (showSettings) {
      const settingsBtn = document.createElement('button');
      settingsBtn.className = 'mcq-primary-btn';
      settingsBtn.textContent = 'Open Extension Settings';
      settingsBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'OPEN_OPTIONS' });
        removeAllInjectedUI();
      });
      body.appendChild(settingsBtn);
    }

    if (allowRetry) {
      const retryBtn = document.createElement('button');
      retryBtn.className = 'mcq-primary-btn';
      retryBtn.textContent = 'Try Again';
      retryBtn.addEventListener('click', () => {
        if (lastPayload) processPayload(lastPayload, isStealth, true);
      });
      body.appendChild(retryBtn);
    }

    card.appendChild(header);
    card.appendChild(body);
    shadow.appendChild(card);
  }

  function showDisclaimerCard() {
    return new Promise((resolve) => {
      removeAllInjectedUI();
      const shadow = getOrCreateHostShadow();
      const logoUrl = chrome.runtime.getURL('icons/logo.png');

      shadow.innerHTML = `<style>${BASE_SHADOW_STYLES}</style>`;

      const card = document.createElement('div');
      card.className = 'mcq-card';
      card.style.top = '20px';
      card.style.right = '20px';

      const header = document.createElement('div');
      header.className = 'mcq-header';
      const brand = document.createElement('div');
      brand.className = 'mcq-brand';
      const img = document.createElement('img');
      img.src = logoUrl;
      const brandTitle = document.createElement('span');
      brandTitle.className = 'mcq-brand-title';
      brandTitle.textContent = 'Educational Use Notice';
      brand.appendChild(img);
      brand.appendChild(brandTitle);
      header.appendChild(brand);

      const body = document.createElement('div');
      body.className = 'mcq-body';

      const desc = document.createElement('p');
      desc.style.cssText = 'margin:0; font-size:12.5px; line-height:1.5; color:#334155;';
      desc.textContent = 'MCQ Solver AI is designed as a study companion that provides explanations to help you learn. Please use it responsibly and follow your institution\'s policies.';

      const agreeBtn = document.createElement('button');
      agreeBtn.className = 'mcq-primary-btn';
      agreeBtn.textContent = 'I Understand, Continue';
      agreeBtn.addEventListener('click', () => {
        removeAllInjectedUI();
        resolve(true);
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'mcq-secondary-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        removeAllInjectedUI();
        resolve(false);
      });

      body.appendChild(desc);
      body.appendChild(agreeBtn);
      body.appendChild(cancelBtn);

      card.appendChild(header);
      card.appendChild(body);
      shadow.appendChild(card);
    });
  }

  // ------------------------------------------------------------------
  // Answer Floating Popup & Draggable Bubble
  // ------------------------------------------------------------------

  function clampPosition(left, top, elWidth, elHeight) {
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - elWidth - margin);
    const maxTop = Math.max(margin, window.innerHeight - elHeight - margin);
    return {
      left: Math.min(Math.max(margin, left), maxLeft),
      top: Math.min(Math.max(margin, top), maxTop)
    };
  }

  function showAnswerPopup(data, isStealth, isCached) {
    removeAllInjectedUI();
    uiAbortController = new AbortController();
    const { signal } = uiAbortController;

    const shadow = getOrCreateHostShadow();
    const logoUrl = chrome.runtime.getURL('icons/logo.png');

    const rawConfidence = Number(data?.confidence ?? 70);
    const displayConfidence = (data?.modelUsed === 'Groq Llama-3.3-70B')
      ? Math.min(rawConfidence, 55)
      : rawConfidence;

    let confColor = '#dc2626';
    let confBg = '#fef2f2';
    if (displayConfidence >= 80) {
      confColor = '#059669';
      confBg = '#ecfdf5';
    } else if (displayConfidence >= 60) {
      confColor = '#d97706';
      confBg = '#fffbeb';
    }

    shadow.innerHTML = `<style>${BASE_SHADOW_STYLES}</style>`;

    const card = document.createElement('div');
    card.className = isStealth ? 'mcq-card stealth' : 'mcq-card';
    if (savedPopupPos) {
      const clamped = clampPosition(savedPopupPos.left, savedPopupPos.top, isStealth ? 264 : 332, 320);
      card.style.left = `${clamped.left}px`;
      card.style.top = `${clamped.top}px`;
    } else {
      card.style.top = '20px';
      card.style.right = '20px';
    }

    // Header
    const header = document.createElement('div');
    header.className = 'mcq-header';
    header.title = 'Drag to move';

    const brand = document.createElement('div');
    brand.className = 'mcq-brand';
    const logoImg = document.createElement('img');
    logoImg.src = logoUrl;
    logoImg.alt = '';
    const titleEl = document.createElement('span');
    titleEl.className = 'mcq-brand-title';
    titleEl.textContent = isStealth ? 'MCQ Solver' : 'MCQ Solver AI';
    brand.appendChild(logoImg);
    brand.appendChild(titleEl);

    if (isCached) {
      const cachedTag = document.createElement('span');
      cachedTag.className = 'mcq-cached-tag';
      cachedTag.textContent = 'Cached';
      brand.appendChild(cachedTag);
    }

    const winBtns = document.createElement('div');
    winBtns.className = 'mcq-win-btns';

    const minimizeBtn = document.createElement('button');
    minimizeBtn.className = 'mcq-icon-btn';
    minimizeBtn.title = 'Minimize';
    minimizeBtn.textContent = '−';

    const closeBtn = document.createElement('button');
    closeBtn.className = 'mcq-icon-btn';
    closeBtn.title = 'Close';
    closeBtn.textContent = '×';

    winBtns.appendChild(minimizeBtn);
    winBtns.appendChild(closeBtn);
    header.appendChild(brand);
    header.appendChild(winBtns);

    // Body
    const body = document.createElement('div');
    body.className = 'mcq-body';

    const answerBox = document.createElement('div');
    answerBox.className = 'mcq-answer-box';

    const answerRow = document.createElement('div');
    answerRow.className = 'mcq-answer-row';
    const answerText = document.createElement('span');
    answerText.className = 'mcq-answer-text';
    answerText.textContent = `Option ${data?.correctOption || '?'}`;
    answerRow.appendChild(answerText);

    if (data?.qNumber) {
      const qNum = document.createElement('span');
      qNum.className = 'mcq-qnum';
      qNum.textContent = `Q${data.qNumber}`;
      answerRow.appendChild(qNum);
    }

    const metaRow = document.createElement('div');
    metaRow.className = 'mcq-meta-row';

    const confPill = document.createElement('span');
    confPill.className = 'mcq-conf-pill';
    confPill.style.background = confBg;
    confPill.style.color = confColor;
    confPill.textContent = `${displayConfidence}% • ${data?.modelUsed || 'AI'}`;

    const recheckBtn = document.createElement('button');
    recheckBtn.className = 'mcq-recheck-btn';
    recheckBtn.textContent = 'Recheck';

    metaRow.appendChild(confPill);
    metaRow.appendChild(recheckBtn);
    answerBox.appendChild(answerRow);
    answerBox.appendChild(metaRow);

    const solveCurrentBtn = document.createElement('button');
    solveCurrentBtn.className = 'mcq-primary-btn';
    solveCurrentBtn.textContent = 'Check Current Question';

    // Explanation Details
    const expDetails = document.createElement('details');
    expDetails.className = 'mcq-details';
    const expSummary = document.createElement('summary');
    expSummary.textContent = 'Why this option?';
    const expBody = document.createElement('div');
    expBody.className = 'mcq-details-body';

    const caution = document.createElement('div');
    caution.className = 'mcq-caution';
    if (displayConfidence < 60) {
      caution.style.background = '#fffbeb';
      caution.style.color = '#b45309';
      caution.textContent = 'Low confidence — please double-check manually.';
    } else {
      caution.style.background = '#ecfdf5';
      caution.style.color = '#047857';
      caution.textContent = 'AI explanation — verify if unsure.';
    }

    const expText = document.createElement('div');
    expText.textContent = data?.justification || 'No explanation provided.';

    expBody.appendChild(caution);
    expBody.appendChild(expText);
    expDetails.appendChild(expSummary);
    expDetails.appendChild(expBody);

    // History Details
    const histDetails = document.createElement('details');
    histDetails.className = 'mcq-details';
    const histSummary = document.createElement('summary');
    histSummary.textContent = 'Recent History';
    const histBody = document.createElement('div');
    histBody.className = 'mcq-details-body';
    histDetails.appendChild(histSummary);
    histDetails.appendChild(histBody);

    // Footer Links
    const footerRow = document.createElement('div');
    footerRow.className = 'mcq-footer-row';
    const modelNote = document.createElement('span');
    modelNote.textContent = isStealth ? 'Stealth mode' : 'Drag header to move';
    const settingsLink = document.createElement('a');
    settingsLink.className = 'mcq-link';
    settingsLink.textContent = 'Settings';
    footerRow.appendChild(modelNote);
    footerRow.appendChild(settingsLink);

    body.appendChild(answerBox);
    body.appendChild(solveCurrentBtn);
    body.appendChild(expDetails);
    body.appendChild(histDetails);
    body.appendChild(footerRow);

    card.appendChild(header);
    card.appendChild(body);
    shadow.appendChild(card);

    // Minimized Bubble inside Shadow DOM
    const bubble = document.createElement('div');
    bubble.className = 'mcq-bubble';
    bubble.style.display = 'none';
    bubble.title = 'Click to restore MCQ Solver AI';
    const bubbleImg = document.createElement('img');
    bubbleImg.src = logoUrl;
    bubbleImg.alt = 'MCQ Solver AI';
    bubble.appendChild(bubbleImg);
    shadow.appendChild(bubble);

    // Card Dragging
    let cardDragging = false;
    let cardOffX = 0;
    let cardOffY = 0;

    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      cardDragging = true;
      const rect = card.getBoundingClientRect();
      cardOffX = e.clientX - rect.left;
      cardOffY = e.clientY - rect.top;
      e.preventDefault();
    });

    // Bubble Dragging
    let bubbleDragging = false;
    let bubbleOffX = 0;
    let bubbleOffY = 0;
    let bubbleMoved = false;

    bubble.addEventListener('mousedown', (e) => {
      bubbleDragging = true;
      bubbleMoved = false;
      bubble.style.cursor = 'grabbing';
      const rect = bubble.getBoundingClientRect();
      bubbleOffX = e.clientX - rect.left;
      bubbleOffY = e.clientY - rect.top;
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (cardDragging) {
        const rect = card.getBoundingClientRect();
        const pos = clampPosition(e.clientX - cardOffX, e.clientY - cardOffY, rect.width, rect.height);
        card.style.left = `${pos.left}px`;
        card.style.top = `${pos.top}px`;
        card.style.right = 'auto';
        savedPopupPos = pos;
      } else if (bubbleDragging) {
        bubbleMoved = true;
        const pos = clampPosition(e.clientX - bubbleOffX, e.clientY - bubbleOffY, 46, 46);
        bubble.style.left = `${pos.left}px`;
        bubble.style.top = `${pos.top}px`;
        bubble.style.right = 'auto';
        bubble.style.bottom = 'auto';
      }
    }, { signal });

    document.addEventListener('mouseup', () => {
      cardDragging = false;
      if (bubbleDragging) {
        bubbleDragging = false;
        bubble.style.cursor = 'grab';
      }
    }, { signal });

    // Window Actions
    closeBtn.addEventListener('click', removeAllInjectedUI);

    minimizeBtn.addEventListener('click', () => {
      bubble.style.left = 'auto';
      bubble.style.top = 'auto';
      bubble.style.right = '20px';
      bubble.style.bottom = '20px';
      card.style.display = 'none';
      bubble.style.display = 'flex';
    });

    bubble.addEventListener('click', () => {
      if (bubbleMoved) return;
      bubble.style.display = 'none';
      card.style.display = '';
    });

    recheckBtn.addEventListener('click', () => {
      if (lastPayload) {
        processPayload(lastPayload, isStealth, true);
      } else {
        extractAndSolve(true, false, null);
      }
    });

    solveCurrentBtn.addEventListener('click', () => {
      extractAndSolve(false, false, null);
    });

    settingsLink.addEventListener('click', () => {
      if (isContextValid()) {
        chrome.runtime.sendMessage({ action: 'OPEN_OPTIONS' });
      }
    });

    // Lazy-load history when expanded
    histDetails.addEventListener('toggle', () => {
      if (!histDetails.open || !isContextValid()) return;
      histBody.textContent = 'Loading...';

      chrome.storage.local.get({ history: [] }, (res) => {
        if (chrome.runtime.lastError) {
          histBody.textContent = 'Could not load history.';
          return;
        }

        const hist = Array.isArray(res.history) ? res.history : [];
        histBody.innerHTML = '';

        if (hist.length === 0) {
          const empty = document.createElement('div');
          empty.style.cssText = 'text-align:center; padding:8px; color:#64748b;';
          empty.textContent = 'No history yet.';
          histBody.appendChild(empty);
          return;
        }

        hist.slice(0, 5).forEach((item) => {
          const row = document.createElement('div');
          row.className = 'mcq-hist-item';

          const topLine = document.createElement('div');
          topLine.style.cssText = 'display:flex; justify-content:space-between; color:#64748b; font-size:10.5px; margin-bottom:2px;';
          const tSpan = document.createElement('span');
          tSpan.textContent = item.time ? new Date(item.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
          const aSpan = document.createElement('strong');
          aSpan.style.color = '#059669';
          aSpan.textContent = `Option ${item.answer || '?'}`;
          topLine.appendChild(tSpan);
          topLine.appendChild(aSpan);

          const qLine = document.createElement('div');
          qLine.style.cssText = 'white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:600; color:#1e293b;';
          qLine.textContent = item.question || 'Question';

          row.appendChild(topLine);
          row.appendChild(qLine);
          histBody.appendChild(row);
        });

        const clearWrap = document.createElement('div');
        clearWrap.style.cssText = 'display:flex; justify-content:space-between; align-items:center; padding-top:6px;';
        const moreNote = document.createElement('span');
        moreNote.style.cssText = 'font-size:10px; color:#64748b;';
        moreNote.textContent = hist.length > 5 ? `Showing 5 of ${hist.length}` : `${hist.length} saved`;

        const clearBtn = document.createElement('a');
        clearBtn.style.cssText = 'font-size:10.5px; color:#dc2626; font-weight:600; cursor:pointer;';
        clearBtn.textContent = 'Clear All';
        clearBtn.addEventListener('click', () => {
          chrome.runtime.sendMessage({ action: 'CLEAR_HISTORY' }, () => {
            histBody.innerHTML = '';
            const cleared = document.createElement('div');
            cleared.style.cssText = 'text-align:center; padding:8px; color:#64748b;';
            cleared.textContent = 'History cleared.';
            histBody.appendChild(cleared);
          });
        });

        clearWrap.appendChild(moreNote);
        clearWrap.appendChild(clearBtn);
        histBody.appendChild(clearWrap);
      });
    });
  }
}
