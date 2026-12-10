// Background Service Worker for MCQ Solver AI

// Load local configuration (API keys) if available
try {
  importScripts('config.js');
} catch (_) {
  // Optional local config.js not present; BYOK keys from chrome.storage.sync will be used.
}

const CONFIG = {
  GEMINI_API_KEY: (typeof API_KEYS !== 'undefined' && API_KEYS.GEMINI_API_KEY) ? API_KEYS.GEMINI_API_KEY : "YOUR_GEMINI_API_KEY",
  GROK_API_KEY: (typeof API_KEYS !== 'undefined' && API_KEYS.GROK_API_KEY) ? API_KEYS.GROK_API_KEY : "YOUR_GROK_API_KEY"
};

const ACTIVE_ICONS = {
  "16": "icons/icon16.png",
  "32": "icons/icon32.png",
  "48": "icons/icon48.png",
  "128": "icons/icon128.png"
};

// ------------------------------------------------------------------
// Extension Icon & Lifecycle Management
// ------------------------------------------------------------------

function syncIconFromStorage() {
  chrome.storage.local.get({ isActive: true }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    updateIcon(res.isActive);
  });
}

syncIconFromStorage();

chrome.runtime.onStartup.addListener(syncIconFromStorage);

chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'local' && changes.isActive !== undefined) {
    updateIcon(changes.isActive.newValue);
  }
});

async function updateIcon(isActive) {
  try {
    if (isActive) {
      await chrome.action.setIcon({ path: ACTIVE_ICONS });
      return;
    }

    const response = await fetch(chrome.runtime.getURL("icons/icon48.png"));
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);

    const sizes = [16, 32, 48];
    const imageDataMap = {};

    for (const size of sizes) {
      const offscreen = new OffscreenCanvas(size, size);
      const ctx = offscreen.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0, size, size);

      const imageData = ctx.getImageData(0, 0, size, size);
      const data = imageData.data;
      for (let i = 0; i < data.length; i += 4) {
        const avg = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        data[i] = avg;
        data[i + 1] = avg;
        data[i + 2] = avg;
        data[i + 3] = Math.round(data[i + 3] * 0.55);
      }
      ctx.putImageData(imageData, 0, 0);
      imageDataMap[String(size)] = ctx.getImageData(0, 0, size, size);
    }

    bitmap.close();
    await chrome.action.setIcon({ imageData: imageDataMap });
  } catch (e) {
    console.warn("Could not update icon (non-critical):", e.message);
  }
}

// Setup Context Menu cleanly on installation/update
chrome.runtime.onInstalled.addListener(() => {
  syncIconFromStorage();
  chrome.contextMenus.removeAll(() => {
    if (chrome.runtime.lastError) {
      console.warn("Context menu cleanup warning:", chrome.runtime.lastError.message);
    }
    chrome.contextMenus.create({
      id: "solve-mcq",
      title: "Solve MCQ with AI",
      contexts: ["selection", "page"]
    }, () => {
      if (chrome.runtime.lastError) {
        console.warn("Context menu create warning:", chrome.runtime.lastError.message);
      }
    });
  });
});

// ------------------------------------------------------------------
// Triggering & Content Script Delivery
// ------------------------------------------------------------------

function isInjectableUrl(url) {
  if (!url) return false;
  return /^(https?|file):\/\//i.test(url) && !/^https:\/\/chromewebstore\.google\.com/i.test(url);
}

async function triggerSolveOnTab(tab, screenshot = null) {
  if (!tab || !tab.id || !isInjectableUrl(tab.url)) {
    return { ok: false, reason: "restricted_page" };
  }

  const sendTrigger = () => new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tab.id, { action: "TRIGGER_SOLVE", screenshot }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });

  try {
    await sendTrigger();
    return { ok: true };
  } catch (_) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content/content.js']
      });
      await new Promise(r => setTimeout(r, 150));
      await sendTrigger();
      return { ok: true };
    } catch (injectErr) {
      console.warn("Could not deliver trigger to tab:", injectErr.message);
      return { ok: false, reason: injectErr.message };
    }
  }
}

// Handle Context Menu clicks
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== "solve-mcq" || !tab) return;
  chrome.storage.local.get({ isActive: true }, (res) => {
    if (chrome.runtime.lastError || !res.isActive) return;
    triggerSolveOnTab(tab, null);
  });
});

