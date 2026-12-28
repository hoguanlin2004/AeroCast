/*
 * Policy Lab (Dashboard tab). The method and its limits are described in
 * aerocast-backend/policy_lab.py. Nothing loads until the tab is first opened.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const root = $('policySection');
  if (!root) return;
  const esc = AQI.esc;
  // byKey: city key -> city; byCountry: country code -> its cities (sorted); short: code -> data note
  const S = { meta: null, byKey: new Map(), byCountry: new Map(), short: new Map(), chart: null, started: false, request: 0 };
  const SHORT = { no2: 'NO₂', pm25: 'PM2.5', pm10: 'PM10', o3: 'Ozone', so2: 'SO₂', co: 'CO', aqi: 'AQI' };

  const countryName = AQI.countryName;   // the same country names as the Dashboard
  const cityLabel = (c) => `${c.n}, ${countryName(c.c)}`;
  const pct = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(Math.round(x * 100))}%`;
  const day = (iso) => AQI.fmtDate(iso + 'T12:00:00');
  const WEATHER_NAMES = { temperature: 'temperature', humidity: 'humidity', pressure: 'pressure', 'wind-speed': 'wind',
    dew: 'dew point', precipitation: 'rainfall' };

  /* Set-up */

  async function start() {
    if (S.started) return;
    S.started = true;
    try {
      S.meta = await API.policyCities();
    } catch (e) {
      $('policyForm').hidden = true;
      showResult(`<div class="state-msg" role="status">${esc(e.message || 'The Policy Lab is not available right now.')}</div>`);
      return;
    }
    if (!S.meta.available) {
      $('policyForm').hidden = true;
      showResult(`<div class="state-msg" role="status">The Policy Lab's data isn't on this server yet (run build_policy_data.py on the backend).</div>`);
    }
    buildCountries();
    fillCities('');
    ['policyStart', 'policyEnd'].forEach((id) => { $(id).min = S.meta.first_day; $(id).max = S.meta.last_day; });
    if (S.meta.examples.length) {
      $('policyExamplesWrap').hidden = false;
      $('policyExamples').innerHTML = S.meta.examples
        .map((x, i) => `<button type="button" class="chip" data-example="${i}">${esc(x.label)}</button>`).join('');
    }
    renderSource();
  }

  // Every country in the data, by name, including those where no city has a year of data yet.
  function buildCountries() {
    S.meta.cities.forEach((c) => {
      S.byKey.set(c.k, c);
      if (!S.byCountry.has(c.c)) S.byCountry.set(c.c, []);
      S.byCountry.get(c.c).push(c);
    });
    S.byCountry.forEach((list) => list.sort((a, b) => a.n.localeCompare(b.n)));
    (S.meta.short_history || []).forEach((s) => {
      S.short.set(s.c, s);
      if (!S.byCountry.has(s.c)) S.byCountry.set(s.c, []);
    });
    const codes = [...S.byCountry.keys()].sort((a, b) => countryName(a).localeCompare(countryName(b)));
    const label = (code) => {
      const n = S.byCountry.get(code).length;
      return n ? `${countryName(code)} (${n} ${n === 1 ? 'city' : 'cities'})` : `${countryName(code)} (not enough data yet)`;
    };
    $('policyCountry').innerHTML = '<option value="">Choose a country</option>' +
      codes.map((code) => `<option value="${esc(code)}">${esc(label(code))}</option>`).join('');
  }

  // The City list for a country: blank and disabled when no country is chosen or it has no city to offer.
  function fillCities(code, preferredKey) {
    const sel = $('policyCity');
    const list = (code && S.byCountry.get(code)) || [];
    sel.disabled = !list.length;
    sel.innerHTML = !list.length ? ''
      : (list.length > 1 ? '<option value="">Choose a city</option>' : '') +
        list.map((c) => `<option value="${esc(c.k)}">${esc(c.n)}</option>`).join('');
    if (preferredKey && list.some((c) => c.k === preferredKey)) sel.value = preferredKey;
    fillPollutants(selectedCity());
  }

  function selectedCity() {
    return S.byKey.get($('policyCity').value) || null;
  }

  function fillPollutants(city, preferred) {
    const sel = $('policyPollutant');
    const keys = city ? Object.keys(city.pollutants) : Object.keys(S.meta.pollutants);
    const want = preferred || sel.value || 'no2';
    sel.innerHTML = keys.map((p) => `<option value="${p}">${esc(S.meta.pollutants[p] || p)}</option>`).join('');
    sel.value = keys.includes(want) ? want : keys[0];
    hint();
  }

  function hint() {
    const code = $('policyCountry').value;
    const cities = (code && S.byCountry.get(code)) || [];
    const city = selectedCity();
    const p = $('policyPollutant').value;
    const range = city && city.pollutants[p];
    const minDays = S.meta.min_days || 365;
    let text;
    if (range) {
      text = `${cityLabel(city)} has ${SHORT[p] || p} data from ${day(range[0])} to ${day(range[1])}. The model learns from up to two years before the measure began and needs at least six months, so choose a start at least six months into the data.`;
    } else if (code && !cities.length) {
      const s = S.short.get(code);
      text = `No city in ${countryName(code)} has a full year of readings yet` +
        (s && s.days ? ` (the most is ${AQI.fmtInt(s.days)} days; the Policy Lab needs ${minDays})` : '') +
        ', so it can\'t be analysed yet. The model needs a year of data to learn the city\'s normal seasons.';
    } else if (code) {
      text = `Choose one of the ${cities.length} cities in ${countryName(code)} that have at least a year of readings.`;
    } else {
      text = `Choose a country, then a city. Only cities with at least a year of readings (${minDays} days) are listed.`;
    }
    $('policyHint').textContent = text;
  }

  function showResult(html) {
    const box = $('policyResult');
    box.hidden = false;
    box.innerHTML = html;
  }

  /* Running an analysis */

  async function run(params) {
    const id = ++S.request;
    $('policyRun').disabled = true;
    if (S.chart) { S.chart.destroy(); S.chart = null; }
    showResult('<p class="policy-wait"><span class="policy-spinner" aria-hidden="true"></span>Learning how this city\'s air follows the weather, then running the placebo tests. This takes a few seconds.</p>');
    try {
      const r = await API.policyEvaluate(params);
      if (id === S.request) render(r);
    } catch (e) {
      if (id === S.request) showResult(`<div class="state-msg" role="status">${esc(e.message || 'The analysis failed.')}</div>`);
    } finally {
      if (id === S.request) $('policyRun').disabled = false;
    }
  }

  function render(r) {
    const name = SHORT[r.pollutant] || r.pollutant;
    const e = r.effect;
    const pl = r.placebo;
    const lower = e.abs < 0;
    const code = r.verdict.code;
    const tone = code === 'clear' ? (lower ? 'is-good' : 'is-bad') : code === 'possible' ? 'is-mid' : 'is-none';
    const size = Math.abs(Math.round(e.pct * 100));
    const headline = code === 'none'
      ? `No clear change in ${name}: ${size}% ${lower ? 'lower' : 'higher'} than expected, within normal variation`
      : `${name} was ${size}% ${lower ? 'lower' : 'higher'} than expected without the measure`;

    let chance;
    if (!pl.n) {
      chance = 'There was not enough earlier data for placebo tests, so treat this result with caution.';
    } else {
      const asLarge = pl.pct.filter((x) => Math.abs(x) >= Math.abs(e.pct)).length;
      const spread = `they ranged from ${pct(pl.range_pct[0])} to ${pct(pl.range_pct[1])}`;
      chance = asLarge === 0
        ? `In ${pl.n} earlier periods of the same length with no measure, the expected line was never off by this much (${spread}), so the change is very unlikely to be chance.`
        : `In ${pl.n} earlier periods of the same length with no measure, the expected line was off by at least this much ${asLarge} time${asLarge === 1 ? '' : 's'} (${spread}), so ${code === 'none' ? "this change can't be told apart from normal variation" : 'the change is unusual, but not conclusively so'}.`;
    }
    const weather = r.fit.weather.map((w) => WEATHER_NAMES[w] || w);
    const listed = weather.length > 1 ? `${weather.slice(0, -1).join(', ')} and ${weather[weather.length - 1]}` : weather[0];
    const fitText = `Weather and the season explain ${Math.round(Math.max(0, r.fit.r2) * 100)}% of ${esc(r.city.n)}'s day-to-day ${name} ` +
      `(out-of-bag R²). The model learned from ${AQI.fmtInt(r.fit.train_days)} days between ${day(r.fit.train_from)} and ` +
      `${day(r.fit.train_to)}, using ${esc(listed)}, the time of year, the day of the week and a slow trend.`;

    showResult(`
      <div class="policy-verdict ${tone}">
        <span class="policy-verdict-tag">${esc(r.verdict.label)}</span>
        <h3>${esc(headline)}</h3>
        <p>${esc(r.city.n)}, ${esc(countryName(r.city.c))} · ${day(r.period.start)} to ${day(r.period.end)} · ${r.period.days_with_data} days with data</p>
      </div>
      <div class="policy-stats">
        <div><span>Actual average</span><strong>${r.actual_mean}</strong><small>${esc(name)}, AQI sub-index</small></div>
        <div><span>Expected without the measure</span><strong>${r.expected_mean}</strong><small>from the weather that period</small></div>
        <div><span>Difference</span><strong>${pct(e.pct)}</strong><small>${e.ci_pct
          ? `95% interval ${pct(e.ci_pct[0])} to ${pct(e.ci_pct[1])}`
          : `95% interval ${e.ci_abs[0]} to ${e.ci_abs[1]} AQI points`}</small></div>
      </div>
      <h4 class="policy-sub">Weekly ${esc(name)}: what happened and what the weather alone would have produced</h4>
      <div class="chart-box medium policy-chart"><canvas id="policyChart" role="img" aria-label="Weekly ${esc(name)}, actual and expected without the measure; the shaded weeks are the measure"></canvas></div>
      ${placeboStrip(r)}
      <div class="policy-explain">
        <p><strong>Is it bigger than chance?</strong> ${chance}</p>
        <p><strong>How the expected line was made:</strong> ${fitText}</p>
        <p class="policy-caveat">This shows what changed when the measure began, not proof that the measure caused it. Anything else that changed at the same time (other policies, new monitoring stations, a fire season) is mixed in.</p>
      </div>`);
    drawChart(r, name);
  }

  // Each placebo is a grey dot; the measure is the coloured bar. A real effect sits outside the dots.
  function placeboStrip(r) {
    const pl = r.placebo.pct || [];
    if (!pl.length) return '';
    const m = Math.max(0.2, Math.abs(r.effect.pct), ...pl.map(Math.abs)) * 1.15;
    const x = (v) => (4 + ((v + m) / (2 * m)) * 92).toFixed(2);
    const dots = pl.map((v) => `<circle cx="${x(v)}%" cy="22" r="5" class="pp-dot"><title>Placebo period: ${pct(v)}</title></circle>`).join('');
    return `<h4 class="policy-sub">The measure against ${pl.length} placebo periods with no measure</h4>
      <svg class="pp-strip" width="100%" height="44" role="img" aria-label="${pl.length} placebo effects between ${pct(Math.min(...pl))} and ${pct(Math.max(...pl))}; this measure ${pct(r.effect.pct)}">
        <line x1="4%" x2="96%" y1="22" y2="22" class="pp-axis"></line>
        <line x1="${x(0)}%" x2="${x(0)}%" y1="9" y2="35" class="pp-zero"></line>
        ${dots}
        <line x1="${x(r.effect.pct)}%" x2="${x(r.effect.pct)}%" y1="3" y2="41" class="pp-real"></line>
      </svg>
      <div class="pp-labels"><span>${pct(-m)}</span><span>no change</span><span>${pct(m)}</span></div>
      <div class="pp-key"><span><span class="pp-key-dot"></span>Placebo period</span><span><span class="pp-key-bar"></span>This measure</span></div>`;
  }

  function drawChart(r, name) {
    if (typeof Chart !== 'function') return;
    const weeks = r.chart.map((w) => w.week);
    const start = Date.parse(r.period.start);
    const end = Date.parse(r.period.end);
    const inPeriod = weeks.map((w) => { const t = Date.parse(w); return t + 6 * 864e5 >= start && t <= end; });
    const shade = {
      id: 'policyShade',
      beforeDatasetsDraw(chart) {
        const idx = inPeriod.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
        if (!idx.length) return;
        const xs = chart.scales.x;
        const half = weeks.length > 1 ? (xs.getPixelForValue(1) - xs.getPixelForValue(0)) / 2 : 10;
        const { top, bottom } = chart.chartArea;
        const ctx = chart.ctx;
        ctx.save();
        ctx.fillStyle = 'rgba(153, 69, 255, 0.16)';
        ctx.fillRect(xs.getPixelForValue(idx[0]) - half, top, xs.getPixelForValue(idx[idx.length - 1]) - xs.getPixelForValue(idx[0]) + 2 * half, bottom - top);
        ctx.restore();
      },
    };
    const fmtWeek = (w) => new Date(w + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    S.chart = new Chart($('policyChart'), {
      type: 'line',
      data: {
        labels: weeks,
        datasets: [
          { label: 'Actual', data: r.chart.map((w) => w.actual), borderColor: '#ffffff', backgroundColor: '#ffffff', borderWidth: 2, pointRadius: 0, tension: 0.25 },
          { label: 'Expected without the measure', data: r.chart.map((w) => w.expected), borderColor: '#9945ff', backgroundColor: '#9945ff', borderDash: [6, 4], borderWidth: 2, pointRadius: 0, tension: 0.25 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'top', align: 'start', labels: { boxWidth: 14, boxHeight: 2 } },
          tooltip: { callbacks: { title: (items) => `Week of ${fmtWeek(weeks[items[0].dataIndex])}${inPeriod[items[0].dataIndex] ? ' (measure)' : ''}` } },
        },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0, callback: (v, i) => new Date(weeks[i] + 'T12:00:00').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }) } },
          y: { beginAtZero: true, title: { display: true, text: `${name}, weekly average (AQI sub-index)` } },
        },
      },
      plugins: [shade],
    });
  }

  function renderSource() {
    const v = S.meta.validation;
    const parts = [];
    if (v) {
      parts.push(`How reliable is this tool? On the 2020 COVID-19 lockdowns it found a clear drop in NO₂ in ${v.lockdowns_clear} of ` +
        `${v.lockdowns} cities, and on ${v.random_tests} random periods when no measure was known it wrongly reported a clear ` +
        `change ${Math.round(v.clear_rate * 100)}% of the time.`);
    }
    parts.push(`Data: WAQI's daily city values, ${day(S.meta.first_day)} to ${day(S.meta.last_day)}, with faulty sensor readings removed. ` +
      'Method: a random-forest weather normalisation (as in Grange et al., 2018) checked with placebo periods.');
    $('policySource').textContent = parts.join(' ');
  }

  /* Events */

  $('policyCountry').addEventListener('change', () => fillCities($('policyCountry').value));
  $('policyCity').addEventListener('change', () => fillPollutants(selectedCity()));
  $('policyPollutant').addEventListener('change', hint);
  $('policyForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const city = selectedCity();
    if (!city) { showResult('<div class="state-msg" role="status">Choose a country and a city first.</div>'); return; }
    if (!$('policyStart').value) { showResult('<div class="state-msg" role="status">Enter the date the measure began.</div>'); return; }
    run({ city: city.k, pollutant: $('policyPollutant').value, start: $('policyStart').value, end: $('policyEnd').value });
  });
  $('policyExamples').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-example]');
    if (!btn) return;
    const x = S.meta.examples[Number(btn.dataset.example)];
    const city = S.byKey.get(x.city);
    if (!city) return;
    $('policyCountry').value = city.c;
    fillCities(city.c, city.k);
    fillPollutants(city, x.pollutant);
    $('policyStart').value = x.start;
    $('policyEnd').value = x.end || '';
    run({ city: x.city, pollutant: x.pollutant, start: x.start, end: x.end });
  });

  // Load the city list only when the tab is first opened (or straight away if it already is open).
  document.addEventListener('dashtab:change', (e) => { if (e.detail === 'policy') start(); });
  if (!$('panel-policy') || !$('panel-policy').hidden) start();
})();
