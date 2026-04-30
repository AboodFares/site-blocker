(() => {
  'use strict';

  // ─── State ──────────────────────────────────────────────────────────────────

  let overlayEl = null;
  let styleEl = null;
  let countdownInterval = null;
  let msgInterval = null;
  let pollInterval = null;
  let overlayActive = false;

  const BREAK_MESSAGES = [
    'Take a deep breath',
    'Rest your eyes — look at something far away',
    'Grab a glass of water',
    'Stand up and stretch',
    'You\'ve earned this break!',
    'Step away from the screen',
    'Give your mind a rest',
    'Check in with yourself',
    'Roll your shoulders back',
    'Smile — you\'re doing great',
  ];

  // ─── Polling ─────────────────────────────────────────────────────────────────

  function startPolling() {
    checkStatus();
    pollInterval = setInterval(checkStatus, 5000);
  }

  async function checkStatus() {
    try {
      const domain = location.hostname.replace(/^www\./, '');
      const res = await chrome.runtime.sendMessage({ action: 'getStatus', domain });
      if (!res) return;
      if (res.onBreak && !overlayActive) {
        showOverlay(res.breakStartMs, res.breakDurationMs);
      } else if (!res.onBreak && overlayActive) {
        hideOverlay();
      }
    } catch (_) {
      // Extension reloaded or context invalidated
    }
  }

  // ─── Messages from background ────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.action === 'showOverlay') checkStatus();
    if (msg.action === 'hideOverlay') hideOverlay();
  });

  // ─── Overlay rendering ────────────────────────────────────────────────────────

  function showOverlay(breakStartMs, breakDurationMs) {
    if (overlayActive) return;
    overlayActive = true;

    injectStyles();

    overlayEl = document.createElement('div');
    overlayEl.id = 'ft-overlay';
    overlayEl.innerHTML = buildHTML();
    document.documentElement.appendChild(overlayEl);

    // Force reflow so CSS transitions fire
    overlayEl.getBoundingClientRect();
    overlayEl.classList.add('ft-visible');

    spawnParticles();
    startCountdown(breakStartMs, breakDurationMs);
    startMessageRotation();
  }

  function hideOverlay() {
    overlayActive = false;
    stopCountdown();
    stopMessageRotation();

    if (overlayEl) {
      overlayEl.classList.remove('ft-visible');
      setTimeout(() => {
        overlayEl?.remove();
        overlayEl = null;
      }, 600);
    }
    if (styleEl) {
      styleEl.remove();
      styleEl = null;
    }
  }

  // ─── Countdown ────────────────────────────────────────────────────────────────

  const RADIUS = 110;
  const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

  function startCountdown(breakStartMs, breakDurationMs) {
    tick();
    countdownInterval = setInterval(tick, 1000);

    function tick() {
      const elapsed = Date.now() - breakStartMs;
      const remaining = Math.max(0, breakDurationMs - elapsed);
      const fraction = remaining / breakDurationMs;

      const mins = Math.floor(remaining / 60000);
      const secs = Math.floor((remaining % 60000) / 1000);
      const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

      const timerEl = document.getElementById('ft-time');
      if (timerEl) timerEl.textContent = timeStr;

      const ringEl = document.getElementById('ft-ring');
      if (ringEl) {
        ringEl.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - fraction));
      }

      if (remaining === 0) stopCountdown();
    }
  }

  function stopCountdown() {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  }

  // ─── Message rotation ────────────────────────────────────────────────────────

  let msgIdx = 0;

  function startMessageRotation() {
    msgInterval = setInterval(() => {
      const el = document.getElementById('ft-msg');
      if (!el) return;
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(() => {
        msgIdx = (msgIdx + 1) % BREAK_MESSAGES.length;
        el.textContent = BREAK_MESSAGES[msgIdx];
        el.style.opacity = '1';
        el.style.transform = 'translateY(0)';
      }, 500);
    }, 7000);
  }

  function stopMessageRotation() {
    if (msgInterval) {
      clearInterval(msgInterval);
      msgInterval = null;
    }
  }

  // ─── Particles ────────────────────────────────────────────────────────────────

  function spawnParticles() {
    const container = document.getElementById('ft-particles');
    if (!container) return;
    for (let i = 0; i < 24; i++) {
      const p = document.createElement('span');
      const size = 3 + Math.random() * 7;
      p.className = 'ft-particle';
      p.style.cssText = [
        `left:${Math.random() * 100}%`,
        `top:${Math.random() * 100}%`,
        `width:${size}px`,
        `height:${size}px`,
        `animation-delay:${(Math.random() * 10).toFixed(2)}s`,
        `animation-duration:${(8 + Math.random() * 10).toFixed(2)}s`,
        `opacity:${(0.15 + Math.random() * 0.5).toFixed(2)}`,
      ].join(';');
      container.appendChild(p);
    }
  }

  // ─── HTML ─────────────────────────────────────────────────────────────────────

  const CENTER = 130;

  function buildHTML() {
    return `
      <div class="ft-grid"></div>
      <div id="ft-particles"></div>

      <div class="ft-card">
        <div class="ft-header">
          <svg class="ft-logo-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/>
            <polyline points="12 6 12 12 16 14"/>
          </svg>
          <span class="ft-label">Focus Timer</span>
        </div>

        <h1 class="ft-title">Break<br><em>Time</em></h1>
        <p class="ft-sub">You've been browsing for a while — time to recharge.</p>

        <div class="ft-ring-wrap">
          <svg width="${CENTER * 2}" height="${CENTER * 2}" class="ft-svg">
            <defs>
              <linearGradient id="ft-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#a78bfa"/>
                <stop offset="50%" stop-color="#818cf8"/>
                <stop offset="100%" stop-color="#60a5fa"/>
              </linearGradient>
            </defs>
            <!-- Track -->
            <circle cx="${CENTER}" cy="${CENTER}" r="${RADIUS}"
              fill="none" stroke="rgba(99,102,241,0.18)" stroke-width="10"/>
            <!-- Progress ring (drains clockwise from top) -->
            <circle id="ft-ring"
              cx="${CENTER}" cy="${CENTER}" r="${RADIUS}"
              fill="none"
              stroke="url(#ft-grad)"
              stroke-width="10"
              stroke-linecap="round"
              stroke-dasharray="${CIRCUMFERENCE.toFixed(2)}"
              stroke-dashoffset="0"
              transform="rotate(-90 ${CENTER} ${CENTER})"
              style="filter:drop-shadow(0 0 10px rgba(139,92,246,0.9));transition:stroke-dashoffset 0.95s linear"/>
          </svg>
          <div class="ft-timer-inner">
            <div id="ft-time" class="ft-time">5:00</div>
            <div class="ft-time-unit">remaining</div>
          </div>
        </div>

        <p id="ft-msg" class="ft-msg">${BREAK_MESSAGES[0]}</p>

        <div class="ft-dots">
          <span></span><span></span><span></span>
        </div>
      </div>
    `;
  }

  // ─── Styles ───────────────────────────────────────────────────────────────────

  function injectStyles() {
    styleEl = document.createElement('style');
    styleEl.textContent = `
      #ft-overlay {
        all: initial !important;
        position: fixed !important;
        inset: 0 !important;
        z-index: 2147483647 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        background: #07071a !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif !important;
        overflow: hidden !important;
        opacity: 0 !important;
        transition: opacity 0.5s ease !important;
      }
      #ft-overlay.ft-visible { opacity: 1 !important; }

      /* ── Animated grid ── */
      .ft-grid {
        position: absolute !important;
        inset: 0 !important;
        background-image:
          linear-gradient(rgba(99,102,241,0.09) 1px, transparent 1px),
          linear-gradient(90deg, rgba(99,102,241,0.09) 1px, transparent 1px) !important;
        background-size: 56px 56px !important;
        animation: ft-grid-drift 18s linear infinite !important;
      }
      @keyframes ft-grid-drift {
        from { background-position: 0 0; }
        to   { background-position: 56px 56px; }
      }

      /* ── Particles ── */
      #ft-particles {
        position: absolute !important;
        inset: 0 !important;
        pointer-events: none !important;
      }
      .ft-particle {
        position: absolute !important;
        border-radius: 50% !important;
        background: radial-gradient(circle, rgba(167,139,250,0.8), rgba(96,165,250,0.3)) !important;
        animation: ft-rise linear infinite !important;
      }
      @keyframes ft-rise {
        0%   { transform: translateY(0) translateX(0) scale(1); opacity: 0; }
        8%   { opacity: 1; }
        92%  { opacity: 1; }
        100% { transform: translateY(-110vh) translateX(calc((var(--drift,1)) * 60px)) scale(0.4); opacity: 0; }
      }

      /* ── Card ── */
      .ft-card {
        position: relative !important;
        z-index: 1 !important;
        text-align: center !important;
        padding: 48px 56px 40px !important;
        background: rgba(255,255,255,0.03) !important;
        border: 1px solid rgba(255,255,255,0.07) !important;
        border-radius: 32px !important;
        backdrop-filter: blur(12px) !important;
        box-shadow: 0 32px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(139,92,246,0.15) !important;
        animation: ft-card-in 0.6s cubic-bezier(0.16,1,0.3,1) both !important;
      }
      @keyframes ft-card-in {
        from { transform: scale(0.92) translateY(24px); opacity: 0; }
        to   { transform: scale(1) translateY(0); opacity: 1; }
      }

      /* ── Header badge ── */
      .ft-header {
        display: inline-flex !important;
        align-items: center !important;
        gap: 7px !important;
        padding: 6px 14px !important;
        border-radius: 999px !important;
        background: rgba(99,102,241,0.15) !important;
        border: 1px solid rgba(99,102,241,0.3) !important;
        margin-bottom: 24px !important;
        color: #a5b4fc !important;
      }
      .ft-logo-icon {
        width: 16px !important; height: 16px !important;
        stroke: #a5b4fc !important;
      }
      .ft-label {
        font-size: 12px !important;
        font-weight: 600 !important;
        letter-spacing: 0.06em !important;
        text-transform: uppercase !important;
        color: #a5b4fc !important;
      }

      /* ── Title ── */
      .ft-title {
        font-size: 56px !important;
        font-weight: 900 !important;
        line-height: 1.05 !important;
        margin: 0 0 12px !important;
        background: linear-gradient(135deg, #e0e7ff 0%, #a78bfa 50%, #60a5fa 100%) !important;
        -webkit-background-clip: text !important;
        -webkit-text-fill-color: transparent !important;
        background-clip: text !important;
        letter-spacing: -2px !important;
      }
      .ft-title em {
        font-style: italic !important;
        background: linear-gradient(135deg, #a78bfa, #f472b6) !important;
        -webkit-background-clip: text !important;
        -webkit-text-fill-color: transparent !important;
        background-clip: text !important;
      }
      .ft-sub {
        font-size: 14px !important;
        color: rgba(255,255,255,0.38) !important;
        margin: 0 0 32px !important;
        line-height: 1.5 !important;
        max-width: 280px !important;
      }

      /* ── Ring ── */
      .ft-ring-wrap {
        position: relative !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        margin-bottom: 32px !important;
      }
      .ft-svg { display: block !important; }
      .ft-timer-inner {
        position: absolute !important;
        inset: 0 !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        justify-content: center !important;
      }
      .ft-time {
        font-size: 54px !important;
        font-weight: 800 !important;
        color: #fff !important;
        letter-spacing: -3px !important;
        line-height: 1 !important;
      }
      .ft-time-unit {
        font-size: 11px !important;
        color: rgba(255,255,255,0.3) !important;
        text-transform: uppercase !important;
        letter-spacing: 0.18em !important;
        margin-top: 5px !important;
      }

      /* ── Message ── */
      .ft-msg {
        font-size: 20px !important;
        font-weight: 500 !important;
        color: rgba(255,255,255,0.78) !important;
        margin: 0 0 28px !important;
        transition: opacity 0.45s ease, transform 0.45s ease !important;
      }

      /* ── Bouncing dots ── */
      .ft-dots {
        display: inline-flex !important;
        gap: 8px !important;
      }
      .ft-dots span {
        width: 8px !important;
        height: 8px !important;
        border-radius: 50% !important;
        background: linear-gradient(135deg, #a78bfa, #60a5fa) !important;
        animation: ft-bounce 1.5s ease-in-out infinite !important;
        display: block !important;
      }
      .ft-dots span:nth-child(2) { animation-delay: 0.18s !important; }
      .ft-dots span:nth-child(3) { animation-delay: 0.36s !important; }
      @keyframes ft-bounce {
        0%, 80%, 100% { transform: scale(0.7); opacity: 0.4; }
        40%           { transform: scale(1.25); opacity: 1; }
      }
    `;
    document.head.appendChild(styleEl);
  }

  // ─── Boot ─────────────────────────────────────────────────────────────────────

  startPolling();
})();
