/*
 * My places page: each saved place as a card with its live AQI and 3-day forecast.
 * Refreshes every 10 minutes while the tab is visible.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const REFRESH_MS = 10 * 60 * 1000;
  const QUICK = ['Kuala Lumpur', 'Singapore', 'Jakarta', 'Bangkok', 'Tokyo', 'London'];
  const POLLUTANT_NAMES = { pm25: 'PM2.5', pm10: 'PM10', o3: 'Ozone', no2: 'NO₂', so2: 'SO₂', co: 'CO' };

  const readings = new Map();  // key -> live reading
  const forecasts = new Map(); // key -> forecast
  const errors = new Map();    // key -> message
  let lastRefresh = 0;

  function msg(text) { $('placesMsg').textContent = text || ''; }

  /* Rendering */

  function sorted(items) {
    const mode = $('sortSelect').value;
    if (mode === 'mine') return items;
    const val = (p) => (readings.has(p.key) ? Number(readings.get(p.key).aqi) : null);
    return [...items].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va == null) return 1;
      if (vb == null) return -1;
      return mode === 'clean' ? va - vb : vb - va;
    });
  }

  function forecastHTML(f) {
    if (!f) return '<span class="text-secondary small">Forecast loading…</span>';
    return f.days.map((d) => {
      const b = AQI.bandFor(d.aqi);
      const label = AQI.dayLabel(d.date);
      return `<div class="lw-day" style="--day-color:${b.color}">
        <span class="lw-day-label">${AQI.esc(label)}</span>
        <span class="lw-day-value">${Math.round(d.aqi)}</span>
      </div>`;
    }).join('');
  }

  // One-line activity plan for this place, using the visitor's planner profile (js/planner.js).
  function planLine(d, f) {
    if (!window.Planner || !f || !f.days) return '';
    const profile = Planner.load();
    return `<p class="pc-plan" title="Your activity plan, from the Live page's planner">${AQI.esc(Planner.summary(d.aqi, f.days, profile))}</p>`;
  }

  function cardHTML(p, i, total, mine) {
    const d = readings.get(p.key);
    const err = errors.get(p.key);
    const moves = mine
      ? `<button class="pc-icon" type="button" data-move="-1" data-key="${AQI.esc(p.key)}" aria-label="Move ${AQI.esc(p.name)} earlier"${i === 0 ? ' disabled' : ''}>&larr;</button>
         <button class="pc-icon" type="button" data-move="1" data-key="${AQI.esc(p.key)}" aria-label="Move ${AQI.esc(p.name)} later"${i === total - 1 ? ' disabled' : ''}>&rarr;</button>`
      : '';
    const head = `<div class="pc-head">
        <h2 class="pc-name">${AQI.esc(d ? d.city : p.name)}</h2>
        <button class="pc-icon pc-remove" type="button" data-remove="${AQI.esc(p.key)}" aria-label="Remove ${AQI.esc(p.name)}" title="Remove">&times;</button>
      </div>`;
    if (err) {
      return `<article class="place-card is-error">${head}
        <p class="pc-error">${AQI.esc(err)}</p>
        <div class="pc-actions">${moves}</div></article>`;
    }
    if (!d) {
      return `<article class="place-card is-loading" aria-busy="true">${head}
        <div class="pc-skeleton"></div><div class="pc-skeleton short"></div></article>`;
    }
    const b = AQI.bandFor(d.aqi);
    const main = d.dominant && POLLUTANT_NAMES[d.dominant] ? `Main pollutant: ${POLLUTANT_NAMES[d.dominant]}` : '';
    const mapLink = d.geo ? `map.html?lat=${d.geo[0]}&lng=${d.geo[1]}&uid=${encodeURIComponent(d.uid)}` : 'map.html';
    return `<article class="place-card" style="--band:${b.color};--tint:${b.tint}">
      ${head}
      <p class="pc-updated">${d.time ? 'Updated ' + AQI.fmtTime(d.time) : ''}</p>
      <div class="pc-reading">
        <span class="pc-number">${Math.round(d.aqi)}</span>
        <span class="pc-band"><span class="dot" style="background:${b.color}"></span>${b.name}</span>
      </div>
      <p class="pc-main">${main}</p>
      <div class="pc-forecast">${forecastHTML(forecasts.get(p.key))}</div>
      ${planLine(d, forecasts.get(p.key))}
      <div class="pc-actions">
        <a class="btn btn-quiet btn-sm" href="live.html?city=${encodeURIComponent(p.query)}">Full reading</a>
        <a class="btn btn-quiet btn-sm" href="${mapLink}">On map</a>
        <span class="pc-moves">${moves}</span>
      </div>
    </article>`;
  }

  function render() {
    const items = Places.list();
    $('placesEmpty').hidden = items.length > 0;
    $('placesGrid').hidden = items.length === 0;
    const mine = $('sortSelect').value === 'mine';
    const list = sorted(items);
    $('placesGrid').innerHTML = list.map((p, i) => cardHTML(p, i, list.length, mine)).join('');
    renderSummary(items);
  }

  function renderSummary(items) {
    const loaded = items.filter((p) => readings.has(p.key)).map((p) => readings.get(p.key));
    if (loaded.length < 2) { $('placesSummary').textContent = ''; return; }
    const byAqi = [...loaded].sort((a, b) => a.aqi - b.aqi);
    const best = byAqi[0];
    const worst = byAqi[byAqi.length - 1];
    $('placesSummary').innerHTML =
      `Cleanest now: <strong style="color:${AQI.bandFor(best.aqi).color}">${AQI.esc(best.city)} (${Math.round(best.aqi)})</strong>` +
      ` &nbsp;&middot;&nbsp; Most polluted: <strong style="color:${AQI.bandFor(worst.aqi).color}">${AQI.esc(worst.city)} (${Math.round(worst.aqi)})</strong>`;
  }

  /* Data */

  async function loadPlace(p) {
    errors.delete(p.key);
    try {
      const d = await API.live({ city: p.query });
      readings.set(p.key, d);
      render();
      try {
        forecasts.set(p.key, await API.forecast({ city: p.query }));
      } catch (e) {
        forecasts.set(p.key, { days: [] });
      }
    } catch (e) {
      errors.set(p.key, e.message || 'Could not load this place right now.');
    }
    render();
  }

  function refreshAll() {
    lastRefresh = Date.now();
    readings.clear();
    forecasts.clear();
    render();
    Places.list().forEach(loadPlace);
    msg('');
  }

  /* Adding places */

  async function addByQuery(params, label) {
    const btn = $('addBtn');
    btn.disabled = true;
    msg(`Looking up ${label}…`);
    try {
      const d = await API.live(params);
      const place = Places.fromReading(d, params.city);
      if (Places.has(place.key)) { msg(`${d.city} is already in your places.`); return; }
      readings.set(place.key, d); // before add(), so the change event doesn't fetch it again
      const res = Places.add(place);
      if (!res.ok) { readings.delete(place.key); msg(res.reason); return; }
      $('addInput').value = '';
      msg(`Added ${d.city}.`);
      render();
      try { forecasts.set(place.key, await API.forecast({ city: place.query })); } catch (e) { forecasts.set(place.key, { days: [] }); }
      render();
    } catch (e) {
      msg(e.message || `No station found for "${label}".`);
    } finally {
      btn.disabled = false;
    }
  }

  $('addForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('addInput').value.trim();
    if (q) addByQuery({ city: q }, q);
  });

  $('addHere').addEventListener('click', () => {
    if (!navigator.geolocation) { msg('Your browser does not support location.'); return; }
    msg('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      // Rounded to about 1 km before it leaves the browser (as the Sources page says)
      (pos) => addByQuery({ lat: pos.coords.latitude.toFixed(2), lng: pos.coords.longitude.toFixed(2) }, 'your location'),
      () => msg("Location access is blocked. Allow it in your browser's site settings, or search for a city instead."),
      { timeout: 10000 }
    );
  });

  $('quickAdd').innerHTML = QUICK.map((c) => `<button class="chip" type="button" data-city="${AQI.esc(c)}">+ ${AQI.esc(c)}</button>`).join('');
  $('quickAdd').addEventListener('click', (e) => {
    const b = e.target.closest('[data-city]');
    if (b) addByQuery({ city: b.dataset.city }, b.dataset.city);
  });

  /* Card actions */

  $('placesGrid').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      Places.remove(rm.dataset.remove);
      readings.delete(rm.dataset.remove);
      forecasts.delete(rm.dataset.remove);
      msg('Place removed.');
      render();
      return;
    }
    const mv = e.target.closest('[data-move]');
    if (mv) {
      Places.move(mv.dataset.key, Number(mv.dataset.move));
      render();
      const again = document.querySelector(`[data-move="${mv.dataset.move}"][data-key="${CSS.escape(mv.dataset.key)}"]`);
      if (again && !again.disabled) again.focus();
    }
  });

  $('sortSelect').addEventListener('change', render);
  $('refreshBtn').addEventListener('click', refreshAll);

  // Changes made in another tab (or by a Save button elsewhere) show up here too.
  window.addEventListener('places:change', () => {
    Places.list().forEach((p) => { if (!readings.has(p.key) && !errors.has(p.key)) loadPlace(p); });
    render();
  });

  window.addEventListener('profile:change', render);

  /* Alerts (js/alerts.js) */

  function renderAlertForm() {
    const items = Places.list();
    $('alertPlaceSel').innerHTML = items.length
      ? items.map((p) => `<option value="${AQI.esc(p.key)}">${AQI.esc(p.name)}</option>`).join('')
      : '<option value="">Save a place first</option>';
    $('alertAdd').disabled = !items.length;
  }

  function renderNotify() {
    const perm = Alerts.permission();
    const text = {
      granted: '✅ Browser notifications on',
      denied: '🚫 Notifications blocked in browser settings: alerts show on the page instead',
      default: 'Notifications not allowed yet: alerts show on the page',
      unsupported: 'This browser has no notifications: alerts show on the page',
    }[perm];
    $('notifyStatus').textContent = text;
    $('notifyBtn').hidden = perm !== 'default';
  }

  function renderAlerts() {
    const rules = Alerts.list();
    const ago = (t) => {
      if (!t) return 'not checked yet';
      const m = Math.round((Date.now() - t) / 60000);
      return m < 1 ? 'checked just now' : `checked ${m} min ago`;
    };
    $('alertList').innerHTML = rules.length
      ? rules.map((r) => {
        const s = r.state || {};
        const now = s.error ? `⚠️ ${AQI.esc(s.error)}`
          : s.lastAqi == null ? (r.type === 'forecast' && s.checkedAt ? 'No forecast day above this level' : '')
            : r.type === 'live' ? `Now AQI ${Math.round(s.lastAqi)}${s.above ? ' (above, alert sent)' : ''}`
              : `Predicted AQI ${Math.round(s.lastAqi)} (alert sent)`;
        return `<li class="alert-row${r.enabled ? '' : ' is-off'}">
          <span class="alert-bell" aria-hidden="true">${r.enabled ? '🔔' : '🔕'}</span>
          <div class="alert-text">
            <strong>${AQI.esc(r.name)}</strong>
            <span>${AQI.esc(Alerts.describe(r))}</span>
            <small>${now ? now + ' &middot; ' : ''}${ago(s.checkedAt)}</small>
          </div>
          <button class="btn btn-quiet btn-sm" type="button" data-toggle="${r.id}">${r.enabled ? 'Pause' : 'Resume'}</button>
          <button class="pc-icon pc-remove" type="button" data-delete="${r.id}" aria-label="Delete alert for ${AQI.esc(r.name)}">&times;</button>
        </li>`;
      }).join('')
      : '<li class="alert-empty">No alerts yet. Add one above, or tap 🔔 Alert me on the Live page.</li>';
  }

  if (window.Alerts) {
    $('alertThreshold').innerHTML = Alerts.THRESHOLDS.map((t) =>
      `<option value="${t}"${t === 100 ? ' selected' : ''}>${t} (${AQI.bandFor(t + 1).name})</option>`).join('');
    $('alertForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const place = Places.list().find((p) => p.key === $('alertPlaceSel').value);
      if (!place) return;
      await Alerts.requestPermission();
      const res = Alerts.add({ ...place, type: $('alertType').value, threshold: Number($('alertThreshold').value) });
      $('alertMsg').textContent = !res.ok ? res.reason : res.duplicate ? 'That alert already exists.' : `Alert added for ${place.name}.`;
      renderNotify();
    });
    $('alertList').addEventListener('click', (e) => {
      const t = e.target.closest('[data-toggle]');
      if (t) Alerts.toggle(t.dataset.toggle);
      const d = e.target.closest('[data-delete]');
      if (d) { Alerts.remove(d.dataset.delete); $('alertMsg').textContent = 'Alert removed.'; }
    });
    $('notifyBtn').addEventListener('click', async () => {
      await Alerts.requestPermission();
      renderNotify();
      if (Alerts.permission() === 'granted') Alerts.toast('<strong>Notifications are on</strong><span>This is what an alert looks like.</span>');
    });
    $('checkNow').addEventListener('click', async () => {
      $('checkNow').disabled = true;
      $('alertMsg').textContent = 'Checking your alerts…';
      await Alerts.check(true);
      $('checkNow').disabled = false;
      $('alertMsg').textContent = 'Checked.';
    });
    window.addEventListener('alerts:change', renderAlerts);
    window.addEventListener('places:change', renderAlertForm);
    renderAlertForm();
    renderNotify();
    renderAlerts();
    setInterval(renderAlerts, 60 * 1000); // keeps "checked N min ago" current
  } else {
    $('alerts').hidden = true;
  }

  setInterval(() => { if (!document.hidden) refreshAll(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastRefresh > REFRESH_MS) refreshAll();
  });

  refreshAll();
})();
