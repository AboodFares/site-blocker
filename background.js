const ALARM_NAME        = 'focusTimer_tick';
const ALARM_PERIOD_MINUTES = 0.5; // 30-second ticks
const BREAK_DURATION_MS = 5 * 60 * 1000;
const NATIVE_HOST       = 'com.focustimer.host';

// ─── Runtime state (survives SW restarts via reconnect) ──────────────────────
let nativePort    = null;
let breakWindowId = null;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getDomain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
}

async function getStorage() {
  const d = await chrome.storage.local.get([
    'sites', 'tracking', 'currentDomain',
    'apps',  'appTracking', 'currentApp',
  ]);
  return {
    sites:         d.sites        || [],
    tracking:      d.tracking     || {},
    currentDomain: d.currentDomain || null,
    apps:          d.apps         || [],
    appTracking:   d.appTracking  || {},
    currentApp:    d.currentApp   || null,
  };
}

function freshEntry() {
  return { accumulatedMs: 0, sessionStartMs: null, onBreak: false, breakStartMs: null };
}

function matchSite(sites, domain) {
  return sites.find(s => domain === s.domain || domain.endsWith('.' + s.domain));
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('settings/index.html') });
  ensureAlarm();
  connectNativeHost();
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  connectNativeHost();
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM_NAME) tick();
});

function ensureAlarm() {
  chrome.alarms.get(ALARM_NAME, existing => {
    if (!existing) chrome.alarms.create(ALARM_NAME, { periodInMinutes: ALARM_PERIOD_MINUTES });
  });
}

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('settings/index.html') });
});

// ─── Native messaging ────────────────────────────────────────────────────────

function connectNativeHost() {
  try {
    nativePort = chrome.runtime.connectNative(NATIVE_HOST);
    nativePort.onMessage.addListener(handleNativeMessage);
    nativePort.onDisconnect.addListener(() => {
      nativePort = null;
      // Retry in 15 s (host not installed is the common case — don't spam)
      setTimeout(connectNativeHost, 15000);
    });
  } catch (_) {
    nativePort = null;
  }
}

async function handleNativeMessage(msg) {
  if (msg.type === 'activeApp') await updateCurrentApp(msg.app);
  if (msg.type === 'breakComplete') await handleBreakComplete(msg.app);
}

function sendNativeMessage(msg) {
  if (nativePort) try { nativePort.postMessage(msg); } catch (_) {}
}

// ─── Website tab/window tracking ─────────────────────────────────────────────

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId, tab => {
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

chrome.windows.onFocusChanged.addListener(windowId => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) { pauseCurrentDomain(); return; }
  chrome.tabs.query({ active: true, windowId }, ([tab]) => {
    if (tab?.url) updateCurrentDomain(getDomain(tab.url));
  });
});

// ─── Domain session management ───────────────────────────────────────────────

async function updateCurrentDomain(newDomain) {
  const { sites, tracking, currentDomain } = await getStorage();

  if (currentDomain && currentDomain !== newDomain) finalizeSession(tracking, currentDomain);

  if (newDomain) {
    const site = matchSite(sites, newDomain);
    if (site) {
      const key = site.domain;
      if (!tracking[key]) tracking[key] = freshEntry();
      if (!tracking[key].onBreak && !tracking[key].sessionStartMs)
        tracking[key].sessionStartMs = Date.now();
    }
  }

  await chrome.storage.local.set({ tracking, currentDomain: newDomain || null });
}

async function pauseCurrentDomain() {
  const { currentDomain, tracking } = await getStorage();
  if (!currentDomain) return;
  finalizeSession(tracking, currentDomain);
  await chrome.storage.local.set({ tracking, currentDomain: null });
}

function finalizeSession(tracking, key) {
  const t = tracking[key];
  if (t?.sessionStartMs) {
    t.accumulatedMs = (t.accumulatedMs || 0) + (Date.now() - t.sessionStartMs);
    t.sessionStartMs = null;
  }
}

// ─── App session management ──────────────────────────────────────────────────

