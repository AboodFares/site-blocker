(() => {
  'use strict';

  // ─── Storage helpers ─────────────────────────────────────────────────────────

  async function getSites() {
    const { sites = [] } = await chrome.storage.local.get('sites');
    return sites;
  }

  async function setSites(sites) {
    await chrome.storage.local.set({ sites });
  }

  async function getUsage() {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'getUsage' }, (res) => {
        resolve(res || {});
      });
    });
  }

  // ─── Utilities ───────────────────────────────────────────────────────────────

  function fmtTime(ms) {
    const totalSecs = Math.floor(ms / 1000);
    const h = Math.floor(totalSecs / 3600);
    const m = Math.floor((totalSecs % 3600) / 60);
    const s = totalSecs % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function cleanDomain(raw) {
    return raw
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/[/?#].*$/, '');
  }

  function faviconUrl(domain) {
    return `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
  }

  function cycleLabel() {
    return 'Time browsed in the current cycle (resets after each break)';
  }

  // ─── Status dot ──────────────────────────────────────────────────────────────

  async function updateStatusDot() {
    const usage = await getUsage();
    const dot = document.getElementById('status-dot');
    const label = document.getElementById('status-label');

    const anyBreak = Object.values(usage).some((u) => u.onBreak);
    const anyActive = Object.values(usage).some((u) => u.totalMs > 0);

    dot.className = 'status-dot' + (anyBreak ? ' break' : anyActive ? ' active' : '');
    label.textContent = anyBreak
      ? 'On break — overlay active'
      : anyActive
      ? 'Tracking active'
      : 'Idle';
  }

  // ─── Render sites list ───────────────────────────────────────────────────────

  function renderSites(sites) {
    const list = document.getElementById('sites-list');
    const empty = document.getElementById('sites-empty');

    if (sites.length === 0) {
      list.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    list.innerHTML = sites
      .map(
        (site) => `
        <div class="site-item" data-domain="${site.domain}">
          <img class="site-favicon"
            src="${faviconUrl(site.domain)}"
            alt=""
            onerror="this.style.visibility='hidden'">
          <div class="site-info">
            <div class="site-domain">${site.domain}</div>
            <div class="site-meta">
              <span class="site-limit-label">Break every <strong>${site.limitMinutes} min</strong></span>
            </div>
          </div>
          <div class="site-actions">
            <button class="btn btn--ghost btn-edit" data-domain="${site.domain}" title="Edit limit">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
              </svg>
            </button>
            <button class="btn btn--danger btn-delete" data-domain="${site.domain}" title="Remove site">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6l-1 14H6L5 6"/>
                <path d="M10 11v6M14 11v6"/>
                <path d="M9 6V4h6v2"/>
              </svg>
            </button>
          </div>
        </div>
      `
      )
      .join('');

    // Delete
    list.querySelectorAll('.btn-delete').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const domain = btn.dataset.domain;
        const sites = await getSites();
        await setSites(sites.filter((s) => s.domain !== domain));
        await render();
      });
    });

    // Inline edit
    list.querySelectorAll('.btn-edit').forEach((btn) => {
      btn.addEventListener('click', () => {
        const domain = btn.dataset.domain;
        const item = list.querySelector(`.site-item[data-domain="${domain}"]`);
        if (!item) return;

        // Toggle off if already editing
        if (item.querySelector('.site-edit-wrap')) {
          item.querySelector('.site-edit-wrap').remove();
          return;
        }

        const site = sites.find((s) => s.domain === domain);
        const wrap = document.createElement('div');
        wrap.className = 'site-edit-wrap';
        wrap.innerHTML = `
          <input class="site-edit-input" type="number" value="${site.limitMinutes}" min="1" max="1440" />
          <span style="font-size:12px;color:var(--text-dim)">min</span>
          <button class="btn btn--save btn-save-limit">Save</button>
          <button class="btn btn--ghost btn-cancel-edit">Cancel</button>
        `;
        item.querySelector('.site-info').appendChild(wrap);

        const input = wrap.querySelector('.site-edit-input');
        input.focus();
        input.select();

        wrap.querySelector('.btn-cancel-edit').addEventListener('click', () => wrap.remove());
        wrap.querySelector('.btn-save-limit').addEventListener('click', async () => {
          const val = parseInt(input.value);
          if (!val || val < 1) return;
          const all = await getSites();
          const s = all.find((s) => s.domain === domain);
          if (s) s.limitMinutes = val;
          await setSites(all);
          await render();
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') wrap.querySelector('.btn-save-limit').click();
          if (e.key === 'Escape') wrap.remove();
        });
      });
    });
  }

  // ─── Render usage ────────────────────────────────────────────────────────────

  async function renderUsage(sites) {
    const usageList = document.getElementById('usage-list');
    const usageEmpty = document.getElementById('usage-empty');
    document.getElementById('today-date').textContent = cycleLabel();

    if (sites.length === 0) {
      usageList.innerHTML = '';
      usageEmpty.hidden = false;
      return;
    }

    const usage = await getUsage();
    const hasAny = Object.values(usage).some((u) => u.totalMs > 0 || u.onBreak);

    if (!hasAny) {
      usageList.innerHTML = '';
      usageEmpty.hidden = false;
      return;
    }
    usageEmpty.hidden = true;

    usageList.innerHTML = sites
      .map((site) => {
        const u = usage[site.domain] || { totalMs: 0, limitMs: site.limitMinutes * 60000, onBreak: false };
        const pct = Math.min(100, (u.totalMs / u.limitMs) * 100);
        const fillClass = pct >= 100 ? 'done' : pct >= 75 ? 'warn' : '';
        return `
          <div class="usage-item">
            <img class="usage-favicon"
              src="${faviconUrl(site.domain)}"
              alt=""
              onerror="this.style.visibility='hidden'">
            <div class="usage-info">
              <div class="usage-domain">
                ${site.domain}
                ${u.onBreak ? '<span class="badge badge--break">On Break</span>' : ''}
                <span class="usage-numbers">${fmtTime(u.totalMs)} / ${site.limitMinutes}m cycle</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${fillClass}" style="width:${pct.toFixed(1)}%"></div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // ─── Master render ───────────────────────────────────────────────────────────

  async function render() {
    const sites = await getSites();
    renderSites(sites);
    await renderUsage(sites);
    await updateStatusDot();
  }

  // ─── Add site ────────────────────────────────────────────────────────────────

  function showError(msg) {
    const el = document.getElementById('form-error');
    el.textContent = msg;
    el.hidden = false;
    setTimeout(() => (el.hidden = true), 4000);
  }

  async function addSite() {
    const domainInput = document.getElementById('domain-input');
    const limitInput = document.getElementById('limit-input');

    const domain = cleanDomain(domainInput.value);
    const limitMinutes = parseInt(limitInput.value, 10);

    if (!domain) { showError('Please enter a domain name.'); return; }
    if (!limitMinutes || limitMinutes < 1) { showError('Please enter a time limit (minimum 1 minute).'); return; }
    if (!/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(domain)) {
      showError('That doesn\'t look like a valid domain. Try something like reddit.com');
      return;
    }

    const sites = await getSites();
    if (sites.some((s) => s.domain === domain)) {
      showError(`${domain} is already being tracked.`);
      return;
    }

    sites.push({ domain, limitMinutes });
    await setSites(sites);

    domainInput.value = '';
    limitInput.value = '';
    domainInput.focus();

    await render();
  }

  // ─── Wire up UI ──────────────────────────────────────────────────────────────

  document.getElementById('add-btn').addEventListener('click', addSite);

  document.getElementById('domain-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('limit-input').focus();
  });
  document.getElementById('limit-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addSite();
  });

  // ─── Boot ────────────────────────────────────────────────────────────────────

  render();
  // Refresh every 10 s so usage bars stay live
  setInterval(render, 10_000);
})();
