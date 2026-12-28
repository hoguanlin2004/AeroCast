/* Live air quality page. Expects API.live({city}) or API.live({lat, lng}). */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.APP_CONFIG;

  const QUICK_CITIES = ['Kuala Lumpur', 'Jakarta', 'Delhi', 'Beijing', 'Tokyo', 'London', 'Los Angeles'];
  const POLLUTANTS = [
    ['pm25', 'PM2.5'],
    ['pm10', 'PM10'],
    ['o3', 'Ozone (O₃)'],
    ['no2', 'Nitrogen dioxide (NO₂)'],
    ['so2', 'Sulphur dioxide (SO₂)'],
    ['co', 'Carbon monoxide (CO)'],
  ];
  const POLLUTANT_NAMES = Object.fromEntries(POLLUTANTS);

  const hero = $('hero');
  const heroBody = $('heroBody');
  const errorBox = $('heroError');
  const detail = $('detail');
  let hasData = false;

  function setBusy(busy) {
    hero.classList.toggle('is-loading', busy);
    $('searchBtn').disabled = busy;
    $('locateBtn').disabled = busy;
    $('searchBtn').textContent = busy ? 'Searching…' : 'Search';
  }

  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = false;
    if (hasData) hero.classList.add('is-stale');
    else heroBody.hidden = true;
  }

  function render(d) {
    const band = AQI.bandFor(d.aqi);
    hero.style.setProperty('--tint', band.tint);
    hero.style.setProperty('--band', band.color); // the AQI number glows in the category colour

    $('place').textContent = d.city;
    $('updated').textContent = d.time ? 'Updated ' + AQI.fmtTime(d.time) : '';
    $('aqiValue').textContent = Math.round(d.aqi);
    $('bandDot').style.background = band.color;
    $('bandName').textContent = band.name;
    $('mainPollutant').textContent = d.dominant && POLLUTANT_NAMES[d.dominant]
      ? `Main pollutant: ${POLLUTANT_NAMES[d.dominant]}`
      : '';
    AQI.setRibbon($('ribbon'), d.aqi);
    $('guidance').innerHTML = AQI.guidanceHTML(band);

    const i = d.iaqi || {};
    $('pollutants').innerHTML = POLLUTANTS.filter(([k]) => i[k] != null)
      .map(([k, name]) => {
        const b = AQI.bandFor(i[k]);
        const width = Math.min(i[k], 300) / 300 * 100;
        const tag = k === d.dominant ? '<span class="main-tag">main pollutant</span>' : '';
        return `<div class="pollutant-row">
          <div>${name}${tag}</div>
          <div class="bar" aria-hidden="true"><span style="width:${width}%;background:${b.color}"></span></div>
          <div class="pollutant-val">${Math.round(i[k])}</div>
        </div>`;
      })
      .join('');

    const weather = [];
    if (i.t != null) weather.push(['Temperature', `${Math.round(i.t)} °C`]);
    if (i.h != null) weather.push(['Humidity', `${Math.round(i.h)}%`]);
    if (i.w != null) weather.push(['Wind speed', `${(i.w * 3.6).toFixed(1)} km/h`]); // WAQI reports m/s
    $('weather').innerHTML = weather.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

    hero.classList.remove('is-stale');
    detail.hidden = false;
    heroBody.hidden = false;
    hasData = true;
    document.title = `AQI ${Math.round(d.aqi)} in ${d.city} | ${cfg.APP_NAME}`;

    // Lets the assistant answer "Is it safe to exercise today?" with the latest reading.
    AQI.store('aerocast.context', { city: d.city, aqi: d.aqi });
    current = d;
    forecastDays = [];
    if (syncSave) syncSave();
    if (syncAlert) syncAlert();
    renderPlan();
  }

  // "Save place" button: adds this station to My places (js/places.js).
  let current = null;
  let forecastDays = [];
  let syncSave = null;
  let syncAlert = null;
  if (window.Places && $('savePlace')) {
    syncSave = Places.bindToggle($('savePlace'), () => (current ? Places.fromReading(current) : null));
  }
  // "Alert me" button: notify when this station's live AQI goes above 100 (js/alerts.js).
  if (window.Alerts && $('alertPlace')) {
    syncAlert = Alerts.bindQuickAlert($('alertPlace'), () => (current ? Places.fromReading(current) : null));
  }

  /* Activity planner (js/planner.js) */

  let profile = window.Planner ? Planner.load() : null;

  function buildPlanControls() {
    $('planActivities').innerHTML = Planner.ACTIVITIES.map((a) =>
      `<button class="plan-act" type="button" role="radio" data-act="${a.id}" aria-checked="${a.id === profile.activity}">
        <span aria-hidden="true">${a.icon}</span>${a.label}</button>`).join('');
    // One group at a time (radio buttons), with "None of these" first for when no group applies.
    const chosen = profile.groups[0] || '';
    $('planGroups').insertAdjacentHTML('beforeend', [{ id: '', label: 'None of these' }].concat(Planner.GROUPS).map((g) =>
      `<label class="chip"><input type="radio" name="planGroup" value="${g.id}"${g.id === chosen ? ' checked' : ''}><span>${g.label}</span></label>`).join(''));
    $('planActivities').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      profile = { ...profile, activity: b.dataset.act };
      $('planActivities').querySelectorAll('[data-act]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      Planner.save(profile);
      renderPlan();
    });
    $('planGroups').addEventListener('change', () => {
      const picked = $('planGroups').querySelector('input:checked');
      profile = { ...profile, groups: picked && picked.value ? [picked.value] : [] };
      Planner.save(profile);
      renderPlan();
    });
  }

  function renderPlan() {
    if (!profile || !$('planDays')) return;
    if (!current) {
      $('planDays').innerHTML = '';
      $('planBest').textContent = '';
      if ($('planTips')) $('planTips').hidden = true;
      return;
    }
    const limit = Planner.limitFor(profile);
    // "Now" rather than "Today": a station behind the reader's clock is still on the reader's yesterday.
    const days = [{ label: 'Now', sub: 'Live reading', aqi: current.aqi, chance: null }].concat(forecastDays.map((d) => ({
      label: AQI.dayLabel(d.date, 'long'),
      sub: 'Forecast', aqi: d.aqi, chance: AQI.chanceAbove(d.quantiles, limit),
    })));
    const recs = days.map((d) => ({ ...d, rec: Planner.recommend(d.aqi, profile) }));
    $('planDays').innerHTML = recs.map((d) => `<div class="plan-day lvl-${d.rec.level}">
        <div class="plan-day-top"><span class="plan-day-label">${AQI.esc(d.label)}</span><span class="plan-day-sub">${d.sub} &middot; AQI ${Math.round(d.aqi)}</span></div>
        <div class="plan-verdict"><span class="plan-icon" aria-hidden="true">${d.rec.icon}</span>${d.rec.label}</div>
        <p class="plan-why">${AQI.esc(d.rec.why)}</p>
        ${d.chance != null ? `<p class="plan-chance">${AQI.fmtChance(d.chance)} chance of going above your limit (AQI ${limit})</p>` : ''}
      </div>`).join('') + (forecastDays.length ? '' : '<p class="text-secondary small mb-0 plan-wait">Forecast days appear when the 3-day forecast loads.</p>');
    // The chosen group's own published tip, shown once (not on every day) when any day is above AQI 100.
    const withTip = recs.find((r) => r.rec.tip);
    const tip = withTip ? withTip.rec.tip : null;
    const tipBox = $('planTips');
    if (tipBox) {
      tipBox.hidden = !tip;
      tipBox.innerHTML = !tip ? '' : `<p class="plan-tips-title">For your group</p>
        <p class="plan-tips-text"><strong>${AQI.esc(tip.label)}:</strong> ${AQI.esc(tip.text)}</p>
        <p class="plan-tips-source">Source: ${AQI.esc(Planner.TIP_SOURCE)}.</p>`;
    }
    const act = Planner.activityOf(profile);
    if (recs.length > 1) {
      const bestRank = Math.min(...recs.map((r) => r.rec.rank));
      const best = recs.filter((r) => r.rec.rank === bestRank);
      // The verdict uses the forecast value; the chance adds how likely that day is to cross the limit.
      const forecastRecs = recs.filter((r) => r.chance != null);
      const safest = forecastRecs.length ? forecastRecs.reduce((a, b) => (b.chance < a.chance ? b : a)) : null;
      const extra = !safest ? ''
        : safest.chance >= 0.5
          ? ` Every forecast day is likely to go above your limit of ${limit}; the lowest chance is <strong>${AQI.esc(safest.label)}</strong> (${AQI.fmtChance(safest.chance)}).`
          : ` Least likely to go above your limit of ${limit}: <strong>${AQI.esc(safest.label)}</strong> (${AQI.fmtChance(safest.chance)} chance).`;
      $('planBest').innerHTML = (bestRank === 3
        ? `${act.icon} <strong>${AQI.esc(act.label)}</strong>: no good day outdoors in the next three days. Consider an indoor alternative.`
        : `${act.icon} Best for <strong>${AQI.esc(act.label.toLowerCase())}</strong>: <strong>${best.map((b) => AQI.esc(b.label)).join(', ')}</strong> (${best[0].rec.label.toLowerCase()}).`) + extra;
    } else {
      $('planBest').textContent = '';
    }
  }

  if (profile && $('planActivities')) {
    buildPlanControls();
    // Only the activity and AQI go to AeroBot, never the health details.
    $('planAsk').addEventListener('click', () => {
      if (!current) return;
      const act = Planner.activityOf(profile).label.toLowerCase();
      const q = `Is AQI ${Math.round(current.aqi)} okay for ${act}? What precautions do health agencies suggest?`;
      if (window.AeroBot) window.AeroBot.ask(q);
      else location.href = 'assistant.html?ask=' + encodeURIComponent(q);
    });
  }

  /* 3-day outlook */

  const WEEKDAY = { weekday: 'short', day: 'numeric', month: 'short' };
  let forecastRequest = 0;
  let lastForecast = null;

  /* Your limit (Threshold Risk Forecast) */

  const userLimit = () => (window.Planner && profile ? Planner.limitFor(profile) : 100);
  const chanceColor = (p) => (p < 0.2 ? '#22c55e' : p < 0.5 ? '#facc15' : p < 0.8 ? '#fb923c' : '#ef4444');

  function syncLimit() {
    const sel = $('limitSelect');
    if (!sel || !profile) return;
    const auto = Planner.limitFor({ ...profile, limit: null });
    sel.querySelector('option[value="auto"]').textContent = `Automatic: AQI ${auto} (from the planner)`;
    sel.value = Number.isFinite(profile.limit) ? String(profile.limit) : 'auto';
  }

  if ($('limitSelect') && window.Planner && profile) {
    syncLimit();
    $('limitSelect').addEventListener('change', (e) => {
      profile = { ...profile, limit: e.target.value === 'auto' ? null : Number(e.target.value) };
      Planner.save(profile);   // fires profile:change, which redraws the forecast
      renderPlan();
    });
    window.addEventListener('profile:change', () => {
      syncLimit();
      if (lastForecast) renderForecast(lastForecast);
    });
  }

  /* How far to trust the forecast here (Reliability Map) */

  function renderTrust(f) {
    const box = $('outlookTrust');
    const r = f.reliability;
    if (!box) return;
    if (!r) { box.hidden = true; return; }
    const pct = (x) => `${Math.round(x * 100)}%`;
    const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
    const c = r.city;
    let chip;
    let text;
    if (c && c.grade !== 'few') {
      const s = Math.abs(c.skill[0]);
      chip = { better: ['is-good', 'Reliable here'], similar: ['is-mid', 'Mixed record here'], worse: ['is-bad', 'Weak here'] }[c.grade];
      const versus = c.grade === 'better'
        ? `${pct(s)} more accurate than simply assuming tomorrow will be the same as today`
        : c.grade === 'similar'
          ? 'about as accurate as simply assuming tomorrow will be the same as today'
          : `${pct(s)} less accurate than simply assuming tomorrow will be the same as today, so treat it with extra care here`;
      text = `<strong>How far to trust this forecast here:</strong> on ${AQI.fmtInt(c.n)} test days in 2026, its forecast for tomorrow ` +
        `was in the right health category ${pct(c.cat[0])} of the time, with an average error of ${f1(c.mae[0])} AQI: ${versus}.`;
    } else {
      chip = ['is-mid', 'No local record'];
      text = `<strong>How far to trust this forecast:</strong> this place has no test record of its own, so here are the figures ` +
        `for all cities: right health category for tomorrow ${pct(r.overall.category_acc)} of the time, average error ${f1(r.overall.mae)} AQI.`;
    }
    let live = '';
    if (r.live && r.live.n) {
      live = `<p class="trust-live">Live record here so far: ${r.live.n} forecast${r.live.n === 1 ? '' : 's'} checked against what happened, average error ${f1(r.live.mae)} AQI.</p>`;
    } else if (r.live_overall) {
      live = `<p class="trust-live">Live record across all cities since ${AQI.fmtDate(r.live_overall.since)}: ${AQI.fmtInt(r.live_overall.forecasts)} forecasts checked, right category ${pct(r.live_overall.category_acc)} of the time.</p>`;
    }
    box.innerHTML = `<span class="trust-chip ${chip[0]}">${chip[1]}</span><div><p>${text}</p>${live}</div>`;
    box.hidden = false;
  }

  function renderForecast(f) {
    lastForecast = f;
    const limit = userLimit();
    $('outlookDays').innerHTML = f.days.map((d) => {
      const band = AQI.bandFor(d.aqi);
      const date = new Date(d.date + 'T12:00:00');
      const full = date.toLocaleDateString('en-GB', WEEKDAY);   // the station's own date, e.g. "Wed 16 Dec"
      const when = AQI.isTomorrow(d.date) ? `Tomorrow, ${full}` : full;
      const err = d.typical_error != null ? Math.round(d.typical_error) : null;
      const range = d.range80
        ? `<div class="outlook-range">80% likely ${Math.round(d.range80[0])} to ${Math.round(d.range80[1])}</div>`
        : err != null ? `<div class="outlook-range">Likely ${Math.max(0, Math.round(d.aqi - err))} to ${Math.round(d.aqi + err)}</div>` : '';
      const p = AQI.chanceAbove(d.quantiles, limit);
      const chance = p == null ? '' : `<div class="outlook-chance" style="--chance:${Math.round(p * 100)}%;--chance-color:${chanceColor(p)}">
          <div class="oc-label"><span>Chance above ${limit}</span><strong>${AQI.fmtChance(p)}</strong></div>
          <div class="oc-bar" role="img" aria-label="${AQI.fmtChance(p)} chance the AQI goes above ${limit}"><span></span></div>
        </div>`;
      return `<div class="outlook-day" style="--day-color:${band.color}">
        <div class="outlook-date">${AQI.esc(when)}</div>
        <div class="outlook-aqi">${Math.round(d.aqi)}</div>
        <div class="outlook-band"><span class="dot" style="background:${band.color}"></span>${AQI.esc(band.name)}</div>
        ${range}${chance}
      </div>`;
    }).join('');
    renderTrust(f);
    // matched_city is "IN, Delhi" (country code, city): shown as "Delhi, India".
    const [code, ...cityParts] = (f.matched_city || '').split(', ');
    const matchedName = cityParts.length ? `${cityParts.join(', ')}, ${AQI.countryName(code)}` : f.matched_city;
    const matched = f.matched_city
      ? `Matched to ${AQI.esc(matchedName)} in the training data.`
      : 'This location is not in the training data, so the model uses a typical city level.';
    const NAMES = { pm25: 'PM2.5', pm10: 'PM10', o3: 'O3', no2: 'NO2', so2: 'SO2', co: 'CO' };
    const ignored = (f.ignored || []).map((k) => NAMES[k] || k.toUpperCase());
    const faulty = ignored.length
      ? ` Left out of the forecast: ${AQI.esc(ignored.join(', '))}. The station's reading is not physically realistic, which usually means a faulty sensor.`
      : '';
    const cov = Array.isArray(f.range_coverage) && f.range_coverage.length ? Math.round(f.range_coverage[0] * 100) : null;
    const rangeNote = f.days.some((d) => d.range80)
      ? `Ranges and chances come from the model's real errors on held-out 2026 data${cov ? `: there, its "80% likely" ranges contained what actually happened ${cov}% of the time` : ''}.`
      : 'The "likely" range is the model\'s average error on 2026 test data.';
    $('outlookNote').innerHTML = `${rangeNote} ${matched}${faulty} Forecasts are an estimate for planning, not a guarantee.`;
  }

  async function loadForecast(params) {
    const id = ++forecastRequest;
    $('outlookDays').innerHTML = '<p class="text-secondary mb-0">Working out the forecast…</p>';
    $('outlookNote').textContent = '';
    try {
      const f = await API.forecast(params);
      if (id === forecastRequest) {
        renderForecast(f);
        forecastDays = f.days || [];
        renderPlan();
      }
    } catch (e) {
      if (id !== forecastRequest) return;
      $('outlookDays').innerHTML = `<div class="state-msg" role="status">${AQI.esc(e.message || 'The forecast is not available right now.')}</div>`;
    }
  }

  async function load(params, rememberAs) {
    setBusy(true);
    errorBox.hidden = true;
    try {
      const data = await API.live(params);
      render(data);
      if (rememberAs) AQI.store('aerocast.lastCity', rememberAs);
      loadForecast(params);
    } catch (e) {
      showError(e.message || 'Could not load air quality data. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  $('cityChips').innerHTML = QUICK_CITIES.map(
    (c) => `<button class="chip" type="button" data-city="${AQI.esc(c)}">${AQI.esc(c)}</button>`
  ).join('');

  $('cityChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-city]');
    if (!btn) return;
    $('cityInput').value = btn.dataset.city;
    load({ city: btn.dataset.city }, btn.dataset.city);
  });

  $('searchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const city = $('cityInput').value.trim();
    if (city) load({ city }, city);
  });

  $('locateBtn').addEventListener('click', () => {
    if (!navigator.geolocation) {
      showError('Your browser does not support location. Search for a city instead.');
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBusy(false);
        // Rounded to about 1 km before it leaves the browser (as the Sources page says)
        load({ lat: pos.coords.latitude.toFixed(2), lng: pos.coords.longitude.toFixed(2) });
      },
      () => {
        setBusy(false);
        showError("Location access is blocked. Allow it in your browser's site settings, or search for a city instead.");
      },
      { timeout: 10000 }
    );
  });

  // live.html?city=... (from the map or My places) opens that station; otherwise the last search.
  const fromLink = (new URLSearchParams(location.search).get('city') || '').trim().slice(0, 100);
  const last = AQI.load('aerocast.lastCity');
  if (fromLink) load({ city: fromLink }, fromLink);
  else load({ city: last || cfg.DEFAULT_CITY }, last);
})();
