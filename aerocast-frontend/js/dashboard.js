/*
 * Dashboard page, Data & models tab. The air-quality sections use WAQI's monthly city summaries
 * and follow the filters; the model sections use the Kaggle training data and don't.
 * filters = { country, city, from, to, measure }; from and to are months such as "2020-06".
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  // Dark "Prism Flux" theme: light text, faint grid, neon series colours.
  const INK = '#ffffff';
  const SLATE = '#b0b0b0';
  const GRID = 'rgba(255,255,255,0.08)';
  const FONT = '"Rajdhani","Segoe UI",system-ui,sans-serif';
  const BLUE = '#00a8ff';
  const SKY = '#7fd3ff';
  const ORANGE = '#ff9f43';
  const OLIVE = '#c8d84a';
  const PURPLE = '#9945ff';
  const HEAT_SCALE = [[0, '#00a8ff'], [0.5, '#1a1a1a'], [1, '#ff3366']];

  Chart.defaults.font.family = FONT;
  Chart.defaults.font.size = 14;
  Chart.defaults.font.weight = 500;
  Chart.defaults.color = SLATE;
  Chart.defaults.borderColor = GRID;
  Chart.defaults.plugins.tooltip.backgroundColor = 'rgba(18,18,18,0.95)';
  Chart.defaults.plugins.tooltip.borderColor = '#3a3a3a';
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.titleColor = INK;
  Chart.defaults.plugins.tooltip.bodyColor = SLATE;

  const PLOT_BASE = {
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    font: { family: FONT, color: SLATE, size: 14 },
    hoverlabel: { bgcolor: '#121212', bordercolor: '#3a3a3a', font: { family: FONT, color: INK, size: 14 } },
  };
  const PLOT_CFG = { displayModeBar: false, responsive: true };

  const DEFAULTS = { country: '', city: '', from: '2015-01', to: '2026-11', measure: 'AQI' };
  const state = { ...DEFAULTS };
  const charts = {};
  let cityMap = {};
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const COMPARE_MAX = 5;
  const COMPARE_COLORS = ['#00a8ff', '#ff9f43', '#9945ff', '#00ff88', '#ff4d8d'];
  const compare = { measure: 'AQI', countries: [] };

  /* Small helpers */

  function showError(el, message) {
    let box = el.querySelector('.state-msg');
    if (!box) {
      box = document.createElement('div');
      box.className = 'state-msg';
      box.setAttribute('role', 'alert');
      el.appendChild(box);
    }
    box.textContent = message || 'This chart could not be loaded. Check that the API is running and try again.';
  }
  function clearError(el) {
    const box = el.querySelector('.state-msg');
    if (box) box.remove();
  }
  function failPlot(el, err) {
    Plotly.purge(el);
    showError(el, err && err.message);
  }
  function makeChart(key, canvas, config) {
    if (charts[key]) charts[key].destroy();
    charts[key] = new Chart(canvas, config);
  }
  // Pollutants are AQI sub-indices: "PM2.5 sub-index", and plain "AQI" for the AQI itself.
  const measureLabel = (measure) => (measure === 'AQI' ? 'AQI' : `${measure} sub-index`);
  const POLLUTANT_ORDER = ['PM2.5', 'PM10', 'NO2', 'SO2', 'O3', 'CO'];

  /* Filtered sections */

  async function drawSummary() {
    const el = $('summary');
    try {
      const s = await API.dashSummary(state);
      const c = s.countries === 1 ? 'country' : 'countries';
      el.innerHTML = s.records
        ? `Showing <strong>${AQI.fmtInt(s.records)}</strong> daily readings from <strong>${AQI.fmtInt(s.cities)}</strong> ${s.cities === 1 ? 'city' : 'cities'} in <strong>${AQI.fmtInt(s.countries)}</strong> ${c}, ${AQI.fmtDate(s.start)} to ${AQI.fmtDate(s.end)}.`
        : 'No readings for this selection. Widen the date range or pick another place.';
    } catch (e) {
      el.textContent = 'The summary could not be loaded.';
    }
  }

  async function drawTrend() {
    const el = $('trendChart');
    try {
      const d = await API.dashTrend(state);
      if (!d.values.some((v) => v != null)) throw new Error('No readings for this selection. Widen the date range or pick another place.');
      clearError(el);

      const isAqi = d.measure === 'AQI';
      const peak = Math.max(...d.values.filter((v) => v != null)) * 1.15;
      const yTop = isAqi ? Math.max(peak, 110) : peak;
      const shapes = [];
      const annotations = [];
      if (isAqi) {
        AQI.BANDS.forEach((b) => {
          if (b.lo >= yTop) return;
          const top = Math.min(b.hi, yTop);
          shapes.push({ type: 'rect', xref: 'paper', x0: 0, x1: 1, yref: 'y', y0: b.lo, y1: top, fillcolor: b.tint, line: { width: 0 }, layer: 'below' });
          annotations.push({ xref: 'paper', x: 1.006, xanchor: 'left', yref: 'y', y: (b.lo + top) / 2, text: b.short, showarrow: false, font: { size: 12, color: SLATE } });
        });
      }
      Plotly.react(
        el,
        [{
          x: d.dates, y: d.values, type: 'scatter', mode: 'lines', connectgaps: false,
          line: { color: BLUE, width: 2.5 },
          hovertemplate: `%{x|%b %Y}<br>${measureLabel(d.measure)} %{y}<extra></extra>`,
        }],
        {
          ...PLOT_BASE,
          margin: { l: 56, r: isAqi ? 110 : 16, t: 8, b: 40 },
          shapes, annotations,
          xaxis: { gridcolor: GRID, tickformat: d.dates.length > 36 ? '%Y' : '%b %Y', showline: false },
          yaxis: {
            range: [0, yTop], gridcolor: isAqi ? 'rgba(0,0,0,0)' : GRID, zeroline: false,
            title: { text: isAqi ? 'AQI' : `${measureLabel(d.measure)} (AQI scale)`, standoff: 8 },
          },
        },
        PLOT_CFG
      );
    } catch (e) {
      failPlot(el, e);
    }
  }

  async function drawPollutants() {
    const canvas = $('pollutantChart');
    const box = canvas.parentElement;
    try {
      const d = await API.dashPollutants(state);
      clearError(box);
      if (!d.groups.length) throw new Error('No readings for this date range. Widen it and try again.');
      const colors = { 'PM2.5': BLUE, PM10: SKY, NO2: ORANGE, SO2: OLIVE, O3: PURPLE, CO: '#ff4d8d' };
      const scale = 'as AQI sub-indices (US EPA scale), so the pollutants can be compared directly';
      $('pollutantNote').textContent = state.city
        ? `Average level of each pollutant in ${state.city}, ${state.country}, compared with the whole country and all countries in the months the city has data, ${scale}.`
        : state.country
          ? `Average level of each pollutant in ${state.country} compared with all countries in the months it has data, ${scale}.`
          : `Average level of each pollutant in the ${d.top ? d.top.shown : d.groups.length} countries with the highest average AQI ` +
            `(of ${d.top ? d.top.of : d.groups.length} with data in this period), ${scale}. Choose a country above to compare it with all countries. ` +
            'Countries with only one or two cities reflect just those cities.';
      makeChart('pollutants', canvas, {
        type: 'bar',
        data: {
          labels: d.groups,
          // A fixed order (JSON objects arrive with their keys sorted alphabetically)
          datasets: POLLUTANT_ORDER.filter((name) => name in d.series).map((name) => ({
            label: name, data: d.series[name], backgroundColor: colors[name] || SLATE, borderRadius: 3,
          })),
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12 } },
            tooltip: { callbacks: { label: (c) => `${c.dataset.label} sub-index: ${c.parsed.y}` } },
          },
          scales: {
            x: { grid: { display: false } },
            y: { beginAtZero: true, grid: { color: GRID }, title: { display: true, text: d.unit || 'AQI sub-index' } },
          },
        },
      });
    } catch (e) {
      if (charts.pollutants) charts.pollutants.destroy();
      showError(box, e.message);
    }
  }

  async function drawCategories() {
    const canvas = $('categoryChart');
    const box = canvas.parentElement;
    try {
      const d = await API.dashCategories(state);
      if (!d.total) throw new Error('No readings for this selection. Widen the date range or pick another place.');
      clearError(box);
      $('categoryNote').textContent =
        `Share of ${AQI.fmtInt(d.total)} city-days in each US EPA health category, from each city's daily AQI. ` +
        'The values are not capped, so the worst days (Very unhealthy and Hazardous) show at their real level.';
      makeChart('categories', canvas, {
        type: 'bar',
        data: {
          labels: d.labels,
          datasets: [{ data: d.percents, backgroundColor: AQI.BANDS.map((b) => b.color), borderRadius: 3 }],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (c) => `${c.parsed.x}% (${AQI.fmtInt(d.counts[c.dataIndex])} city-days)` } },
          },
          scales: {
            x: { beginAtZero: true, grid: { color: GRID }, title: { display: true, text: 'Percent of days' } },
            y: { grid: { display: false } },
          },
        },
      });
    } catch (e) {
      if (charts.categories) charts.categories.destroy();
      showError(box, e.message);
    }
  }

  // The models' training data (Kaggle), whole dataset: drawn once, the filters don't apply.
  async function drawNormalised() {
    const el = $('normChart');
    try {
      const d = await API.dashNormalised();
      if (!d.dates.length) throw new Error('The training dataset is not available.');
      clearError(el);
      const real = (name) => d.series[name].map((v) => {
        const r = d.ranges[name];
        return +(r.min + v * (r.max - r.min)).toFixed(2);
      });
      const trace = (name, color) => ({
        x: d.dates, y: d.series[name], customdata: real(name), name, type: 'scatter', mode: 'lines',
        line: { color, width: 2.5 },
        hovertemplate: `%{x|%b %Y}<br>${name} %{customdata} ${d.ranges[name].unit} (scaled %{y:.2f})<extra></extra>`,
      });
      Plotly.react(
        el,
        [trace('PM10', BLUE), trace('CO', ORANGE)],
        {
          ...PLOT_BASE,
          margin: { l: 56, r: 16, t: 8, b: 40 },
          legend: { orientation: 'h', y: 1.1, x: 0 },
          xaxis: { gridcolor: GRID, tickformat: d.dates.length > 36 ? '%Y' : '%b %Y' },
          yaxis: { range: [-0.02, 1.05], gridcolor: GRID, zeroline: false, title: { text: 'Scaled value (0 to 1)', standoff: 8 } },
        },
        PLOT_CFG
      );
    } catch (e) {
      failPlot(el, e);
    }
  }

  async function drawCompare() {
    const el = $('compareChart');
    if (!compare.countries.length) {
      Plotly.purge(el);
      showError(el, 'Add at least one country to compare.');
      return;
    }
    try {
      const d = await API.dashCompare({ from: state.from, to: state.to, measure: compare.measure, countries: compare.countries });
      if (!d.dates.length) throw new Error('No readings for this date range. Widen it and try again.');
      clearError(el);
      Plotly.react(
        el,
        compare.countries.map((c, i) => ({
          x: d.dates, y: d.series[c], name: c, type: 'scatter', mode: 'lines', connectgaps: false,
          line: { color: COMPARE_COLORS[i % COMPARE_COLORS.length], width: 2.2 },
          hovertemplate: `${AQI.esc(c)}<br>%{x|%b %Y}: ${measureLabel(compare.measure)} %{y}<extra></extra>`,
        })),
        {
          ...PLOT_BASE,
          margin: { l: 56, r: 16, t: 8, b: 40 },
          legend: { orientation: 'h', y: 1.12, x: 0 },
          xaxis: { gridcolor: GRID, tickformat: d.dates.length > 36 ? '%Y' : '%b %Y' },
          yaxis: { rangemode: 'tozero', gridcolor: GRID, zeroline: false, title: { text: compare.measure === 'AQI' ? 'AQI' : `${measureLabel(compare.measure)} (AQI scale)`, standoff: 8 } },
        },
        PLOT_CFG
      );
    } catch (e) {
      failPlot(el, e);
    }
  }

  // Countries are picked from a list and shown as removable chips (too many for checkboxes).
  let compareAll = [];

  function buildCompare(countries) {
    compareAll = countries;
    compare.countries = ['India', 'China', 'United States'].filter((c) => countries.includes(c)).slice(0, COMPARE_MAX);
    if (!compare.countries.length) compare.countries = countries.slice(0, 2);
    renderCompareControls();
    $('compareAdd').addEventListener('change', (e) => {
      const c = e.target.value;
      if (c && !compare.countries.includes(c) && compare.countries.length < COMPARE_MAX) compare.countries.push(c);
      renderCompareControls();
      drawCompare();
    });
    $('compareChips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove]');
      if (!btn) return;
      compare.countries = compare.countries.filter((c) => c !== btn.dataset.remove);
      renderCompareControls();
      drawCompare();
      $('compareAdd').focus();
    });
  }

  function renderCompareControls() {
    const add = $('compareAdd');
    const full = compare.countries.length >= COMPARE_MAX;
    add.innerHTML = `<option value="">${full ? `Up to ${COMPARE_MAX} countries: remove one to add another` : 'Add a country to compare'}</option>` +
      compareAll.filter((c) => !compare.countries.includes(c)).map((c) => `<option value="${AQI.esc(c)}">${AQI.esc(c)}</option>`).join('');
    add.disabled = full;
    $('compareChips').innerHTML = compare.countries.map((c, i) =>
      `<span class="compare-chip" style="--chip:${COMPARE_COLORS[i % COMPARE_COLORS.length]}">${AQI.esc(c)}` +
      `<button type="button" data-remove="${AQI.esc(c)}" aria-label="Remove ${AQI.esc(c)}">×</button></span>`).join('');
  }

  /* Whole-dataset sections (not affected by the filters) */

  async function drawHeatmap() {
    const el = $('heatmap');
    try {
      const d = await API.dashCorrelation();
      clearError(el);
      Plotly.react(
        el,
        [{
          type: 'heatmap', z: d.matrix, x: d.labels, y: d.labels, zmin: -1, zmax: 1,
          colorscale: HEAT_SCALE,
          text: d.matrix.map((row) => row.map((v) => AQI.minus(v.toFixed(2)))),
          texttemplate: '%{text}', textfont: { size: 11, color: INK },
          xgap: 2, ygap: 2,
          hovertemplate: '%{y} and %{x}: %{z:.2f}<extra></extra>',
          colorbar: { thickness: 12, len: 0.9, tickvals: [-1, -0.5, 0, 0.5, 1] },
        }],
        {
          ...PLOT_BASE,
          margin: { l: 90, r: 16, t: 8, b: 80 },
          xaxis: { tickangle: -40, automargin: true },
          yaxis: { autorange: 'reversed', automargin: true },
        },
        PLOT_CFG
      );
    } catch (e) {
      failPlot(el, e);
    }
  }

  async function drawWeather() {
    const windBox = $('windChart').parentElement;
    const tempBox = $('tempChart').parentElement;
    const heat = $('weatherHeat');
    try {
      const d = await API.dashWeather();
      [windBox, tempBox, heat].forEach(clearError);
      const scale = 'on the AQI scale';
      $('weatherNote').textContent =
        `${AQI.fmtInt(d.city_days)} daily readings from ${AQI.fmtInt(d.cities)} cities in ${d.countries} countries, ` +
        `${AQI.fmtDate(d.period[0])} to ${AQI.fmtDate(d.period[1])}: WAQI's recent daily files (the years the forecast model ` +
        `learned from), over every city, so the filters do not apply here. Pollutant levels are ${scale} (US EPA sub-index), not concentrations.`;
      $('weatherSource').textContent =
        'Source: World Air Quality Index project (aqicn.org) and the originating environmental agencies. WAQI states this data is not fully verified.';

      const w = d.wind_kmh;
      makeChart('wind', $('windChart'), {
        type: 'bar',
        data: {
          labels: w.bands.map((b) => `${b} km/h`),
          datasets: [{ label: 'PM2.5', data: w.series['PM2.5'], backgroundColor: BLUE, borderRadius: 3 }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (c) => `PM2.5 ${c.parsed.y} (${AQI.fmtInt(w.counts[c.dataIndex])} city-days)` } },
          },
          scales: {
            x: { grid: { display: false }, title: { display: true, text: 'Wind speed' } },
            y: { beginAtZero: true, grid: { color: GRID }, title: { display: true, text: `PM2.5, ${scale}` } },
          },
        },
      });

      const t = d.temperature_vs_usual;
      const tColors = { O3: PURPLE, NO2: ORANGE, 'PM2.5': BLUE };
      makeChart('temp', $('tempChart'), {
        type: 'line',
        data: {
          labels: t.bands.map((b) => (b.startsWith('usual') ? 'Usual' : b.replace(' colder', '° colder').replace(' warmer', '° warmer'))),
          datasets: Object.entries(t.series).map(([name, values]) => ({
            label: name, data: values, borderColor: tColors[name] || SLATE, backgroundColor: tColors[name] || SLATE,
            borderWidth: 2.5, pointRadius: 3, tension: 0.25,
          })),
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12 } },
            tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.parsed.y > 0 ? '+' : ''}${c.parsed.y} vs usual` } },
          },
          scales: {
            x: { grid: { display: false }, title: { display: true, text: "Temperature compared with the city's average" } },
            y: { grid: { color: (ctx) => (ctx.tick && ctx.tick.value === 0 ? SLATE : GRID) }, title: { display: true, text: 'Change from usual level' } },
          },
        },
      });

      const c = d.correlation;
      Plotly.react(
        heat,
        [{
          type: 'heatmap', z: c.matrix, x: c.cols, y: c.rows, zmin: -0.5, zmax: 0.5,
          colorscale: HEAT_SCALE,
          text: c.matrix.map((row) => row.map((v) => AQI.minus(v.toFixed(2)))),
          texttemplate: '%{text}', textfont: { size: 12, color: INK },
          xgap: 2, ygap: 2,
          hovertemplate: '%{y} and %{x}: %{z:.2f}<extra></extra>',
          colorbar: { thickness: 12, len: 0.9, tickvals: [-0.5, -0.25, 0, 0.25, 0.5] },
        }],
        {
          ...PLOT_BASE,
          margin: { l: 70, r: 16, t: 8, b: 40 },
          xaxis: { side: 'bottom', automargin: true },
          yaxis: { autorange: 'reversed', automargin: true },
        },
        PLOT_CFG
      );
    } catch (e) {
      ['wind', 'temp'].forEach((k) => { if (charts[k]) charts[k].destroy(); });
      showError(windBox, e.message);
      failPlot(heat, e);
    }
  }

  async function drawImportance() {
    const canvas = $('importanceChart');
    const box = canvas.parentElement;
    try {
      const d = await API.dashImportance();
      clearError(box);
      const feats = [...d.features].sort((a, b) => b.importance - a.importance);
      $('importanceNote').textContent = `Share of the prediction each feature accounts for in the ${d.model} model.`;
      makeChart('importance', canvas, {
        type: 'bar',
        data: {
          labels: feats.map((f) => f.name),
          datasets: [{ data: feats.map((f) => +(f.importance * 100).toFixed(1)), backgroundColor: BLUE, borderRadius: 3 }],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.parsed.x}% of the prediction` } } },
          scales: {
            x: { beginAtZero: true, grid: { color: GRID }, title: { display: true, text: 'Percent of prediction' } },
            y: { grid: { display: false } },
          },
        },
      });
    } catch (e) {
      if (charts.importance) charts.importance.destroy();
      showError(box, e.message);
    }
  }

  function drawModelCharts(rows) {
    const names = rows.map((r) => r.model);
    makeChart('errors', $('errorChart'), {
      type: 'bar',
      data: {
        labels: names,
        datasets: [
          { label: 'MAE', data: rows.map((r) => +r.mae.toFixed(2)), backgroundColor: SKY, borderRadius: 3 },
          { label: 'RMSE', data: rows.map((r) => +r.rmse.toFixed(2)), backgroundColor: BLUE, borderRadius: 3 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12 } }, title: { display: true, text: 'Typical error in AQI points (lower is better)', color: INK, align: 'start' } },
        scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: GRID } } },
      },
    });
    makeChart('r2', $('r2Chart'), {
      type: 'bar',
      data: { labels: names, datasets: [{ data: rows.map((r) => +r.r2.toFixed(3)), backgroundColor: BLUE, borderRadius: 3 }] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, title: { display: true, text: 'R\u00b2, share of variation explained (higher is better)', color: INK, align: 'start' } },
        scales: { x: { grid: { display: false } }, y: { min: 0, max: 1, grid: { color: GRID } } },
      },
    });
  }

  async function drawModels() {
    const el = $('modelTable');
    try {
      const rows = await API.dashModels();
      const best = rows.reduce((a, b) => (b.rmse < a.rmse ? b : a));
      drawModelCharts(rows);
      el.innerHTML = `<table class="metric-table">
        <thead><tr><th>Model</th><th>MAE</th><th>MSE</th><th>RMSE</th><th>R²</th></tr></thead>
        <tbody>${rows.map((r) => `<tr${r === best ? ' class="is-best"' : ''}>
          <td>${AQI.esc(r.model)}${r === best ? '<span class="best-tag">Best</span>' : ''}</td>
          <td>${r.mae.toFixed(2)}</td><td>${r.mse.toFixed(1)}</td><td>${r.rmse.toFixed(2)}</td><td>${r.r2.toFixed(3)}</td>
        </tr>`).join('')}</tbody></table>`;
      $('modelNote').textContent = 'The best model is the one with the lowest RMSE.';
    } catch (e) {
      el.innerHTML = '<div class="state-msg" role="alert">The model results could not be loaded. Check that the API is running and try again.</div>';
    }
  }

  /* Filters */

  // Export links and the report card follow the current filters.
  function updateExports() {
    const f = { country: state.country, city: state.city, from: state.from, to: state.to };
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    $('openReport').href = 'report.html' + (qs ? '?' + qs : '');
    [['exportMonthly', 'monthly'], ['exportCities', 'cities']].forEach(([id, kind]) => {
      const a = $(id);
      a.href = API.exportUrl(f, kind);
      a.title = kind === 'monthly'
        ? 'One row per month: cities, daily readings, average and highest AQI, pollutant sub-indices, days in each category'
        : 'One row per city: months, daily readings, average and highest AQI, pollutant sub-indices, days in each category';
    });
  }

  function refreshFiltered() {
    updateExports();
    drawSummary();
    drawTrend();
    drawPollutants();
    drawCategories();
    drawCompare();
  }

  const ym = (m, y) => `${y}-${String(m).padStart(2, '0')}`;

  function fillMonthYear(first, last) {
    const [y0] = first.split('-').map(Number);
    const [y1] = last.split('-').map(Number);
    const years = [];
    for (let y = y0; y <= y1; y++) years.push(`<option value="${y}">${y}</option>`);
    const months = MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
    ['monthFrom', 'monthTo'].forEach((id) => { $(id).innerHTML = months; });
    ['yearFrom', 'yearTo'].forEach((id) => { $(id).innerHTML = years.join(''); });
    DEFAULTS.from = first;
    DEFAULTS.to = last;
    setRangeControls(first, last);
  }

  function setRangeControls(from, to) {
    state.from = from; state.to = to;
    const [fy, fm] = from.split('-');
    const [ty, tm] = to.split('-');
    $('yearFrom').value = fy; $('monthFrom').value = String(Number(fm));
    $('yearTo').value = ty; $('monthTo').value = String(Number(tm));
  }

  // Read the four selects. If "from" ends up after "to", the one just changed wins and the other follows.
  function onRangeChange(changed) {
    let from = ym($('monthFrom').value, $('yearFrom').value);
    let to = ym($('monthTo').value, $('yearTo').value);
    if (from > to) { if (changed === 'from') to = from; else from = to; }
    setRangeControls(from, to);
    refreshFiltered();
  }

  function fillCities(country) {
    const sel = $('citySelect');
    const list = country ? cityMap[country] || [] : [];
    sel.innerHTML = '<option value="">All cities</option>' + list.map((c) => `<option value="${AQI.esc(c)}">${AQI.esc(c)}</option>`).join('');
    sel.disabled = !country;
    sel.title = country ? '' : 'Choose a country first';
    state.city = '';
  }

  $('countrySelect').addEventListener('change', (e) => { state.country = e.target.value; fillCities(state.country); refreshFiltered(); });
  $('citySelect').addEventListener('change', (e) => { state.city = e.target.value; refreshFiltered(); });
  $('monthFrom').addEventListener('change', () => onRangeChange('from'));
  $('yearFrom').addEventListener('change', () => onRangeChange('from'));
  $('monthTo').addEventListener('change', () => onRangeChange('to'));
  $('yearTo').addEventListener('change', () => onRangeChange('to'));
  $('measureSelect').addEventListener('change', (e) => { state.measure = e.target.value; drawTrend(); });
  $('compareMeasure').addEventListener('change', (e) => { compare.measure = e.target.value; drawCompare(); });
  $('resetBtn').addEventListener('click', () => {
    state.country = ''; $('countrySelect').value = ''; fillCities('');
    setRangeControls(DEFAULTS.from, DEFAULTS.to);
    refreshFiltered();
  });

  (async function init() {
    let countries = [];
    try {
      const f = await API.dashFilters();
      countries = f.countries;
      cityMap = f.cities || {};
      $('countrySelect').insertAdjacentHTML(
        'beforeend',
        f.countries.map((c) => `<option value="${AQI.esc(c)}">${AQI.esc(c)}</option>`).join('')
      );
      fillMonthYear(f.months ? f.months[0] : `${f.years[0]}-01`, f.months ? f.months[1] : `${f.years[1]}-12`);
      const [m0, m1] = f.months || [`${f.years[0]}-01`, `${f.years[1]}-12`];
      const toName = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
      $('dataSource').textContent =
        `Air quality data: WAQI's daily city data, ${AQI.fmtInt(f.countries.length)} countries, ${toName(m0)} to ` +
        `${f.last_day ? AQI.fmtDate(f.last_day) : toName(m1)}` +
        (f.missing_months && f.missing_months.length ? ' (WAQI published only January to early July for 2015–2018, so those later months are gaps)' : '') +
        '. Source: World Air Quality Index project (aqicn.org) and the originating agencies; not fully verified. ' +
        'The model sections at the bottom use the Kaggle dataset the prediction models were trained on.';
    } catch (e) {
      fillMonthYear('2015-01', '2026-11'); // the WAQI history's range, so the page still works if filters fail
    }
    buildCompare(countries);
    refreshFiltered();
    drawNormalised();
    drawHeatmap();
    drawWeather();
    drawImportance();
    drawModels();
  })();
})();