async function updateCurrentApp(newApp) {
  const { apps, appTracking, currentApp } = await getStorage();

  if (newApp === currentApp) return;

  if (currentApp && currentApp !== newApp) finalizeSession(appTracking, currentApp);

  if (newApp) {
    const app = apps.find(a => a.name.toLowerCase() === newApp.toLowerCase());
    if (app) {
      const key = app.name;
      if (!appTracking[key]) appTracking[key] = freshEntry();
      if (!appTracking[key].onBreak && !appTracking[key].sessionStartMs)
        appTracking[key].sessionStartMs = Date.now();
    }
  }

  await chrome.storage.local.set({ appTracking, currentApp: newApp || null });
}

// ─── Main tick ───────────────────────────────────────────────────────────────

async function tick() {
  const { sites, tracking, currentDomain, apps, appTracking, currentApp } = await getStorage();
  let dirty = false;

  // ── Websites ──
  for (const site of sites) {
    const key = site.domain;
    const t = tracking[key];
    if (!t) continue;

    if (t.onBreak) {
      if (t.breakStartMs && Date.now() - t.breakStartMs >= BREAK_DURATION_MS) {
        tracking[key] = freshEntry();
        if (currentDomain === key) tracking[key].sessionStartMs = Date.now();
        dirty = true;
        notifyDomainTabs(key, { action: 'hideOverlay' });
      }
    } else {
      let ms = t.accumulatedMs || 0;
      if (t.sessionStartMs) ms += Date.now() - t.sessionStartMs;
      if (ms >= site.limitMinutes * 60000) {
        tracking[key].accumulatedMs  = ms;
        tracking[key].sessionStartMs = null;
        tracking[key].onBreak        = true;
        tracking[key].breakStartMs   = Date.now();
        dirty = true;
        notifyDomainTabs(key, { action: 'showOverlay' });
      }
    }
  }

  // ── Native apps ──
  for (const app of apps) {
    const key = app.name;
    const t = appTracking[key];
    if (!t) continue;

    if (t.onBreak) {
      if (t.breakStartMs && Date.now() - t.breakStartMs >= BREAK_DURATION_MS) {
        appTracking[key] = freshEntry();
        if (currentApp?.toLowerCase() === key.toLowerCase()) appTracking[key].sessionStartMs = Date.now();
        dirty = true;
        sendNativeMessage({ type: 'unblockApp', app: key });
        closeBreakWindow();
      }
    } else {
      let ms = t.accumulatedMs || 0;
      if (t.sessionStartMs) ms += Date.now() - t.sessionStartMs;
      if (ms >= app.limitMinutes * 60000) {
        appTracking[key].accumulatedMs  = ms;
        appTracking[key].sessionStartMs = null;
        appTracking[key].onBreak        = true;
        appTracking[key].breakStartMs   = Date.now();
        dirty = true;
        sendNativeMessage({ type: 'blockApp', app: key, durationMs: BREAK_DURATION_MS, startMs: appTracking[key].breakStartMs });
        if (!nativePort) openBreakWindow(key, appTracking[key].breakStartMs);
      }
    }
  }

  if (dirty) await chrome.storage.local.set({ tracking, appTracking });
}

// ─── Break window (for native apps) ──────────────────────────────────────────

async function openBreakWindow(appName, breakStartMs) {
  // If window already open, just focus it
  if (breakWindowId !== null) {
    try {
      await chrome.windows.update(breakWindowId, { focused: true });
      return;
    } catch (_) { breakWindowId = null; }
  }

  const url = chrome.runtime.getURL(
    `break/index.html?app=${encodeURIComponent(appName)}&start=${breakStartMs}&duration=${BREAK_DURATION_MS}`
  );
  const win = await chrome.windows.create({ url, type: 'popup', state: 'fullscreen', focused: true });
  breakWindowId = win.id;

  // Clean up reference when user closes window manually
  chrome.windows.onRemoved.addListener(function onRemoved(id) {
    if (id === breakWindowId) {
      breakWindowId = null;
      chrome.windows.onRemoved.removeListener(onRemoved);
    }
  });
}

async function closeBreakWindow() {
  if (breakWindowId === null) return;
  try { await chrome.windows.remove(breakWindowId); } catch (_) {}
  breakWindowId = null;
}

