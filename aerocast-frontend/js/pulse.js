/*
 * Planet Pulse: the 3D globe on the Dashboard (globe.gl).
 * Views: Live, Time-lapse (weekly AQI, 2015-2026), Tomorrow and Accuracy. Each city is a column
 * whose height and colour follow the AQI. Time-lapse values arrive as base64 bytes
 * (0 = no data, otherwise AQI = (byte - 1) * 2).
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const root = $('pulseSection');
  if (!root) return;

  const TEXTURES = 'https://cdn.jsdelivr.net/npm/three-globe@2.45.6/example/img/';
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const WEEKS_PER_SECOND = 6;          // time-lapse speed at 1x
  const DAY_MS = 864e5;
  const HOME_VIEW = { lat: 22, lng: 45 };
  // Camera distance for the starting view: closer on wide frames, further back on narrow phones
  // so the whole globe still fits across.
  const homeView = (wrap) => ({ ...HOME_VIEW, altitude: wrap.clientWidth / wrap.clientHeight < 1.1 ? 2.5 : 1.95 });
  const LIVE_POLL_MS = 4000;           // while the server is still collecting readings
  const LIVE_REFRESH_MS = 10 * 60000;  // afterwards (the server itself refreshes hourly)

  const countryName = AQI.countryName;   // the same country names as the Dashboard
  const fmtError = (x) => (Math.round(Number(x) * 10) / 10).toFixed(1);   // e.g. 9.718 -> "9.7"

  const S = {
    globe: null, mode: null, points: [], byKey: new Map(),
    tl: null, live: null, liveTimer: null, rel: null,
    week: 0, playing: false, speed: 1, timer: null,
    selected: null, event: null, spark: null, cardFor: '',
  };

  // Accuracy view (Reliability Map): the forecast's record in each city on held-out 2026 test days.
  const GRADE = {
    better: { color: '#22c55e', label: 'Beats "same as today"' },
    similar: { color: '#facc15', label: 'About as good as "same as today"' },
    worse: { color: '#ef4444', label: 'Weaker than "same as today"' },
    few: { color: '#64748b', label: 'Too few test days' },
  };
  const pct = (x) => `${Math.round(x * 100)}%`;
  const accAltitude = (p) => 0.01 + Math.max(0, p.v - 0.5) * 0.5;   // taller = right category more often

  /* Small helpers */

  const esc = AQI.esc;
  const altitude = (v) => 0.006 + (Math.min(Math.max(v, 0), 500) / 500) * 0.42;
  const weekDate = (w) => new Date(S.tl.first + w * 7 * DAY_MS);
  // The year a week belongs to (by its Thursday), so the week of 29 Dec 2014 counts as 2015.
  const weekYear = (w) => new Date(S.tl.first + (w * 7 + 3) * DAY_MS).getUTCFullYear();
  const fmtDay = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const fmtWeek = (w) => `Week of ${fmtDay(weekDate(w))}`;

  function valueAt(ci, w) {
    const b = S.tl.vals[ci * S.tl.nW + w];
    return b ? (b - 1) * 2 : null;
  }
  function gapAt(w) {
    return S.tl.gaps.find((g) => w >= g.from && w <= g.to) || null;
  }
  function ago(iso) {
    const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min ago`;
    const h = Math.round(mins / 60);
    return h === 1 ? '1 hour ago' : `${h} hours ago`;
  }
  function webglAvailable() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch (e) {
      return false;
    }
  }
  function stageMessage(text) {
    const el = $('pulseStageMsg');
    el.textContent = text || '';
    el.hidden = !text;
  }
  function badge(v) {
    const b = AQI.bandFor(v);
    return `<span class="pulse-badge" style="background:${b.color}">${esc(b.name)}</span>`;
  }

  /* The globe */

  function tooltip(p) {
    if (S.mode === 'accuracy') {
      const r = S.rel.byKey[p.k];
      return `<div class="pulse-tip"><strong>${esc(p.name)}</strong> <span class="pulse-tip-country">${esc(p.country)}</span>
        <div class="pulse-tip-row"><span class="dot" style="background:${GRADE[r.grade].color}"></span>Right category ${pct(r.cat[0])} of days</div>
        <div class="pulse-tip-sub">Average error ${r.mae[0]} AQI · ${esc(GRADE[r.grade].label)}</div></div>`;
    }
    const b = AQI.bandFor(p.v);
    let ctx = '';
    if (S.mode === 'timelapse') ctx = fmtWeek(S.week);
    else if (S.mode === 'tomorrow') {
      const L = S.live && S.live.byKey.get(p.k);
      ctx = 'Forecast for tomorrow' + (L && L.tr ? ` · 80% likely ${L.tr[0]}–${L.tr[1]}` : '');
    } else {
      const L = S.live && S.live.byKey.get(p.k);
      ctx = L ? `Measured ${ago(L.t)}` : '';
    }
    return `<div class="pulse-tip"><strong>${esc(p.name)}</strong> <span class="pulse-tip-country">${esc(p.country)}</span>
      <div class="pulse-tip-row"><span class="dot" style="background:${b.color}"></span>AQI ${Math.round(p.v)} · ${esc(b.name)}</div>
      <div class="pulse-tip-sub">${esc(ctx)}</div></div>`;
  }

  function buildGlobe() {
    const el = $('pulseGlobe');
    S.globe = new Globe(el, { animateIn: !reduceMotion, waitForGlobeReady: false })
      .backgroundColor('rgba(0,0,0,0)')
      .globeImageUrl(TEXTURES + 'earth-blue-marble.jpg')
      .bumpImageUrl(TEXTURES + 'earth-topology.png')
      .showAtmosphere(true)
      .atmosphereColor('#8a63ff')
      .atmosphereAltitude(0.2)
      .pointLat('lat')
      .pointLng('lng')
      .pointAltitude((p) => (S.mode === 'accuracy' ? accAltitude(p) : altitude(p.v)))
      .pointRadius((p) => p.r)
      .pointColor((p) => (S.mode === 'accuracy' ? GRADE[p.grade].color : AQI.bandFor(p.v).color))
      .pointResolution(10)
      .pointsTransitionDuration(600)
      .pointLabel(tooltip)
      .onPointClick((p) => selectCity(p.k, { fly: true }))
      .onPointHover((p) => { el.style.cursor = p ? 'pointer' : ''; })
      .ringColor(() => (t) => `rgba(255, 90, 90, ${Math.max(0, 1 - t)})`)
      .ringMaxRadius(5)
      .ringPropagationSpeed(2.5)
      .ringRepeatPeriod(1100)
      .pointOfView(homeView(el.parentElement));

    // Dim the daytime Earth so it suits the dark theme but continents stay easy to recognise.
    S.globe.globeMaterial().color.set('#7d8bb0');

    const controls = S.globe.controls();
    controls.enableZoom = false; // the page scrolls with the wheel; zoom uses the buttons instead
    controls.autoRotate = !reduceMotion;
    controls.autoRotateSpeed = 0.35;
    const stopSpin = () => { controls.autoRotate = false; };
    el.addEventListener('pointerdown', stopSpin);

    const wrap = el.parentElement;
    const size = () => S.globe.width(wrap.clientWidth).height(wrap.clientHeight);
    size();
    if ('ResizeObserver' in window) new ResizeObserver(size).observe(wrap);
    // Stop drawing while the globe is off screen, to spare the laptop's graphics card.
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        entries.forEach((e) => (e.isIntersecting ? S.globe.resumeAnimation() : S.globe.pauseAnimation()));
      }).observe(wrap);
    }

    const zoom = (f) => {
      const pov = S.globe.pointOfView();
      S.globe.pointOfView({ altitude: Math.min(4, Math.max(0.55, pov.altitude * f)) }, 400);
    };
    $('pulseZoomIn').addEventListener('click', () => zoom(0.72));
    $('pulseZoomOut').addEventListener('click', () => zoom(1.38));
    $('pulseReset').addEventListener('click', () => {
      S.globe.pointOfView(homeView(wrap), 900);
      controls.autoRotate = !reduceMotion;
    });
  }

  function flyTo(p, alt) {
    S.globe.controls().autoRotate = false;
    S.globe.pointOfView({ lat: p.lat, lng: p.lng, altitude: alt || 1.7 }, 1200);
  }

  /* Data */

  function decode(d) {
    const bin = atob(d.values);
    const vals = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) vals[i] = bin.charCodeAt(i);
    return { ...d, vals, nW: d.n_weeks, first: Date.parse(d.first_week + 'T00:00:00Z') };
  }

  function buildPoints() {
    const maxPop = Math.max(...S.tl.cities.map((c) => c.pop || 0), 1);
    S.points = S.tl.cities.map((c, ci) => ({
      k: c.k, ci, name: c.n, code: c.c, country: countryName(c.c), lat: c.lat, lng: c.lon,
      r: 0.22 + 0.5 * Math.sqrt((c.pop || 0) / maxPop), v: null,
    }));
    S.byKey = new Map(S.points.map((p) => [p.k, p]));
  }

  async function loadLive() {
    clearTimeout(S.liveTimer);
    try {
      const d = await API.pulseLive();
      S.live = { ...d, byKey: new Map(d.cities.map((c) => [c.k, c])) };
      setModeAvailable(true);
      if (S.mode === 'live' || S.mode === 'tomorrow') render();
      const busy = d.status === 'warming' || d.refreshing;
      S.liveTimer = setTimeout(loadLive, busy ? LIVE_POLL_MS : LIVE_REFRESH_MS);
    } catch (e) {
      S.live = null;
      setModeAvailable(false, e.message);
      if (S.mode !== 'timelapse') setMode('timelapse');
    }
    renderSource();
  }

  async function loadReliability() {
    const btn = root.querySelector('[data-mode="accuracy"]');
    if (!btn) return;
    try {
      const d = await API.forecastReliability();
      S.rel = { ...d, byKey: d.cities };
      btn.disabled = false;
      btn.title = '';
    } catch (e) {
      S.rel = null;
      btn.disabled = true;
      btn.title = `Forecast accuracy is unavailable: ${e.message || 'the server did not answer.'}`;
    }
    renderSource();
  }

  function setModeAvailable(ok, reason) {
    const live = root.querySelector('[data-mode="live"]');
    const tomorrow = root.querySelector('[data-mode="tomorrow"]');
    live.disabled = !ok;
    tomorrow.disabled = !ok || !(S.live && S.live.forecast);
    const why = ok ? '' : `Live readings are unavailable: ${reason || 'the server did not answer.'}`;
    live.title = why;
    tomorrow.title = why || (tomorrow.disabled ? 'The forecast model is not loaded on the server.' : '');
    const n = S.live ? S.live.cities.length : 0;
    live.querySelector('.pulse-mode-sub').textContent =
      ok && S.live.status === 'warming' ? `loading ${n}/${S.live.progress.total || '…'}` : '';
  }

  /* Modes and rendering */

  function setMode(mode) {
    if (S.mode === mode) return;
    S.mode = mode;
    root.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('pulseTimeline').hidden = mode !== 'timelapse';
    if (mode !== 'timelapse') {
      pause();
      clearEvent();
    }
    const acc = mode === 'accuracy';
    $('pulseHighTitle').textContent = acc ? 'Most reliable' : 'Highest';
    $('pulseLowTitle').textContent = acc ? 'Least reliable' : 'Lowest';
    renderLegend();
    render();
  }

  function currentValues() {
    if (S.mode === 'timelapse') {
      S.points.forEach((p) => { p.v = valueAt(p.ci, S.week); });
    } else if (S.mode === 'accuracy') {
      S.points.forEach((p) => {
        const r = S.rel && S.rel.byKey[p.k];
        p.v = r && r.n > 0 && r.cat[0] != null ? r.cat[0] : null;
        p.grade = r ? r.grade : 'few';
      });
    } else {
      const field = S.mode === 'tomorrow' ? 'tom' : 'aqi';
      S.points.forEach((p) => {
        const L = S.live && S.live.byKey.get(p.k);
        p.v = L && typeof L[field] === 'number' ? L[field] : null;
      });
    }
    return S.points.filter((p) => p.v != null);
  }

  function render() {
    if (!S.globe || !S.tl) return;
    const shown = currentValues();
    S.globe.pointsData(shown);
    if (S.mode === 'live' || S.mode === 'tomorrow') {
      // Pulse rings over the three worst cities, if they are at least Unhealthy.
      const worst = shown.slice().sort((a, b) => b.v - a.v).slice(0, 3).filter((p) => p.v > 150);
      S.globe.ringsData(worst.map((p) => ({ lat: p.lat, lng: p.lng })));
    } else if (S.mode === 'accuracy') {
      S.globe.ringsData([]);
    }
    renderStatus(shown);
    renderLists(shown);
    renderCity();
    $('pulseGlobe').setAttribute('aria-label', globeLabel(shown));
    stageMessage(shown.length || S.mode !== 'live' ? '' : 'Collecting live readings from WAQI…');
  }

  function globeLabel(shown) {
    if (S.mode === 'accuracy') {
      const best = rankAccuracy(shown).high[0];
      return `3D globe of forecast accuracy: ${shown.length} cities` +
        (best ? `. Most reliable: ${best.name}, ${best.country}, right category ${pct(best.v)} of days.` : '.');
    }
    const top = shown.slice().sort((a, b) => b.v - a.v)[0];
    const what = S.mode === 'timelapse' ? fmtWeek(S.week) : S.mode === 'tomorrow' ? "tomorrow's forecast" : 'live readings';
    return `3D globe of air quality, ${what}: ${shown.length} cities` +
      (top ? `. Highest: ${top.name}, ${top.country}, AQI ${Math.round(top.v)}.` : '.');
  }

  function renderStatus(shown) {
    const el = $('pulseStatus');
    if (S.mode === 'accuracy') {
      const g = S.rel.overall.grades;
      const o = S.rel.overall.horizons['1'];
      const live = S.rel.live;
      el.innerHTML = `<strong>Forecast accuracy</strong><br>How often the forecast for tomorrow was in the right health ` +
        `category on 2026 test days (${pct(o.category_acc)} overall). It beats "same as today" in ${g.better || 0} cities, ` +
        `is about the same in ${g.similar || 0} and is weaker in ${g.worse || 0}.` +
        (live ? `<br>Live record since ${esc(AQI.fmtDate(live.since))}: ${AQI.fmtInt(live.forecasts)} forecasts checked, right category ${pct(live.category_acc)} of the time.` : '');
      return;
    }
    if (S.mode === 'timelapse') {
      const gap = gapAt(S.week);
      el.innerHTML = gap
        ? `<strong>${fmtWeek(S.week)}</strong><br>No data: WAQI did not publish ${esc(gap.label)}.`
        : `<strong>${fmtWeek(S.week)}</strong><br>${AQI.fmtInt(shown.length)} cities reporting. Each column is that week's average.`;
      return;
    }
    const L = S.live;
    if (!L) { el.textContent = 'Live readings are unavailable.'; return; }
    if (S.mode === 'tomorrow') {
      const f = L.forecast;
      el.innerHTML = `<strong>Tomorrow</strong> for ${AQI.fmtInt(shown.length)} cities.<br>` +
        `${esc(f.model)} forecast; its typical error is ±${fmtError(f.typical_error)} AQI.`;
      return;
    }
    if (L.status === 'warming') {
      el.innerHTML = `<strong>Collecting live readings</strong><br>${AQI.fmtInt(L.progress.done)} of ${AQI.fmtInt(L.progress.total)} cities checked so far.`;
      return;
    }
    el.innerHTML = `<strong>Live</strong> for ${AQI.fmtInt(shown.length)} cities.<br>Updated ${ago(L.updated)}` +
      (L.refreshing ? ', refreshing now.' : '.') + (L.error ? ` ${esc(L.error)}` : '');
  }

  // Accuracy rankings use only cities with enough test days.
  // "Most reliable" must also be at least as good as "same as today": a city that is always
  // clean is right whatever is forecast.
  function rankAccuracy(shown) {
    const gain = (p) => { const r = S.rel && S.rel.byKey[p.k]; return r && r.skill[0] != null ? r.skill[0] : -1; };
    const graded = shown.filter((p) => p.grade !== 'few');
    return {
      high: graded.filter((p) => p.grade !== 'worse').sort((a, b) => b.v - a.v || gain(b) - gain(a)).slice(0, 5),
      low: graded.slice().sort((a, b) => a.v - b.v || gain(a) - gain(b)).slice(0, 5),
    };
  }

  function renderLists(shown) {
    const acc = S.mode === 'accuracy';
    let high;
    let low;
    if (acc) {
      ({ high, low } = rankAccuracy(shown));
    } else {
      const sorted = shown.slice().sort((a, b) => b.v - a.v);
      high = sorted.slice(0, 5);
      low = sorted.slice(-5).reverse();
    }
    const item = (p) => {
      const color = acc ? GRADE[p.grade].color : AQI.bandFor(p.v).color;
      return `<li><button type="button" data-city="${esc(p.k)}">
        <span class="dot" style="background:${color}"></span>
        <span class="pulse-list-name">${esc(p.name)}<small>${esc(p.country)}</small></span>
        <span class="pulse-list-val">${acc ? pct(p.v) : Math.round(p.v)}</span></button></li>`;
    };
    $('pulseHigh').innerHTML = high.map(item).join('') || '<li class="state-empty">No data</li>';
    $('pulseLow').innerHTML = low.map(item).join('') || '<li class="state-empty">No data</li>';
  }

  /* Selected city */

  function selectCity(key, opts) {
    const p = S.byKey.get(key);
    if (!p) return;
    S.selected = key;
    if (opts && opts.fly) flyTo(p, opts.altitude);
    renderCity();
    if (opts && opts.scroll && window.matchMedia('(max-width: 991.98px)').matches) {
      $('pulseCity').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
    }
  }

  function cityHistory(ci) {
    const data = [];
    for (let w = 0; w < S.tl.nW; w++) data.push({ x: w, y: valueAt(ci, w) });
    return data;
  }

  function usualLevel(ci) {
    const v = [];
    for (let w = 0; w < S.tl.nW; w++) {
      const x = valueAt(ci, w);
      if (x != null) v.push(x);
    }
    v.sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : null;
  }

  // The changing parts of the city card: the value line and the explanation.
  function cityParts(p) {
    const usual = usualLevel(p.ci);
    const L = S.live && S.live.byKey.get(p.k);
    let head = '';
    const lines = [];
    if (S.mode === 'accuracy') {
      const r = S.rel && S.rel.byKey[p.k];
      if (!r || !r.n) {
        head = '<span class="pulse-city-none">No test record for this city</span>';
      } else {
        const g = GRADE[r.grade];
        head = `<span class="pulse-city-value">${pct(r.cat[0])}</span> <span class="pulse-badge" style="background:${g.color}">${esc(g.label)}</span>`;
        // skill = 1 - error / error of "same as today"; within ±3% counts as the same (the grade rule)
        const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
        const gain = (s) => (s == null ? '' : Math.abs(s) < 0.03 ? 'about the same' : `${Math.abs(Math.round(s * 100))}% ${s > 0 ? 'smaller' : 'larger'}`);
        const g0 = gain(r.skill[0]);
        const later = [1, 2].filter((h) => r.mae[h] != null)
          .map((h) => `in ${h + 1} days ${f1(r.mae[h])}${r.skill[h] != null ? ', ' + gain(r.skill[h]) : ''}`);
        lines.push(`Right health category for tomorrow on ${pct(r.cat[0])} of ${AQI.fmtInt(r.n)} test days in 2026.`);
        lines.push(`Average error tomorrow: ${f1(r.mae[0])} AQI` +
          (g0 ? `, ${g0 === 'about the same' ? 'about the same as' : g0 + ' than'} assuming "same as today"` : '') +
          (later.length ? ` (${later.join('; ')})` : '') + '.');
        const lv = S.rel.live && S.rel.live.cities && S.rel.live.cities[p.k];
        if (lv) lines.push(`Live record so far: ${lv.n} forecast${lv.n === 1 ? '' : 's'} checked, average error ${f1(lv.mae)} AQI.`);
      }
      return { head, lines: lines.join('<br>'), L };
    }
    if (S.mode === 'timelapse') {
      head = p.v == null ? '<span class="pulse-city-none">No data this week</span>' : `<span class="pulse-city-value">${Math.round(p.v)}</span> ${badge(p.v)}`;
      lines.push(fmtWeek(S.week) + (p.v != null && usual ? `, ${(p.v / usual).toFixed(1)}× its usual level.` : '.'));
    } else if (L) {
      const v = S.mode === 'tomorrow' ? L.tom : L.aqi;
      head = typeof v === 'number' ? `<span class="pulse-city-value">${v}</span> ${badge(v)}` : '<span class="pulse-city-none">No forecast</span>';
      if (S.mode === 'tomorrow') {
        lines.push(`Forecast for tomorrow${L.tr ? `, 80% likely between ${L.tr[0]} and ${L.tr[1]}` : ''}. Now: AQI ${L.aqi}.`);
        if (S.live.forecast) lines.push(`The model's typical error is ±${fmtError(S.live.forecast.typical_error)} AQI.`);
      } else {
        lines.push(`Measured ${ago(L.t)} at ${esc(L.st || 'the nearest station')}` + (L.dom ? `; main pollutant ${esc(L.dom.toUpperCase().replace('PM25', 'PM2.5'))}.` : '.'));
        if (typeof L.tom === 'number') lines.push(`Tomorrow: AQI ${L.tom} (${esc(AQI.bandFor(L.tom).name)}).`);
      }
    } else {
      head = '<span class="pulse-city-none">No live reading near this city right now</span>';
    }
    if (usual != null) lines.push(`Usual level: AQI ${usual} (its median week since ${weekYear(0)}).`);
    return { head, lines: lines.join('<br>'), L };
  }

  // Rebuild the card when the city or the view changes; otherwise only refresh its text and the
  // chart marker (this runs on every time-lapse frame, so it must stay cheap).
  function renderCity() {
    const box = $('pulseCity');
    const p = S.selected && S.byKey.get(S.selected);
    if (!p) { box.hidden = true; return; }
    box.hidden = false;
    const parts = cityParts(p);
    const id = `${p.k}|${S.mode}`;
    if (S.cardFor === id) {
      box.querySelector('.pulse-city-head').innerHTML = parts.head;
      box.querySelector('.pulse-city-lines').innerHTML = parts.lines;
      moveSparkMarker();
      return;
    }
    S.cardFor = id;
    const liveLink = parts.L && parts.L.uid ? `@${parts.L.uid}` : p.name;
    box.innerHTML = `
      <h3 class="pulse-city-name">${esc(p.name)} <small>${esc(p.country)}</small></h3>
      <div class="pulse-city-head">${parts.head}</div>
      <p class="pulse-city-lines">${parts.lines}</p>
      <div class="pulse-spark"><canvas id="pulseSpark" role="img" aria-label="Weekly AQI for ${esc(p.name)} since ${weekYear(0)}"></canvas></div>
      <div class="pulse-spark-years"><span>${weekYear(0)}</span><span>Weekly AQI</span><span>${weekYear(S.tl.nW - 1)}</span></div>
      <p class="pulse-city-links">
        <a href="live.html?city=${encodeURIComponent(liveLink)}">Live page →</a>
        <a href="map.html?lat=${p.lat}&lng=${p.lng}">Map →</a>
      </p>`;
    drawSpark(p);
  }

  const markerWeek = () => (S.mode === 'timelapse' ? S.week : S.tl.nW - 1);

  function drawSpark(p) {
    if (S.spark) { S.spark.destroy(); S.spark = null; }
    if (typeof Chart !== 'function') return;
    const w = markerWeek();
    S.spark = new Chart($('pulseSpark'), {
      type: 'line',
      data: {
        datasets: [
          { data: cityHistory(p.ci), borderColor: '#00a8ff', borderWidth: 1.2, pointRadius: 0, spanGaps: false, tension: 0 },
          { data: [{ x: w, y: valueAt(p.ci, w) }], borderColor: '#fff', backgroundColor: '#fff', pointRadius: 4, showLine: false },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        parsing: false,
        plugins: { legend: { display: false }, tooltip: { enabled: false } },
        scales: {
          x: { type: 'linear', min: 0, max: S.tl.nW - 1, display: false },
          y: { beginAtZero: true, grid: { color: 'rgba(255,255,255,0.06)' }, ticks: { maxTicksLimit: 3, font: { size: 11 } } },
        },
      },
    });
  }

  function moveSparkMarker() {
    const p = S.selected && S.byKey.get(S.selected);
    if (!S.spark || !p) return;
    const w = markerWeek();
    S.spark.data.datasets[1].data = [{ x: w, y: valueAt(p.ci, w) }];
    S.spark.update('none');
  }

  /* Time-lapse player */

  function syncWeekLabels() {
    const range = $('pulseRange');
    range.value = S.week;
    range.setAttribute('aria-valuetext', fmtWeek(S.week));
    $('pulseWeek').textContent = fmtWeek(S.week);
  }

  function setWeek(w, fromPlayer) {
    S.week = Math.max(0, Math.min(S.tl.nW - 1, w));
    syncWeekLabels();
    if (S.event && Math.abs(S.week - S.event.week) > 6) clearEvent();
    if (!fromPlayer) $('pulseNote').textContent = '';
    S.globe.pointsTransitionDuration(S.playing ? Math.min(220, 900 / (WEEKS_PER_SECOND * S.speed)) : 500);
    const shown = currentValues();
    S.globe.pointsData(shown);
    renderStatus(shown);
    renderLists(shown);
    renderCity();
    $('pulseCount').textContent = gapAt(S.week) ? 'no data' : `${AQI.fmtInt(shown.length)} cities`;
    $('pulseGlobe').setAttribute('aria-label', globeLabel(shown));
  }

  function tick() {
    if (!S.playing) return;
    let next = S.week + 1;
    const gap = gapAt(next);
    if (gap) {
      next = gap.to + 1;
      $('pulseNote').textContent = `Skipped ${gap.label}: WAQI did not publish data for those months.`;
    }
    if (next >= S.tl.nW) { pause(); return; }
    setWeek(next, true);
    S.timer = setTimeout(tick, 1000 / (WEEKS_PER_SECOND * S.speed));
  }

  function play() {
    if (S.week >= S.tl.nW - 1) setWeek(0);
    S.playing = true;
    const btn = $('pulsePlay');
    btn.textContent = '❚❚ Pause';
    btn.setAttribute('aria-pressed', 'true');
    S.globe.ringsData([]);
    tick();
  }

  function pause() {
    S.playing = false;
    clearTimeout(S.timer);
    const btn = $('pulsePlay');
    btn.textContent = '▶ Play';
    btn.setAttribute('aria-pressed', 'false');
    if (S.globe) S.globe.pointsTransitionDuration(500);
  }

  function buildTimeline() {
    const range = $('pulseRange');
    range.max = S.tl.nW - 1;
    const pct = (w) => (w / (S.tl.nW - 1)) * 100;

    // Hatched bands where WAQI published no data, and a year scale under the slider.
    $('pulseTrack').insertAdjacentHTML('afterbegin', S.tl.gaps
      .map((g) => `<span class="pulse-gap" style="left:${pct(g.from)}%;width:${pct(g.to + 1) - pct(g.from)}%" title="No data: ${esc(g.label)}"></span>`)
      .join(''));
    const firstYear = weekDate(0).getUTCFullYear() + 1;
    const lastYear = weekDate(S.tl.nW - 1).getUTCFullYear();
    let years = '';
    for (let y = firstYear; y <= lastYear; y++) {
      const w = (Date.UTC(y, 0, 1) - S.tl.first) / (7 * DAY_MS);
      years += `<span class="${y % 2 ? 'is-odd' : ''}" style="left:${pct(w)}%">${y}</span>`;
    }
    $('pulseYears').innerHTML = years;

    $('pulseEvents').innerHTML = S.tl.events
      .map((ev) => `<button class="chip" type="button" data-event="${esc(ev.id)}">${esc(ev.label)} <small>${weekDate(ev.week).getUTCFullYear()}</small></button>`)
      .join('');
    $('pulseEventsWrap').hidden = !S.tl.events.length;

    range.addEventListener('input', () => { pause(); setWeek(Number(range.value)); });
    $('pulsePlay').addEventListener('click', () => (S.playing ? pause() : play()));
    $('pulseSpeed').addEventListener('change', (e) => { S.speed = Number(e.target.value) || 1; });
    $('pulseEvents').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-event]');
      const ev = btn && S.tl.events.find((x) => x.id === btn.dataset.event);
      if (ev) showEvent(ev);
    });
    S.week = S.tl.nW - 1;   // start on the latest week; Play starts again from 2015
    syncWeekLabels();
  }

  function showEvent(ev) {
    if (S.mode !== 'timelapse') setMode('timelapse');
    pause();
    setWeek(ev.week);
    S.event = ev;
    S.globe.ringsData([{ lat: ev.lat, lng: ev.lon }]);
    selectCity(ev.city, { fly: true, altitude: 1.45 });
    const box = $('pulseEvent');
    box.hidden = false;
    box.innerHTML = `<button type="button" class="pulse-close" aria-label="Close">×</button>
      <span class="eyebrow">${esc(fmtDay(weekDate(ev.week)))}</span>
      <h3 class="pulse-event-title">${esc(ev.label)}</h3>
      <p>${esc(ev.about)} ${esc(ev.note)}</p>`;
    box.querySelector('.pulse-close').addEventListener('click', clearEvent);
  }

  function clearEvent() {
    S.event = null;
    $('pulseEvent').hidden = true;
    if (S.globe && S.mode === 'timelapse') S.globe.ringsData([]);
  }

  /* Legend and sources */

  function renderLegend() {
    $('pulseLegend').innerHTML = S.mode === 'accuracy'
      ? Object.values(GRADE).map((g) => `<span><span class="dot" style="background:${g.color}"></span>${esc(g.label)}</span>`).join('') +
        '<span class="pulse-legend-note">Taller columns: right category more often</span>'
      : AQI.BANDS.map((b) => `<span><span class="dot" style="background:${b.color}"></span>${esc(b.short)}</span>`).join('');
  }

  function renderSource() {
    const st = S.tl.stats;
    const parts = [];
    parts.push(`Time-lapse: weekly averages of WAQI's historical daily city data, ${AQI.fmtInt(st.cities)} cities in ${st.countries} countries, ` +
      `${fmtDay(new Date(Date.parse(st.period[0])))} to ${fmtDay(new Date(Date.parse(st.period[1])))}` +
      (S.tl.gaps.length ? '; WAQI published only January to early July for 2015–2018, so the later months are gaps.' : '.'));
    if (S.live) {
      parts.push(`Live: the station nearest each city centre, from the World Air Quality Index project (aqicn.org), refreshed every ${S.live.refresh_minutes} minutes.`);
      if (S.live.forecast) parts.push(`Tomorrow: AeroCast's ${S.live.forecast.model} forecast model (typical error ±${fmtError(S.live.forecast.typical_error)} AQI).`);
    }
    if (S.rel) {
      const day = (iso) => fmtDay(new Date(Date.parse(iso)));
      parts.push(`Accuracy: the forecast's record on held-out 2026 test days (${day(S.rel.period[0])} to ${day(S.rel.period[1])}), ` +
        'faulty sensor readings removed; the live record is added day by day.');
    }
    parts.push('Data from WAQI and the originating environmental agencies; WAQI states it is not fully verified.');
    $('pulseSource').textContent = parts.join(' ');
  }

  /* Start */

  root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => !b.disabled && setMode(b.dataset.mode)));
  // Leaving the Planet Pulse tab stops the time-lapse (the globe itself pauses when off screen).
  document.addEventListener('dashtab:change', (e) => { if (e.detail !== 'pulse') pause(); });
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-city]');
    if (btn) selectCity(btn.dataset.city, { fly: true, scroll: true });
  });

  (async function start() {
    renderLegend();
    if (typeof window.Globe !== 'function' || !webglAvailable()) {
      stageMessage('This browser could not start the 3D globe (it needs WebGL). The Policy Lab and Data & models tabs still work.');
      root.querySelectorAll('[data-mode]').forEach((b) => { b.disabled = true; });
      return;
    }
    try {
      S.tl = decode(await API.pulseTimelapse());
    } catch (e) {
      stageMessage(`The globe's data could not be loaded. ${e.message}`);
      return;
    }
    buildPoints();
    buildGlobe();
    buildTimeline();
    renderSource();
    setMode('timelapse');   // something to show straight away
    loadReliability();      // the Accuracy view; no need to wait for it
    await loadLive();
    if (S.live && (S.live.status === 'ready' || S.live.cities.length >= 50)) setMode('live');
  })();
})();
