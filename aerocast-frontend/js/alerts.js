/*
 * AQI alerts, stored in this browser only (localStorage).
 * Rule: { id, key, query, name, type: "live" | "forecast", threshold, enabled, state }
 * A live rule fires when the station's AQI goes above the threshold; a forecast rule fires when
 * one of the next 3 days has at least a FORECAST_TRIGGER chance of going above it.
 * There is no push server, so rules are only checked while an AeroCast tab is open (every 10
 * minutes, shared across tabs).
 */
window.Alerts = (function () {
  'use strict';
  if (!window.API || !window.AQI) return null;

  const KEY = 'aerocast.alerts.v1';
  const LAST_CHECK = 'aerocast.alerts.lastCheck';
  const INTERVAL = 10 * 60 * 1000;
  const MAX = 20;
  const THRESHOLDS = [50, 100, 150, 200, 300];

  const read = (k, fallback) => {
    try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; } catch (e) { return fallback; }
  };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } };

  function list() { return read(KEY, []).filter((r) => r && r.id && r.query); }
  function save(rules) {
    write(KEY, rules);
    window.dispatchEvent(new CustomEvent('alerts:change', { detail: rules }));
  }

  function add({ key, query, name, type = 'live', threshold = 100 }) {
    const rules = list();
    if (rules.some((r) => r.key === key && r.type === type && r.threshold === threshold)) return { ok: true, duplicate: true };
    if (rules.length >= MAX) return { ok: false, reason: `You can have up to ${MAX} alerts.` };
    const rule = { id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), key, query, name, type, threshold: Number(threshold), enabled: true, state: {} };
    rules.push(rule);
    save(rules);
    setTimeout(() => check(true), 300); // check the new rule straight away
    return { ok: true, rule };
  }
  function remove(id) { save(list().filter((r) => r.id !== id)); }
  function toggle(id) { save(list().map((r) => (r.id === id ? { ...r, enabled: !r.enabled, state: {} } : r))); }

  const FORECAST_TRIGGER = 0.3;
  const describe = (r) => `${r.type === 'live' ? 'Live AQI goes above' : `Forecast gives a ${FORECAST_TRIGGER * 100}%+ chance of going above`} ${r.threshold} (${AQI.bandFor(r.threshold + 1).name})`;

  /* Notifications and pop-ups */

  const supported = 'Notification' in window;
  const permission = () => (supported ? Notification.permission : 'unsupported');
  async function requestPermission() {
    if (!supported || Notification.permission !== 'default') return permission();
    try { return await Notification.requestPermission(); } catch (e) { return permission(); }
  }

  let stack = null;
  function toast(html, link) {
    if (!stack) {
      stack = document.createElement('div');
      stack.className = 'toast-stack';
      stack.setAttribute('role', 'status');
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = 'aq-toast';
    el.innerHTML = `<span class="aq-toast-icon" aria-hidden="true">🔔</span><div class="aq-toast-body">${html}
      ${link ? `<a href="${link}">View reading</a>` : ''}</div>
      <button class="aq-toast-close" type="button" aria-label="Dismiss">&times;</button>`;
    el.querySelector('.aq-toast-close').addEventListener('click', () => el.remove());
    stack.appendChild(el);
    setTimeout(() => el.classList.add('is-leaving'), 12000);
    setTimeout(() => el.remove(), 12600);
  }

  function fire(rule, title, body) {
    const link = 'live.html?city=' + encodeURIComponent(rule.query);
    toast(`<strong>${AQI.esc(title)}</strong><span>${AQI.esc(body)}</span>`, link);
    if (permission() === 'granted') {
      try {
        const n = new Notification(title, { body, icon: 'assets/icon.svg', tag: rule.id });
        n.onclick = () => { window.focus(); location.href = link; n.close(); };
      } catch (e) { /* some browsers only allow notifications from a service worker */ }
    }
  }

  /* Checking */

  let running = false;

  async function checkRule(rule) {
    if (rule.type === 'live') {
      const d = await API.live({ city: rule.query });
      const aqi = Number(d.aqi);
      const above = aqi > rule.threshold;
      const state = { ...rule.state, lastAqi: aqi, checkedAt: Date.now() };
      if (above && !rule.state.above) {
        fire(rule, `${d.city}: AQI ${Math.round(aqi)}`, `Now ${AQI.bandFor(aqi).name}, above your alert level of ${rule.threshold}.`);
        state.firedAt = Date.now();
      }
      state.above = above;
      return state;
    }
    const f = await API.forecast({ city: rule.query });
    const chanceOf = (day) => AQI.chanceAbove(day.quantiles, rule.threshold);
    const hit = (f.days || []).find((day) => {
      const p = chanceOf(day);
      return p != null ? p >= FORECAST_TRIGGER : Number(day.aqi) > rule.threshold;
    });
    const state = { ...rule.state, checkedAt: Date.now(), lastAqi: hit ? Number(hit.aqi) : null };
    if (hit && rule.state.firedFor !== hit.date) {
      const when = AQI.dayLabel(hit.date, 'long');
      const p = chanceOf(hit);
      const body = p != null
        ? `${AQI.fmtChance(p)} chance of going above your alert level of ${rule.threshold} (forecast AQI ${Math.round(hit.aqi)}).`
        : `Forecast AQI ${Math.round(hit.aqi)}, above your alert level of ${rule.threshold}.`;
      fire(rule, `${f.city}: ${when} could reach ${AQI.bandFor(rule.threshold + 1).name.toLowerCase()}`, body);
      state.firedFor = hit.date;
      state.firedAt = Date.now();
    }
    if (!hit) state.firedFor = null;
    return state;
  }

  /* force: check now even if another tab checked recently (used after adding a rule or "Check now"). */
  async function check(force) {
    if (running) return;
    const rules = list().filter((r) => r.enabled);
    if (!rules.length) return;
    if (!force && Date.now() - read(LAST_CHECK, 0) < INTERVAL) return;
    write(LAST_CHECK, Date.now()); // claim this round so other tabs skip it
    running = true;
    try {
      const updates = {};
      for (const rule of rules) {
        try { updates[rule.id] = await checkRule(rule); } catch (e) { updates[rule.id] = { ...rule.state, error: e.message || 'Check failed', checkedAt: Date.now() }; }
      }
      // Re-read before saving, in case the rules were edited while we were checking.
      save(list().map((r) => (updates[r.id] ? { ...r, state: updates[r.id] } : r)));
    } finally {
      running = false;
    }
  }

  setTimeout(() => check(false), 5000);
  setInterval(() => { if (!document.hidden) check(false); }, 60 * 1000);

  /* One-click alert button (Live page) */

  function bindQuickAlert(btn, getPlace) {
    const find = (p) => list().find((r) => r.key === p.key && r.type === 'live');
    const sync = () => {
      const p = getPlace();
      const rule = p && find(p);
      btn.disabled = !p;
      btn.classList.toggle('is-saved', !!rule);
      btn.setAttribute('aria-pressed', String(!!rule));
      btn.textContent = rule ? `🔔 Alert on (>${rule.threshold})` : '🔔 Alert me';
      btn.title = rule ? 'Remove this alert' : 'Notify me when the AQI here goes above 100';
    };
    btn.addEventListener('click', async () => {
      const p = getPlace();
      if (!p) return;
      const rule = find(p);
      if (rule) {
        remove(rule.id);
        toast(`<strong>Alert removed</strong><span>${AQI.esc(p.name)}</span>`);
      } else {
        await requestPermission();
        const res = add({ ...p, type: 'live', threshold: 100 });
        if (!res.ok) { toast(`<strong>${AQI.esc(res.reason)}</strong>`); return; }
        toast(`<strong>Alert set for ${AQI.esc(p.name)}</strong><span>We'll notify you when the AQI goes above 100 while AeroCast is open. Change it in <a href="places.html#alerts">My places</a>.</span>`);
      }
      sync();
    });
    window.addEventListener('alerts:change', sync);
    sync();
    return sync;
  }

  window.addEventListener('storage', (e) => {
    if (e.key === KEY) window.dispatchEvent(new CustomEvent('alerts:change', { detail: list() }));
  });

  return { list, add, remove, toggle, describe, check, permission, requestPermission, supported, toast, bindQuickAlert, THRESHOLDS, INTERVAL, LAST_CHECK };
})();