// Handle Keyboard Shortcuts
chrome.commands.onCommand.addListener((command) => {
  if (command !== "solve_mcq") return;

  // Capture immediately to preserve activeTab user gesture token
  chrome.tabs.captureVisibleTab(null, { format: "jpeg", quality: 82 }, (dataUrl) => {
    const screenshot = chrome.runtime.lastError ? null : dataUrl;

    chrome.storage.local.get({ isActive: true }, (res) => {
      if (chrome.runtime.lastError || !res.isActive) return;
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (chrome.runtime.lastError || !tabs || tabs.length === 0) return;
        triggerSolveOnTab(tabs[0], screenshot);
      });
    });
  });
});

// ------------------------------------------------------------------
// Message Handlers
// ------------------------------------------------------------------

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || !request.action) return false;

  if (request.action === "CAPTURE_SCREENSHOT") {
    const windowId = sender?.tab?.windowId ?? null;
    setTimeout(() => {
      chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 82 }, (dataUrl) => {
        if (chrome.runtime.lastError) {
          console.warn("Screenshot failed:", chrome.runtime.lastError.message);
          sendResponse({ dataUrl: null });
          return;
        }
        sendResponse({ dataUrl });
      });
    }, 160);
    return true;
  }

  if (request.action === "OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage();
    return false;
  }

  if (request.action === "TEST_API_KEY") {
    testApiKeyConnection(request.provider, request.apiKey)
      .then((msg) => sendResponse({ success: true, message: msg }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === "CLEAR_HISTORY") {
    clearAllHistoryAndCache()
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === "PROCESS_QUESTION") {
    if (!request.payload) {
      sendResponse({ success: false, error: "Empty question payload." });
      return false;
    }

    chrome.storage.local.get({ isActive: true }, (stateRes) => {
      if (chrome.runtime.lastError) {
        sendResponse({ success: false, error: "Storage error. Please try again." });
        return;
      }
      if (!stateRes.isActive) {
        sendResponse({ success: false, error: "Extension is currently disabled." });
        return;
      }

      const cacheKey = payloadToHash(request.payload);

      if (request.forceRecheck) {
        processWithFallback(request.payload)
          .then(data => {
            processAndSaveData(request.payload, data, cacheKey, (finalData) => {
              sendResponse({ success: true, data: finalData, cached: false });
            });
          })
          .catch(error => {
            console.error("AI processing failed:", error);
            sendResponse({ success: false, error: error.message });
          });
      } else {
        chrome.storage.local.get([cacheKey], (result) => {
          if (!chrome.runtime.lastError && result && result[cacheKey]) {
            processAndSaveData(request.payload, result[cacheKey], cacheKey, (finalData) => {
              sendResponse({ success: true, data: finalData, cached: true });
            });
          } else {
            processWithFallback(request.payload)
              .then(data => {
                processAndSaveData(request.payload, data, cacheKey, (finalData) => {
                  sendResponse({ success: true, data: finalData, cached: false });
                });
              })
              .catch(error => {
                console.error("AI processing failed:", error);
                sendResponse({ success: false, error: error.message });
              });
          }
        });
      }
    });
    return true;
  }

  return false;
});

// ------------------------------------------------------------------
// Hashing, Caching & History Storage
// ------------------------------------------------------------------