async function notifyDomainTabs(domain, message) {
  try {
    const { sites } = await getStorage();
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      const tabDomain = getDomain(tab.url);
      if (tab.id && tabDomain && matchSite(sites, tabDomain)?.domain === domain) {
        chrome.tabs.sendMessage(tab.id, message, () => chrome.runtime.lastError);
      }
    }
  } catch (_) {}
}

// ─── Message handlers ────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.action === 'getStatus') {
    handleGetStatus(msg.domain).then(reply).catch(() => reply({ tracked: false }));
    return true;
  }
  if (msg.action === 'getUsage') {
    handleGetUsage().then(reply).catch(() => reply({ sites: {}, apps: {} }));
    return true;
  }
  if (msg.action === 'getConnectionStatus') {
    reply({ nativeConnected: nativePort !== null });
    return false;
  }
  if (msg.action === 'breakComplete') {
    // Break page closed naturally after countdown
    handleBreakComplete(msg.appName).then(() => reply({})).catch(() => reply({}));
    return true;
  }
});

async function handleGetStatus(domain) {
  const { sites, tracking, currentDomain } = await getStorage();
  const site = matchSite(sites, domain);
  if (!site) return { tracked: false };

  const key = site.domain;
  const t = tracking[key];
  if (!t) return { tracked: true, onBreak: false };

  if (t.onBreak) {
    if (t.breakStartMs && Date.now() - t.breakStartMs >= BREAK_DURATION_MS) {
      const fresh = freshEntry();
      if (currentDomain === key) fresh.sessionStartMs = Date.now();
      tracking[key] = fresh;
      await chrome.storage.local.set({ tracking });
      return { tracked: true, onBreak: false };
    }
    return { tracked: true, onBreak: true, breakStartMs: t.breakStartMs, breakDurationMs: BREAK_DURATION_MS };
  }

  let ms = t.accumulatedMs || 0;
  if (t.sessionStartMs) ms += Date.now() - t.sessionStartMs;
  const limitMs = site.limitMinutes * 60000;

  if (ms >= limitMs) {
    tracking[key].accumulatedMs  = ms;
    tracking[key].sessionStartMs = null;
    tracking[key].onBreak        = true;
    tracking[key].breakStartMs   = Date.now();
    await chrome.storage.local.set({ tracking });
    return { tracked: true, onBreak: true, breakStartMs: tracking[key].breakStartMs, breakDurationMs: BREAK_DURATION_MS };
  }

  return { tracked: true, onBreak: false, totalMs: ms, limitMs };
}

async function handleGetUsage() {
  const { sites, tracking, currentDomain, apps, appTracking, currentApp } = await getStorage();
  const sitesOut = {};
  const appsOut  = {};

  for (const site of sites) {
    const t = tracking[site.domain];
    let ms = t?.accumulatedMs || 0;
    if (t?.sessionStartMs && currentDomain === site.domain) ms += Date.now() - t.sessionStartMs;
    sitesOut[site.domain] = { totalMs: ms, limitMs: site.limitMinutes * 60000, onBreak: !!(t?.onBreak) };
  }

  for (const app of apps) {
    const t = appTracking[app.name];
    let ms = t?.accumulatedMs || 0;
    if (t?.sessionStartMs && currentApp?.toLowerCase() === app.name.toLowerCase()) ms += Date.now() - t.sessionStartMs;
    appsOut[app.name] = { totalMs: ms, limitMs: app.limitMinutes * 60000, onBreak: !!(t?.onBreak) };
  }

  return { sites: sitesOut, apps: appsOut };
}

async function handleBreakComplete(appName) {
  const { apps, appTracking, currentApp } = await getStorage();
  const app = apps.find(a => a.name.toLowerCase() === (appName || '').toLowerCase());
  if (!app) return;
  const fresh = freshEntry();
  if (currentApp?.toLowerCase() === app.name.toLowerCase()) fresh.sessionStartMs = Date.now();
  appTracking[app.name] = fresh;
  await chrome.storage.local.set({ appTracking });
  sendNativeMessage({ type: 'unblockApp', app: app.name });
  breakWindowId = null;
}
