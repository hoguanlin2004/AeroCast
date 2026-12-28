/*
 * Predict page: a live "what-if" simulator (POST /api/predict).
 * Requests are debounced and sent with log: false while the sliders move, so only predictions
 * recorded with the button are logged. Slider ranges are the min/max the models were trained on
 * (data/feature_ranges.json), and the backend enforces the same bounds.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const GROUPS = [
    {
      title: 'Particulate matter',
      fields: [
        { key: 'pm25', label: 'PM2.5', unit: 'µg/m³', min: 0, max: 78.55, step: 0.5 },
        { key: 'pm10', label: 'PM10', unit: 'µg/m³', min: 0, max: 170, step: 1 },
      ],
    },
    {
      title: 'Gases',
      fields: [
        { key: 'no', label: 'NO', unit: 'µg/m³', min: 0, max: 155.5, step: 0.5 },
        { key: 'no2', label: 'NO₂', unit: 'µg/m³', min: 0, max: 66.23, step: 0.5 },
        { key: 'nox', label: 'NOx', unit: 'ppb', min: 0, max: 325.91, step: 1 },
        { key: 'nh3', label: 'NH₃', unit: 'µg/m³', min: 0, max: 91.55, step: 0.5 },
        { key: 'co', label: 'CO', unit: 'mg/m³', min: 0, max: 2.31, step: 0.01 },
        { key: 'so2', label: 'SO₂', unit: 'µg/m³', min: 0, max: 24.1, step: 0.1 },
        { key: 'o3', label: 'O₃', unit: 'µg/m³', min: 0, max: 93.17, step: 0.5 },
      ],
    },
    {
      title: 'Weather',
      fields: [
        { key: 'wind_speed', label: 'Wind speed', unit: 'km/h', min: 0, max: 48.3, step: 0.5 },
        { key: 'humidity', label: 'Humidity', unit: '%', min: 5, max: 100, step: 1 },
      ],
    },
  ];
  const FIELDS = GROUPS.flatMap((g) => g.fields);

  // Clean / typical come from the dataset's own quartiles; the others are plausible situations
  // kept inside the range the models were trained on.
  const SCENARIOS = [
    { id: 'clean', label: 'Clean air', icon: '🌿', values: { pm25: 13.3, pm10: 23.7, no: 6.18, no2: 13.58, nox: 13.92, nh3: 4.37, co: 0.4, so2: 3.5, o3: 30.33, wind_speed: 14.26, humidity: 66 } },
    { id: 'typical', label: 'Typical city', icon: '🏙️', values: { pm25: 21.78, pm10: 40.04, no: 10.29, no2: 21.56, nox: 22.44, nh3: 7.42, co: 0.64, so2: 6.16, o3: 41.32, wind_speed: 10.66, humidity: 66 } },
    { id: 'rush', label: 'Rush hour', icon: '🚗', values: { pm25: 35, pm10: 70, no: 60, no2: 55, nox: 120, nh3: 10, co: 1.6, so2: 9, o3: 25, wind_speed: 6, humidity: 65 } },
    { id: 'haze', label: 'Haze season', icon: '🌫️', values: { pm25: 75, pm10: 160, no: 20, no2: 35, nox: 40, nh3: 15, co: 2, so2: 14, o3: 45, wind_speed: 3, humidity: 80 } },
    { id: 'windy', label: 'Windy day', icon: '💨', values: { pm25: 10, pm10: 18, no: 4, no2: 10, nox: 10, nh3: 3, co: 0.3, so2: 2.5, o3: 50, wind_speed: 35, humidity: 55 } },
    { id: 'ozone', label: 'Hot afternoon', icon: '☀️', values: { pm25: 20, pm10: 35, no: 5, no2: 15, nox: 18, nh3: 6, co: 0.5, so2: 5, o3: 90, wind_speed: 9, humidity: 40 } },
  ];

  /* Build the controls */

  $('scenarios').innerHTML = SCENARIOS.map((s) =>
    `<button class="scenario" type="button" data-scenario="${s.id}" aria-pressed="false"><span aria-hidden="true">${s.icon}</span>${s.label}</button>`
  ).join('');

  const fmt = (f, v) => (f.step < 0.1 ? Number(v).toFixed(2) : f.step < 1 ? Number(v).toFixed(1) : String(Math.round(v)));

  $('groups').innerHTML = GROUPS.map((g) => `<fieldset class="field-group">
      <legend>${g.title}</legend>
      ${g.fields.map((f) => `<div class="slider-row">
        <label class="slider-label" for="s-${f.key}">${f.label} <span class="unit">${f.unit}</span></label>
        <input class="sim-range" id="s-${f.key}" type="range" min="${f.min}" max="${f.max}" step="${f.step}">
        <input class="form-control form-control-sm sim-num" id="f-${f.key}" type="number" inputmode="decimal"
               min="${f.min}" max="${f.max}" step="any" aria-label="${f.label} value in ${f.unit}" required>
      </div>`).join('')}
    </fieldset>`).join('');

  function paintRange(f) {
    const r = $('s-' + f.key);
    const p = ((Number(r.value) - f.min) / (f.max - f.min)) * 100;
    r.style.setProperty('--p', `${Math.max(0, Math.min(100, p))}%`);
  }

  function setValues(values) {
    FIELDS.forEach((f) => {
      const v = values[f.key];
      $('s-' + f.key).value = v;
      $('f-' + f.key).value = fmt(f, v);
      paintRange(f);
    });
  }

  function markScenario(id) {
    document.querySelectorAll('[data-scenario]').forEach((b) => {
      const on = b.dataset.scenario === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  FIELDS.forEach((f) => {
    const range = $('s-' + f.key);
    const num = $('f-' + f.key);
    range.addEventListener('input', () => {
      num.value = fmt(f, range.value);
      paintRange(f);
      markScenario(null);
      schedule();
    });
    num.addEventListener('input', () => {
      const v = Number(num.value);
      if (num.value === '' || Number.isNaN(v) || v < f.min || v > f.max) return; // wait for a valid number
      range.value = v;
      paintRange(f);
      markScenario(null);
      schedule();
    });
    num.addEventListener('change', () => {
      let v = Number(num.value);
      if (num.value === '' || Number.isNaN(v)) v = Number(range.value);
      v = Math.max(f.min, Math.min(f.max, v));
      num.value = fmt(f, v);
      range.value = v;
      paintRange(f);
      schedule();
    });
  });

  $('scenarios').addEventListener('click', (e) => {
    const b = e.target.closest('[data-scenario]');
    if (!b) return;
    const s = SCENARIOS.find((x) => x.id === b.dataset.scenario);
    setValues(s.values);
    markScenario(s.id);
    schedule(0);
  });

  $('modelSelect').addEventListener('change', () => schedule(0));
  $('resetBtn').addEventListener('click', () => {
    setValues(SCENARIOS[1].values);
    markScenario('typical');
    $('modelSelect').value = 'best';
    schedule(0);
  });

  /* Predicting */

  function payload(log) {
    const body = { model: $('modelSelect').value, log, explain: true };
    FIELDS.forEach((f) => { body[f.key] = Number($('s-' + f.key).value); });
    return body;
  }

  let timer = null;
  let seq = 0;
  let shownAqi = 0;
  let lastResult = null;

  function schedule(delay = 220) {
    clearTimeout(timer);
    $('liveBadge').classList.add('is-busy');
    timer = setTimeout(() => run(false), delay);
  }

  async function run(log) {
    const id = ++seq;
    try {
      const res = await API.predict(payload(log));
      if (id !== seq) return; // a newer request is on its way
      lastResult = res;
      render(res);
      $('simStatus').textContent = log
        ? `Recorded at ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}: the readings and results are saved on the server, with no personal details.`
        : '';
    } catch (e) {
      if (id !== seq) return;
      $('simStatus').textContent = e.message || 'The prediction failed. Check that the API is running.';
    } finally {
      if (id === seq) $('liveBadge').classList.remove('is-busy');
    }
  }

  function tween(el, from, to) {
    if (reduce) { el.textContent = Math.round(to); return; }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 400);
      el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function render(res) {
    const aqi = Number(res.selected.aqi);
    const band = AQI.bandFor(aqi);
    const box = $('simResult');
    box.style.setProperty('--tint', band.tint);
    box.style.setProperty('--band', band.color);
    tween($('simNumber'), shownAqi, aqi);
    shownAqi = aqi;
    $('simBand').innerHTML = `<span class="dot" style="background:${band.color}"></span><span>${AQI.esc(band.name)}</span>`;
    $('simVia').textContent = `Estimate from the ${res.selected.model} model.`;
    AQI.setRibbon($('simRibbon'), aqi);
    $('simGuidance').innerHTML = AQI.guidanceHTML(band);

    // Three models as bars on a shared 0-200 scale.
    $('simModels').innerHTML = res.all.map((m) => {
      const b = AQI.bandFor(m.aqi);
      const used = m.model === res.selected.model;
      return `<div class="sm-row${used ? ' is-used' : ''}">
        <span class="sm-name">${AQI.esc(m.model)}</span>
        <span class="sm-track"><span class="sm-fill" style="width:${Math.min(100, (m.aqi / 200) * 100)}%;background:${b.color}"></span></span>
        <span class="sm-val">${Math.round(m.aqi)}</span>
      </div>`;
    }).join('');

    // Drivers: diverging bars, red pushes the AQI up, green pulls it down.
    const drivers = (res.explain || []).filter((d) => Math.abs(d.impact) >= 0.5).slice(0, 6);
    const nameOf = (d) => (FIELDS.find((f) => f.key === d.key) || d).label;   // the sliders' names (NO₂, O₃)
    const maxAbs = Math.max(5, ...drivers.map((d) => Math.abs(d.impact)));
    $('simDrivers').innerHTML = drivers.length
      ? drivers.map((d) => {
        const w = (Math.abs(d.impact) / maxAbs) * 50;
        const up = d.impact > 0;
        return `<div class="dv-row">
          <span class="dv-name">${AQI.esc(nameOf(d))}</span>
          <span class="dv-track"><span class="dv-fill ${up ? 'up' : 'down'}" style="width:${w}%"></span></span>
          <span class="dv-val ${up ? 'up' : 'down'}">${up ? '+' : '−'}${Math.abs(d.impact).toFixed(1)}</span>
        </div>`;
      }).join('')
      : '<p class="text-secondary mb-0">Every reading is close to a clean-air day, so nothing stands out.</p>';
  }

  $('predictForm').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    run(true);
  });

  $('simAsk').addEventListener('click', () => {
    const aqi = lastResult ? Math.round(lastResult.selected.aqi) : null;
    const q = aqi != null ? `What does an AQI of ${aqi} mean?` : 'What does the AQI mean?';
    if (window.AeroBot) window.AeroBot.ask(q);
    else location.href = 'assistant.html?ask=' + encodeURIComponent(q);
  });

  // Start on the typical city so the panel is never empty.
  setValues(SCENARIOS[1].values);
  markScenario('typical');
  schedule(0);
})();