function fnv1aHash(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function payloadToHash(payload) {
  const safeText = typeof payload.text === "string" ? payload.text.trim() : "";
  const safeImg = typeof payload.image === "string" ? payload.image : "";

  if (payload.type === "text" || (payload.type === "multimodal" && safeText.length >= 20)) {
    const normalized = safeText.replace(/\s+/g, " ").substring(0, 1500);
    return `q_txt_${fnv1aHash(normalized)}_${normalized.length}`;
  }

  if (safeImg.length > 0) {
    const step = Math.max(1, Math.floor(safeImg.length / 64));
    let sample = String(safeImg.length);
    for (let i = 0; i < safeImg.length && sample.length < 160; i += step) {
      sample += safeImg[i];
    }
    return `q_img_${fnv1aHash(sample)}_${safeImg.length}`;
  }

  return `q_txt_${fnv1aHash(safeText || "empty")}`;
}

function processAndSaveData(payload, data, cacheKey, callback) {
  chrome.storage.local.get({ history: [], sessionCounter: 1 }, (res) => {
    let hist = Array.isArray(res.history) ? res.history : [];
    let counter = typeof res.sessionCounter === "number" ? res.sessionCounter : 1;

    const existingItem = hist.find(item => item.id === cacheKey);
    const assignedQNumber = existingItem ? existingItem.qNumber : counter;

    if (!existingItem) {
      counter++;
    }

    const enrichedData = { ...data, qNumber: assignedQNumber };

    let baseText;
    if (enrichedData.title) {
      baseText = enrichedData.title;
    } else if (payload.text && payload.text.trim().length > 0) {
      baseText = payload.text.substring(0, 50).replace(/\s+/g, ' ').trim() + "...";
    } else {
      baseText = payload.pageTitle ? payload.pageTitle : 'Image MCQ';
    }

    const qText = `Q${assignedQNumber} - ${baseText}`;

    hist = hist.filter(item => item.id !== cacheKey);
    hist.unshift({
      id: cacheKey,
      qNumber: assignedQNumber,
      question: qText,
      title: baseText,
      answer: enrichedData.correctOption,
      confidence: enrichedData.confidence,
      modelUsed: enrichedData.modelUsed,
      justification: enrichedData.justification,
      time: Date.now()
    });

    const removedIds = [];
    while (hist.length > 20) {
      const removed = hist.pop();
      if (removed && removed.id) removedIds.push(removed.id);
    }

    chrome.storage.local.set({
      [cacheKey]: enrichedData,
      history: hist,
      sessionCounter: counter
    }, () => {
      if (removedIds.length > 0) {
        chrome.storage.local.remove(removedIds);
      }
      callback(enrichedData);
    });
  });
}

async function clearAllHistoryAndCache() {
  const all = await new Promise((resolve) => chrome.storage.local.get(null, resolve));
  const keysToRemove = Object.keys(all).filter((k) =>
    k === 'history' ||
    k === 'sessionCounter' ||
    k.startsWith('q_') ||
    k.startsWith('txt_') ||
    k.startsWith('img_') ||
    k.startsWith('mm_')
  );
  if (keysToRemove.length > 0) {
    await new Promise((resolve) => chrome.storage.local.remove(keysToRemove, resolve));
  }
  await new Promise((resolve) => chrome.storage.local.set({ history: [], sessionCounter: 1 }, resolve));
}

// ------------------------------------------------------------------
// Network Helpers & Key Validation
// ------------------------------------------------------------------

async function fetchWithTimeout(url, options, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(timer);
    return res;
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw e;
  }
}

