const ALARM_NAME = 'focusTimer_tick';
const ALARM_PERIOD_MINUTES = 0.5; // 30-second ticks
const BREAK_DURATION_MS = 5 * 60 * 1000;

// ─── Helpers ────────────────────────────────────────────────────────────────

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

async function getStorage() {
  const data = await chrome.storage.local.get(['sites', 'tracking', 'currentDomain']);
  return {
    sites: data.sites || [],
    tracking: data.tracking || {},
    currentDomain: data.currentDomain || null,
  };
}

// ─── Lifecycle ──────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('settings/index.html') });
  ensureAlarm();
});

chrome.runtime.onStartup.addListener(ensureAlarm);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) tick();
});

function ensureAlarm() {
  chrome.alarms.get(ALARM_NAME, (existing) => {
    if (!existing) {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: ALARM_PERIOD_MINUTES });
    }
  });
}

// ─── Tab / window tracking ───────────────────────────────────────────────────

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('settings/index.html') });
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError || !tab?.url) return;
    updateCurrentDomain(getDomain(tab.url));
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.url) return;
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, ([tab]) => {
    if (tab?.id === tabId) updateCurrentDomain(getDomain(changeInfo.url));
  });
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    pauseCurrentSession();
    return;
  }
  chrome.tabs.query({ active: true, windowId }, ([tab]) => {
    if (tab?.url) updateCurrentDomain(getDomain(tab.url));
  });
});

// ─── Session management ──────────────────────────────────────────────────────

async function updateCurrentDomain(newDomain) {
  const { sites, tracking, currentDomain } = await getStorage();

  // Finalize previous session
  if (currentDomain && currentDomain !== newDomain) {
    finalizeSession(tracking, currentDomain);
  }

  // Initialize or resume session for new domain
  if (newDomain) {
    const site = matchSite(sites, newDomain);
    if (site) {
      const key = site.domain;
      if (!tracking[key]) {
        tracking[key] = freshEntry();
      }
      // Only mark sessionStart if not on break
      if (!tracking[key].onBreak && !tracking[key].sessionStartMs) {
        tracking[key].sessionStartMs = Date.now();
      }
    }
  }

  await chrome.storage.local.set({ tracking, currentDomain: newDomain || null });
}

async function pauseCurrentSession() {
  const { currentDomain, tracking } = await getStorage();
  if (!currentDomain) return;
  finalizeSession(tracking, currentDomain);
  await chrome.storage.local.set({ tracking, currentDomain: null });
}

function finalizeSession(tracking, domain) {
  const t = tracking[domain];
  if (t?.sessionStartMs) {
    t.accumulatedMs = (t.accumulatedMs || 0) + (Date.now() - t.sessionStartMs);
    t.sessionStartMs = null;
  }
}

function freshEntry() {
  return { accumulatedMs: 0, sessionStartMs: null, onBreak: false, breakStartMs: null };
}

function matchSite(sites, domain) {
  return sites.find((s) => domain === s.domain || domain.endsWith('.' + s.domain));
}

// ─── Main tick ───────────────────────────────────────────────────────────────

async function tick() {
  const { sites, tracking, currentDomain } = await getStorage();
  let dirty = false;

  for (const site of sites) {
    const key = site.domain;
    let t = tracking[key];
    if (!t) continue;

    if (t.onBreak) {
      // End break when 5 minutes pass → reset cycle
      if (t.breakStartMs && Date.now() - t.breakStartMs >= BREAK_DURATION_MS) {
        tracking[key] = freshEntry();
        if (currentDomain === key) tracking[key].sessionStartMs = Date.now();
        dirty = true;
        notifyActiveTab({ action: 'hideOverlay' });
      }
    } else {
      let totalMs = t.accumulatedMs || 0;
      if (t.sessionStartMs) totalMs += Date.now() - t.sessionStartMs;

      if (totalMs >= site.limitMinutes * 60 * 1000) {
        // Limit reached → start break, cycle resets after break
        tracking[key].accumulatedMs = totalMs;
        tracking[key].sessionStartMs = null;
        tracking[key].onBreak = true;
        tracking[key].breakStartMs = Date.now();
        dirty = true;
        notifyActiveTab({ action: 'showOverlay' });
      }
    }
  }

  if (dirty) await chrome.storage.local.set({ tracking });
}

async function notifyActiveTab(message) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id) chrome.tabs.sendMessage(tab.id, message, () => chrome.runtime.lastError);
  } catch (_) {}
}

// ─── Messages from content scripts ──────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.action === 'getStatus') {
    handleGetStatus(msg.domain).then(reply).catch(() => reply({ tracked: false }));
    return true;
  }
  if (msg.action === 'getUsage') {
    handleGetUsage().then(reply).catch(() => reply({}));
    return true;
  }
});

async function handleGetStatus(domain) {
  const { sites, tracking, currentDomain } = await getStorage();

  const site = matchSite(sites, domain);
  if (!site) return { tracked: false };

  const key = site.domain;
  let t = tracking[key];

  if (!t) return { tracked: true, onBreak: false };

  if (t.onBreak) {
    // Auto-end break between alarm ticks
    if (t.breakStartMs && Date.now() - t.breakStartMs >= BREAK_DURATION_MS) {
      const fresh = freshEntry();
      if (currentDomain === key) fresh.sessionStartMs = Date.now();
      tracking[key] = fresh;
      await chrome.storage.local.set({ tracking });
      return { tracked: true, onBreak: false };
    }
    return {
      tracked: true,
      onBreak: true,
      breakStartMs: t.breakStartMs,
      breakDurationMs: BREAK_DURATION_MS,
    };
  }

  // Check limit between alarm ticks for faster response
  let totalMs = t.accumulatedMs || 0;
  if (t.sessionStartMs) totalMs += Date.now() - t.sessionStartMs;

  const limitMs = site.limitMinutes * 60 * 1000;
  if (totalMs >= limitMs) {
    tracking[key].accumulatedMs = totalMs;
    tracking[key].sessionStartMs = null;
    tracking[key].onBreak = true;
    tracking[key].breakStartMs = Date.now();
    await chrome.storage.local.set({ tracking });
    return {
      tracked: true,
      onBreak: true,
      breakStartMs: tracking[key].breakStartMs,
      breakDurationMs: BREAK_DURATION_MS,
    };
  }

  return { tracked: true, onBreak: false, totalMs, limitMs };
}

async function handleGetUsage() {
  const { sites, tracking, currentDomain } = await getStorage();
  const result = {};

  for (const site of sites) {
    const t = tracking[site.domain];
    let totalMs = t?.accumulatedMs || 0;
    if (t?.sessionStartMs && currentDomain === site.domain) {
      totalMs += Date.now() - t.sessionStartMs;
    }
    result[site.domain] = {
      totalMs,
      limitMs: site.limitMinutes * 60 * 1000,
      onBreak: !!(t?.onBreak),
    };
  }

  return result;
}
