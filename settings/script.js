(() => {
  'use strict';

  // ─── Storage helpers ─────────────────────────────────────────────────────────

  async function getSites() {
    const { sites = [] } = await chrome.storage.local.get('sites');
    return sites;
  }
  async function setSites(sites) { await chrome.storage.local.set({ sites }); }

  async function getApps() {
    const { apps = [] } = await chrome.storage.local.get('apps');
    return apps;
  }
  async function setApps(apps) { await chrome.storage.local.set({ apps }); }

  async function getUsage() {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ action: 'getUsage' }, res =>
        resolve(res || { sites: {}, apps: {} })
      );
    });
  }

  async function getConnectionStatus() {
    return new Promise(resolve => {
      chrome.runtime.sendMessage({ action: 'getConnectionStatus' }, res =>
        resolve(res || { nativeConnected: false })
      );
    });
  }

  // ─── Utilities ───────────────────────────────────────────────────────────────

  function fmtTime(ms) {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${sec}s`;
    return `${sec}s`;
  }

  function cleanDomain(raw) {
    return raw.trim().toLowerCase()
      .replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
  }

  function cleanAppName(raw) { return raw.trim(); }

  function faviconUrl(domain) {
    return `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
  }

  function cycleLabel() {
    return 'Time browsed in the current cycle (resets after each break)';
  }

  // ─── Edit icon SVG ───────────────────────────────────────────────────────────
  const EDIT_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
  </svg>`;
  const DELETE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
    <polyline points="3 6 5 6 21 6"/>
    <path d="M19 6l-1 14H6L5 6"/>
    <path d="M10 11v6M14 11v6"/>
    <path d="M9 6V4h6v2"/>
  </svg>`;

  // ─── Generic list renderer ───────────────────────────────────────────────────

  function buildItem({ label, sublabel, imgUrl, onDelete, onEdit }) {
    return `
      <div class="site-item" data-key="${label}">
        ${imgUrl
          ? `<img class="site-favicon" src="${imgUrl}" alt="" onerror="this.style.visibility='hidden'">`
          : `<div class="site-favicon app-icon-placeholder">${label.charAt(0)}</div>`}
        <div class="site-info">
          <div class="site-domain">${label}</div>
          <div class="site-meta"><span>${sublabel}</span></div>
        </div>
        <div class="site-actions">
          <button class="btn btn--ghost btn-edit" data-key="${label}" title="Edit">${EDIT_SVG}</button>
          <button class="btn btn--danger btn-delete" data-key="${label}" title="Remove">${DELETE_SVG}</button>
        </div>
      </div>`;
  }

  function bindListActions(container, getAll, setAll, findItem, limitField) {
    container.querySelectorAll('.btn-delete').forEach(btn => {
      btn.addEventListener('click', async () => {
        const key = btn.dataset.key;
        const all = await getAll();
        await setAll(all.filter(x => findItem(x) !== key));
        await render();
      });
    });

    container.querySelectorAll('.btn-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.key;
        const item = container.querySelector(`.site-item[data-key="${key}"]`);
        if (!item) return;
        if (item.querySelector('.site-edit-wrap')) { item.querySelector('.site-edit-wrap').remove(); return; }

        const wrap = document.createElement('div');
        wrap.className = 'site-edit-wrap';
        wrap.innerHTML = `
          <input class="site-edit-input" type="number" min="1" max="1440" />
          <span style="font-size:12px;color:var(--text-dim)">min</span>
          <button class="btn btn--save btn-save-limit">Save</button>
          <button class="btn btn--ghost btn-cancel-edit">Cancel</button>`;
        item.querySelector('.site-info').appendChild(wrap);

        const input = wrap.querySelector('.site-edit-input');

        getAll().then(all => {
          const found = all.find(x => findItem(x) === key);
          if (found) { input.value = found[limitField]; input.focus(); input.select(); }
        });

        wrap.querySelector('.btn-cancel-edit').addEventListener('click', () => wrap.remove());
        wrap.querySelector('.btn-save-limit').addEventListener('click', async () => {
          const val = parseInt(input.value);
          if (!val || val < 1) return;
          const all = await getAll();
          const found = all.find(x => findItem(x) === key);
          if (found) found[limitField] = val;
          await setAll(all);
          await render();
        });
        input.addEventListener('keydown', e => {
          if (e.key === 'Enter')  wrap.querySelector('.btn-save-limit').click();
          if (e.key === 'Escape') wrap.remove();
        });
      });
    });
  }

  // ─── Render sites list ───────────────────────────────────────────────────────

  function renderSites(sites) {
    const list  = document.getElementById('sites-list');
    const empty = document.getElementById('sites-empty');
    if (sites.length === 0) { list.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;
    list.innerHTML = sites.map(s => buildItem({
      label: s.domain,
      sublabel: `Break every <strong>${s.limitMinutes} min</strong>`,
      imgUrl: faviconUrl(s.domain),
    })).join('');
    bindListActions(list, getSites, setSites, x => x.domain, 'limitMinutes');
  }

  // ─── Render apps list ────────────────────────────────────────────────────────

  function renderApps(apps) {
    const list  = document.getElementById('apps-list');
    const empty = document.getElementById('apps-empty');
    if (apps.length === 0) { list.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;
    list.innerHTML = apps.map(a => buildItem({
      label: a.name,
      sublabel: `Break every <strong>${a.limitMinutes} min</strong>`,
      imgUrl: null,
    })).join('');
    bindListActions(list, getApps, setApps, x => x.name, 'limitMinutes');
  }

  // ─── Render usage ────────────────────────────────────────────────────────────

  async function renderUsage(sites, apps) {
    const usageList  = document.getElementById('usage-list');
    const usageEmpty = document.getElementById('usage-empty');
    document.getElementById('today-date').textContent = cycleLabel();

    if (sites.length === 0 && apps.length === 0) {
      usageList.innerHTML = ''; usageEmpty.hidden = false; return;
    }

    const usage    = await getUsage();
    const sUsage   = usage.sites || {};
    const aUsage   = usage.apps  || {};
    const hasAny   = [...Object.values(sUsage), ...Object.values(aUsage)]
                      .some(u => u.totalMs > 0 || u.onBreak);

    if (!hasAny) { usageList.innerHTML = ''; usageEmpty.hidden = false; return; }
    usageEmpty.hidden = true;

    const rows = [
      ...sites.map(site => {
        const u = sUsage[site.domain] || { totalMs: 0, limitMs: site.limitMinutes * 60000, onBreak: false };
        return usageRow({
          label: site.domain, imgUrl: faviconUrl(site.domain),
          totalMs: u.totalMs, limitMs: u.limitMs, onBreak: u.onBreak,
          limitMinutes: site.limitMinutes,
        });
      }),
      ...apps.map(app => {
        const u = aUsage[app.name] || { totalMs: 0, limitMs: app.limitMinutes * 60000, onBreak: false };
        return usageRow({
          label: app.name, imgUrl: null,
          totalMs: u.totalMs, limitMs: u.limitMs, onBreak: u.onBreak,
          limitMinutes: app.limitMinutes,
        });
      }),
    ];

    usageList.innerHTML = rows.join('');
  }

  function usageRow({ label, imgUrl, totalMs, limitMs, onBreak, limitMinutes }) {
    const pct       = Math.min(100, (totalMs / limitMs) * 100);
    const fillClass = pct >= 100 ? 'done' : pct >= 75 ? 'warn' : '';
    const img = imgUrl
      ? `<img class="usage-favicon" src="${imgUrl}" alt="" onerror="this.style.visibility='hidden'">`
      : `<div class="usage-favicon app-icon-placeholder">${label.charAt(0)}</div>`;
    return `
      <div class="usage-item">
        ${img}
        <div class="usage-info">
          <div class="usage-domain">
            ${label}
            ${onBreak ? '<span class="badge badge--break">On Break</span>' : ''}
            <span class="usage-numbers">${fmtTime(totalMs)} / ${limitMinutes}m cycle</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill ${fillClass}" style="width:${pct.toFixed(1)}%"></div>
          </div>
        </div>
      </div>`;
  }

  // ─── Native host status ───────────────────────────────────────────────────────

  async function updateNativeStatus() {
    const extId    = chrome.runtime.id;
    const hostPath = `/Users/${getUsername()}/site-blocker/host`;

    document.getElementById('ext-id').textContent = extId;
    document.getElementById('install-cmd').textContent =
      `bash "${hostPath}/install.sh" ${extId}`;

    const { nativeConnected } = await getConnectionStatus();
    const dot   = document.getElementById('native-dot');
    const label = document.getElementById('native-label');
    dot.className   = 'status-dot' + (nativeConnected ? ' active' : '');
    label.textContent = nativeConnected
      ? 'Native host connected — app tracking is active'
      : 'Native host not connected — run the install command below';
  }

  function getUsername() {
    // Best-effort extraction from the extension path
    try {
      const url  = chrome.runtime.getURL('');
      const match = url.match(/\/Users\/([^/]+)\//);
      return match ? match[1] : '~';
    } catch { return '~'; }
  }

  // ─── Header status dot ────────────────────────────────────────────────────────

  async function updateStatusDot() {
    const usage = await getUsage();
    const all   = [...Object.values(usage.sites || {}), ...Object.values(usage.apps || {})];
    const dot   = document.getElementById('status-dot');
    const label = document.getElementById('status-label');
    const anyBreak  = all.some(u => u.onBreak);
    const anyActive = all.some(u => u.totalMs > 0);
    dot.className   = 'status-dot' + (anyBreak ? ' break' : anyActive ? ' active' : '');
    label.textContent = anyBreak ? 'On break — overlay active'
      : anyActive ? 'Tracking active' : 'Idle';
  }

  // ─── Master render ───────────────────────────────────────────────────────────

  async function render() {
    const [sites, apps] = await Promise.all([getSites(), getApps()]);
    renderSites(sites);
    renderApps(apps);
    await renderUsage(sites, apps);
    await updateStatusDot();
    await updateNativeStatus();
  }

  // ─── Add site ────────────────────────────────────────────────────────────────

  function showError(id, msg) {
    const el = document.getElementById(id);
    el.textContent = msg; el.hidden = false;
    setTimeout(() => (el.hidden = true), 4000);
  }

  async function addSite() {
    const dEl = document.getElementById('domain-input');
    const lEl = document.getElementById('limit-input');
    const domain       = cleanDomain(dEl.value);
    const limitMinutes = parseInt(lEl.value, 10);
    if (!domain) { showError('form-error', 'Please enter a domain name.'); return; }
    if (!limitMinutes || limitMinutes < 1) { showError('form-error', 'Please enter a time limit (minimum 1 minute).'); return; }
    if (!/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(domain)) {
      showError('form-error', "That doesn't look like a valid domain (e.g. reddit.com)"); return;
    }
    const sites = await getSites();
    if (sites.some(s => s.domain === domain)) { showError('form-error', `${domain} is already tracked.`); return; }
    sites.push({ domain, limitMinutes });
    await setSites(sites);
    dEl.value = ''; lEl.value = ''; dEl.focus();
    await render();
  }

  async function addApp() {
    const nEl = document.getElementById('app-input');
    const lEl = document.getElementById('app-limit-input');
    const name         = cleanAppName(nEl.value);
    const limitMinutes = parseInt(lEl.value, 10);
    if (!name) { showError('app-form-error', 'Please enter an app name.'); return; }
    if (!limitMinutes || limitMinutes < 1) { showError('app-form-error', 'Please enter a time limit (minimum 1 minute).'); return; }
    const apps = await getApps();
    if (apps.some(a => a.name.toLowerCase() === name.toLowerCase())) {
      showError('app-form-error', `${name} is already tracked.`); return;
    }
    apps.push({ name, limitMinutes });
    await setApps(apps);
    nEl.value = ''; lEl.value = ''; nEl.focus();
    await render();
  }

  // ─── Wire up UI ──────────────────────────────────────────────────────────────

  document.getElementById('add-btn').addEventListener('click', addSite);
  document.getElementById('domain-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('limit-input').focus();
  });
  document.getElementById('limit-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') addSite();
  });

  document.getElementById('add-app-btn').addEventListener('click', addApp);
  document.getElementById('app-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('app-limit-input').focus();
  });
  document.getElementById('app-limit-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') addApp();
  });

  // ─── App icon placeholder CSS ────────────────────────────────────────────────

  const style = document.createElement('style');
  style.textContent = `
    .app-icon-placeholder {
      display: flex; align-items: center; justify-content: center;
      font-size: 14px; font-weight: 700;
      background: linear-gradient(135deg, rgba(244,114,182,0.25), rgba(139,92,246,0.25));
      color: #f472b6; border: 1px solid rgba(244,114,182,0.3);
      width: 28px; height: 28px; border-radius: 6px;
      text-transform: uppercase; flex-shrink: 0;
    }
  `;
  document.head.appendChild(style);

  // ─── Boot ────────────────────────────────────────────────────────────────────

  render();
  setInterval(render, 10_000);
})();