async function testApiKeyConnection(provider, apiKey) {
  const key = (apiKey || "").trim();
  if (!key || key.includes("YOUR_")) {
    throw new Error("Please enter a valid API key first.");
  }

  if (provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash?key=${encodeURIComponent(key)}`;
    const res = await fetchWithTimeout(url, { method: "GET" }, 10000);
    if (!res.ok) {
      if (res.status === 400 || res.status === 403) {
        throw new Error("Invalid Gemini API key or access denied.");
      }
      throw new Error(`Gemini check failed (HTTP ${res.status}).`);
    }
    return "Gemini API key verified and ready.";
  }

  if (provider === "groq") {
    const res = await fetchWithTimeout("https://api.groq.com/openai/v1/models", {
      method: "GET",
      headers: { "Authorization": `Bearer ${key}` }
    }, 10000);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new Error("Invalid Groq API key.");
      }
      throw new Error(`Groq check failed (HTTP ${res.status}).`);
    }
    return "Groq API key verified and ready.";
  }

  throw new Error("Unknown provider.");
}

// ------------------------------------------------------------------
// AI Orchestration & Fallback Chain
// ------------------------------------------------------------------

async function processWithFallback(payload) {
  const syncStorage = await new Promise(resolve => {
    chrome.storage.sync.get(['geminiApiKey', 'grokApiKey'], (items) => {
      resolve(chrome.runtime.lastError ? {} : (items || {}));
    });
  });

  const actualGeminiKey = syncStorage.geminiApiKey ? syncStorage.geminiApiKey.trim() : CONFIG.GEMINI_API_KEY;
  const actualGrokKey = syncStorage.grokApiKey ? syncStorage.grokApiKey.trim() : CONFIG.GROK_API_KEY;

  const isGeminiValid = Boolean(actualGeminiKey && !actualGeminiKey.includes("YOUR_"));
  const isGrokValid = Boolean(actualGrokKey && !actualGrokKey.includes("YOUR_"));

  if (!isGeminiValid && !isGrokValid) {
    throw new Error("API Key Missing: Open extension Settings to add your free Gemini or Groq API key.");
  }

  const prompt = `You are an expert MCQ solver AI with deep knowledge across all academic subjects.
Your task: Analyze the question and all options carefully, then select the single BEST correct answer.

Rules:
- Read ALL options before deciding. Never pick an option just because it sounds plausible.
- For numerical/formula questions: work out the calculation step-by-step before answering.
- For conceptual questions: eliminate clearly wrong options first, then choose the best remaining one.
- Your confidence must reflect how certain you actually are (100 = absolutely certain, 50 = best guess).
- Provide ONLY a valid JSON response with NO markdown, NO extra text, NO explanation outside JSON.

Required JSON format:
{
  "correctOption": "A",
  "confidence": 90,
  "title": "5-word topic title of this question",
  "justification": "Concise explanation in 50-80 words of why this option is correct and why others are wrong."
}`;

  const errors = [];

  // 1. Primary: Gemini 2.5 Flash
  if (isGeminiValid) {
    try {
      const res = await callGemini(prompt, payload, 'gemini-2.5-flash', actualGeminiKey);
      res.modelUsed = "Gemini 2.5 Flash";
      return res;
    } catch (e) {
      console.warn("Gemini 2.5 Flash failed:", e.message);
      if (e.message.includes('403') && !isGrokValid) {
        throw new Error(e.message + " Please check your Gemini API key in Settings.");
      }
      errors.push("Gemini: " + e.message);
    }
  }

  // 2. Fallback: Groq (Vision Scout -> Text Llama 3.3 70B)
  if (isGrokValid) {
    try {
      if (payload.type === 'image' || payload.type === 'multimodal') {
        try {
          const res = await callOpenAICompatible(
            prompt,
            payload,
            'meta-llama/llama-4-scout-17b-16e-instruct',
            actualGrokKey,
            'https://api.groq.com/openai/v1/chat/completions'
          );
          res.modelUsed = "Llama 4 Scout (Vision)";
          return res;
        } catch (visionErr) {
          console.warn("Scout vision failed, falling back to Llama-3.3-70B:", visionErr.message);
          if (!payload.text || !payload.text.trim()) throw visionErr;
          const textPayload = {
            type: 'text',
            text: payload.text,
            pageTitle: payload.pageTitle,
            pageUrl: payload.pageUrl
          };
          const res = await callOpenAICompatible(
            prompt,
            textPayload,
            'llama-3.3-70b-versatile',
            actualGrokKey,
            'https://api.groq.com/openai/v1/chat/completions'
          );
          res.modelUsed = "Groq Llama-3.3-70B";
          return res;
        }
      } else {
        const res = await callOpenAICompatible(
          prompt,
          payload,
          'llama-3.3-70b-versatile',
          actualGrokKey,
          'https://api.groq.com/openai/v1/chat/completions'
        );
        res.modelUsed = "Groq Llama-3.3-70B";
        return res;
      }
    } catch (e) {
      console.warn("Groq failed:", e.message);
      if (e.message.includes('401') || e.message.includes('403')) {
        throw new Error(e.message + " Please check your Groq API key in Settings.");
      }
      errors.push("Groq: " + e.message);
    }
  }

  if (errors.some(msg => msg.includes('429'))) {
    throw new Error("API rate limit reached. Please wait a moment and try again.");
  }

  throw new Error("AI services could not complete the request. " + errors.join(" | "));
}

// ------------------------------------------------------------------
// Response Normalization & Provider Clients
// ------------------------------------------------------------------

function parseDataUrl(dataUrl) {
  const match = typeof dataUrl === "string"
    ? dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
    : null;
  if (match) {
    return { mimeType: match[1], base64: match[2] };
  }
  const commaIdx = typeof dataUrl === "string" ? dataUrl.indexOf(',') : -1;
  return {
    mimeType: "image/jpeg",
    base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : ""
  };
}

function parseAIJson(rawText) {
  if (!rawText || typeof rawText !== "string") {
    throw new Error("Empty response received from AI model.");
  }
  let cleaned = rawText.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (_) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
      throw new Error("AI returned an unreadable response format.");
    }
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  }

  let option = String(parsed.correctOption ?? "?").trim();
  option = option.replace(/^option\s+/i, '').trim();
  if (!option) option = "?";

  let confidence = Number(parsed.confidence);
  if (!Number.isFinite(confidence)) confidence = 70;
  confidence = Math.max(0, Math.min(100, Math.round(confidence)));

  const title = String(parsed.title || "").trim().slice(0, 80);
  const justification = String(parsed.justification || "No explanation provided.").trim();

  return {
    correctOption: option,
    confidence,
    title,
    justification
  };
}

let lastGeminiCallTime = 0;
const GEMINI_MIN_GAP_MS = 7000;

async function callGemini(systemPrompt, payload, modelName = 'gemini-2.5-flash', apiKey) {
  if (!apiKey || apiKey.includes("YOUR_")) {
    throw new Error("Gemini API key missing or invalid");
  }

  const now = Date.now();
  const timeSinceLast = now - lastGeminiCallTime;
  if (lastGeminiCallTime > 0 && timeSinceLast < GEMINI_MIN_GAP_MS) {
    const waitMs = GEMINI_MIN_GAP_MS - timeSinceLast;
    await new Promise(r => setTimeout(r, waitMs));
  }
  lastGeminiCallTime = Date.now();

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const parts = [];
  if (payload.type === "text") {
    parts.push({ text: `Question:\n${payload.text}` });
  } else if (payload.type === "image") {
    const { mimeType, base64 } = parseDataUrl(payload.image);
    if (!base64) throw new Error("Captured screenshot was empty.");
    parts.push({ inlineData: { mimeType, data: base64 } });
    parts.push({ text: "Solve the MCQ shown in this image." });
  } else if (payload.type === "multimodal") {
    const { mimeType, base64 } = parseDataUrl(payload.image);
    if (base64) {
      parts.push({ inlineData: { mimeType, data: base64 } });
    }
    parts.push({
      text: `Question Context:\n${payload.text}\n\nPlease use both the provided text context and the attached image to determine the correct answer.`
    });
  }

  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ parts }],
    generationConfig: { responseMimeType: "application/json" }
  };

  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }, 25000);

  if (!response.ok) {
    if (response.status === 429) {
      lastGeminiCallTime = Date.now();
      throw new Error("Gemini rate limited (429).");
    }
    if (response.status === 400 || response.status === 403) {
      throw new Error(`Invalid Gemini API Key or access denied (HTTP ${response.status}).`);
    }
    throw new Error(`Gemini HTTP Error: ${response.status}`);
  }

  const data = await response.json();
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    throw new Error("Gemini returned no candidates.");
  }
  const textParts = (candidate.content?.parts || []).map(p => p.text).filter(Boolean);
  if (textParts.length === 0) {
    throw new Error(`Gemini produced no text (reason: ${candidate.finishReason || 'unknown'}).`);
  }

  return parseAIJson(textParts.join("\n"));
}

async function callOpenAICompatible(systemPrompt, payload, modelName, apiKey, endpoint) {
  if (!apiKey || apiKey.includes("YOUR_")) {
    throw new Error(`API key missing for ${modelName}`);
  }

  const content = [];
  if (payload.type === "text") {
    content.push({ type: "text", text: `Question:\n${payload.text}` });
  } else if (payload.type === "image") {
    content.push({ type: "image_url", image_url: { url: payload.image } });
    content.push({ type: "text", text: "Solve the MCQ shown in this image." });
  } else if (payload.type === "multimodal") {
    content.push({ type: "image_url", image_url: { url: payload.image } });
    const textContext = payload.text
      ? `Question Context:\n${payload.text}\n\nUse both the image and text context to determine the correct answer.`
      : "Solve the MCQ shown in this image.";
    content.push({ type: "text", text: textContext });
  }

  const body = {
    model: modelName,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content }
    ]
  };

  const response = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify(body)
  }, 22000);

  if (!response.ok) {
    const errText = await response.text();
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Invalid Groq API Key (HTTP ${response.status}).`);
    }
    throw new Error(`Groq HTTP Error ${response.status}: ${errText.slice(0, 140)}`);
  }

  const data = await response.json();
  const rawContent = data?.choices?.[0]?.message?.content;
  return parseAIJson(rawContent);
}
