/*
 * Printable report card for a dashboard selection (report.html?country=&city=&from=&to=).
 * When printing, the charts are redrawn in print colours and restored afterwards.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const p = new URLSearchParams(location.search);
  const filters = { country: p.get('country') || '', city: p.get('city') || '', from: p.get('from') || '', to: p.get('to') || '' };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const THEMES = {
    screen: { text: '#b0b0b0', grid: 'rgba(255,255,255,0.08)', line: '#00a8ff', ref: '#ff9f43' },
    print: { text: '#333333', grid: '#dddddd', line: '#1d5c78', ref: '#c0592b' },
  };
  const charts = [];
  let data = null;

  const monthName = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  };
  const fmtInt = (n) => Number(n).toLocaleString('en-US');

  function figure(label, value, sub, color) {
    return `<div class="rp-figure"${color ? ` style="--fig:${color}"` : ''}>
      <span class="rp-fig-label">${label}</span>
      <span class="rp-fig-value">${value}</span>
      <span class="rp-fig-sub">${sub}</span>
    </div>`;
  }

  function renderText(d) {
    const band = AQI.bandFor(d.mean_aqi);
    $('rpPlace').textContent = d.place;
    $('rpPeriod').textContent = `${monthName(d.period[0])} to ${monthName(d.period[1])} · ${fmtInt(d.records)} daily readings` +
      (d.level === 'city' ? '' : ` from ${fmtInt(d.cities)} cities`) + ` · Generated ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    document.title = `${d.place} report card | AeroCast`;

    const vs = d.vs_global_pct;
    const vsText = vs == null || d.level === 'global' ? 'Global average'
      : Math.abs(vs) < 1 ? 'About the same' : `${Math.abs(vs).toFixed(0)}% ${vs > 0 ? 'higher' : 'lower'}`;
    const t = d.trend || {};
    const trendIcon = { improving: '↘', worsening: '↗', stable: '→' }[t.direction] || '–';
    const trendColor = { improving: '#22c55e', worsening: '#ef4444', stable: '#facc15' }[t.direction];
    const direction = t.direction ? t.direction.split(' (')[0] : '–';
    const slope = t.slope_per_year != null ? `${t.slope_per_year > 0 ? '+' : ''}${AQI.minus(t.slope_per_year)}` : null;
    $('rpFigures').innerHTML = [
      figure('Average AQI', Math.round(d.mean_aqi), band.name, band.color),
      figure('Compared with all countries', vsText, `All-country average ${d.global_mean_aqi}`, vs > 1 ? '#ef4444' : vs < -1 ? '#22c55e' : null),
      figure('Long-term trend', `${trendIcon} ${direction.charAt(0).toUpperCase()}${direction.slice(1)}`,
        slope != null ? `${slope} AQI points per year` : 'Select 2 years or more', trendColor),
      figure('Rank (1 = cleanest)', d.rank ? `#${d.rank.position} of ${d.rank.of}` : '–', d.rank ? `among ${AQI.esc(d.rank.among)}` : 'Choose a country or city'),
    ].join('');

    // A few plain-language sentences, built only from the numbers above.
    const seasonal = d.seasonal.map((v, i) => ({ v, i })).filter((x) => x.v != null);
    const worstM = seasonal.reduce((a, b) => (b.v > a.v ? b : a));
    const bestM = seasonal.reduce((a, b) => (b.v < a.v ? b : a));
    const sentences = [
      `Between ${monthName(d.period[0])} and ${monthName(d.period[1])}, the average AQI ${d.level === 'global' ? 'across all countries' : `in ${d.place}`} was ${d.mean_aqi} (${band.name.toLowerCase()})` +
        (d.level !== 'global' && vs != null && Math.abs(vs) >= 1 ? `, ${Math.abs(vs).toFixed(0)}% ${vs > 0 ? 'higher' : 'lower'} than the average across all countries in the same months.` : '.'),
      `Air is usually worst in ${MONTHS[worstM.i]} (average ${worstM.v}) and cleanest in ${MONTHS[bestM.i]} (average ${bestM.v}).`,
      d.worst_months.length ? `The single worst month was ${monthName(d.worst_months[0].month)}, with an average AQI of ${d.worst_months[0].aqi}.` : '',
      t.first_year && t.last_year && t.slope_per_year != null
        // Years are compared only when they have at least ten months of data, so 2015-2018 (January to
        // early July only) are skipped and the comparison can start later than the period.
        ? `Over the period the trend is ${t.direction} (${slope} points a year): ${t.first_year.aqi} in ${t.first_year.year}` +
          (t.first_year.year > Number(d.period[0].slice(0, 4)) ? ' (the first year with at least ten months of data)' : '') +
          ` against ${t.last_year.aqi} in ${t.last_year.year}.`
        : '',
    ];
    $('rpSummary').textContent = sentences.filter(Boolean).join(' ');

    const row = (m) => `<li><span>${monthName(m.month)}</span><b style="color:${AQI.bandFor(m.aqi).color}">${m.aqi}</b></li>`;
    $('rpMonths').innerHTML = `<div><h3>Worst</h3><ol>${d.worst_months.map(row).join('')}</ol></div>
      <div><h3>Best</h3><ol>${d.best_months.map(row).join('')}</ol></div>`;

    // Pollutant levels are AQI sub-indices (US EPA scale), so they can be compared with each other.
    const unit = d.unit || 'AQI sub-index';
    const order = ['PM2.5', 'PM10', 'NO2', 'SO2', 'O3', 'CO'];   // fixed order: JSON keys arrive sorted alphabetically
    const keys = order.filter((k) => k in d.pollutant_means).concat(Object.keys(d.pollutant_means).filter((k) => !order.includes(k)));
    $('rpPollutants').innerHTML = '<tbody>' + keys
      .map((k) => { const v = d.pollutant_means[k]; return `<tr><th scope="row">${k}</th><td>${v == null ? '–' : v}</td><td>${AQI.esc(unit)}</td></tr>`; }).join('') + '</tbody>';

    $('rpFooter').innerHTML = `<p><strong>Source:</strong> ${AQI.esc(d.source || 'World Air Quality Index project (aqicn.org): daily city data summarised by month by AeroCast.')} ${AQI.esc(d.note || '')}</p>
      <p>AQI categories follow the US EPA scale. Rank 1 is the lowest average AQI. A Final Year Project, Asia Pacific University; not an official air quality record.</p>`;
  }

  function drawCharts(themeName) {
    const th = THEMES[themeName];
    charts.splice(0).forEach((c) => c.destroy());
    Chart.defaults.font.family = '"Rajdhani","Segoe UI",system-ui,sans-serif';
    Chart.defaults.font.size = 13;
    Chart.defaults.color = th.text;
    const animation = themeName === 'print' ? false : undefined;
    const base = { responsive: true, maintainAspectRatio: false, animation };

    charts.push(new Chart($('rpTrend'), {
      type: 'line',
      data: {
        labels: data.monthly.map((m) => m.month),
        datasets: [
          { label: data.place, data: data.monthly.map((m) => m.aqi), borderColor: th.line, backgroundColor: th.line, borderWidth: 2, pointRadius: 0, tension: 0.25 },
          { label: 'All-country average', data: data.monthly.map(() => data.global_mean_aqi), borderColor: th.ref, borderDash: [6, 5], borderWidth: 1.5, pointRadius: 0 },
        ],
      },
      options: {
        ...base,
        plugins: { legend: { position: 'top', align: 'start', labels: { boxWidth: 14, boxHeight: 2 } } },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 12, callback(v) { const l = this.getLabelForValue(v); return data.monthly.length > 36 ? l.slice(0, 4) : monthName(l); } } },
          y: { beginAtZero: true, grid: { color: th.grid }, title: { display: true, text: 'AQI' } },
        },
      },
    }));

    charts.push(new Chart($('rpSeason'), {
      type: 'bar',
      data: { labels: MONTHS, datasets: [{ data: data.seasonal, backgroundColor: data.seasonal.map((v) => AQI.bandFor(v || 0).color), borderRadius: 3 }] },
      options: { ...base, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: th.grid } } } },
    }));

    charts.push(new Chart($('rpCats'), {
      type: 'bar',
      data: { labels: data.categories.labels.map((l) => l.replace(/^Unhealthy for sensitive groups$/i, 'Sensitive groups')), datasets: [{ data: data.categories.percents, backgroundColor: AQI.BANDS.map((b) => b.color), borderRadius: 3 }] },
      options: {
        ...base,
        indexAxis: 'y',
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.parsed.x}% (${fmtInt(data.categories.counts[c.dataIndex])} days)` } } },
        scales: { x: { beginAtZero: true, grid: { color: th.grid }, ticks: { callback: (v) => v + '%' } }, y: { grid: { display: false } } },
      },
    }));
  }

  // Redraw the charts in print colours for printing / PDF, then back.
  window.addEventListener('beforeprint', () => { if (data) drawCharts('print'); });
  window.addEventListener('afterprint', () => { if (data) drawCharts('screen'); });
  $('printBtn').addEventListener('click', () => window.print());

  (async function load() {
    try {
      data = await API.dashReport(filters);
      renderText(data);
      drawCharts('screen');
      $('report').setAttribute('aria-busy', 'false');
      $('printBtn').disabled = false;
    } catch (e) {
      $('report').hidden = true;
      $('reportError').hidden = false;
      $('reportError').textContent = e.message || 'The report could not be created. Check that the API is running.';
    }
  })();
})();
