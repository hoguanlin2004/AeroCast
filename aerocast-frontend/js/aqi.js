/*
 * Shared AQI helpers: categories, the scale ribbon, guidance text and formatting.
 * Breakpoints follow the US EPA scale (0-50, 51-100, 101-150, 151-200, 201-300, 301-500).
 */
window.AQI = (function () {
  const BANDS = [
    {
      key: 'good', name: 'Good', short: 'Good', lo: 0, hi: 50,
      color: '#22c55e', tint: 'rgba(34, 197, 94, 0.18)',
      outdoor: 'Air quality is satisfactory. Outdoor activity is fine for everyone.',
      sensitive: 'No special precautions needed.',
      indoors: 'A good time to open windows and air out your home.',
    },
    {
      key: 'moderate', name: 'Moderate', short: 'Moderate', lo: 50, hi: 100,
      color: '#facc15', tint: 'rgba(250, 204, 21, 0.16)',
      outdoor: 'Acceptable for most people. Normal outdoor activity is fine.',
      sensitive: 'If you are unusually sensitive to air pollution, take it easier during long or hard outdoor exertion.',
      indoors: 'Ventilating is fine. Check again if readings rise.',
    },
    {
      key: 'sensitive', name: 'Unhealthy for sensitive groups', short: 'Sensitive', lo: 100, hi: 150,
      color: '#fb923c', tint: 'rgba(251, 146, 60, 0.18)',
      outdoor: 'Most people can carry on, but cut back on long or intense exertion outdoors.',
      sensitive: 'Children, older adults, and people with heart or lung conditions should reduce prolonged or heavy outdoor exertion.',
      indoors: 'Keep windows closed if you live near a busy road.',
    },
    {
      key: 'unhealthy', name: 'Unhealthy', short: 'Unhealthy', lo: 150, hi: 200,
      color: '#ef4444', tint: 'rgba(239, 68, 68, 0.18)',
      outdoor: 'Everyone may start to notice effects. Shorten outdoor exercise and take more breaks.',
      sensitive: 'Sensitive groups should avoid prolonged outdoor exertion and stay indoors where possible.',
      indoors: 'Keep windows closed and use an air purifier if you have one.',
    },
    {
      key: 'very', name: 'Very unhealthy', short: 'Very unhealthy', lo: 200, hi: 300,
      color: '#b15ae0', tint: 'rgba(177, 90, 224, 0.2)',
      outdoor: 'Avoid long or intense outdoor activity. Move exercise indoors.',
      sensitive: 'Sensitive groups should stay indoors and keep activity light.',
      indoors: 'Keep windows closed. Use a purifier or filtered ventilation if available.',
    },
    {
      key: 'hazardous', name: 'Hazardous', short: 'Hazardous', lo: 300, hi: 500,
      color: '#d6336c', tint: 'rgba(214, 51, 108, 0.22)',
      outdoor: 'Avoid all outdoor exertion and stay indoors as much as you can.',
      sensitive: 'Sensitive groups should stay indoors and avoid any exertion.',
      indoors: 'Keep windows closed and follow advice from local authorities.',
    },
  ];

  // Uses the whole number the page shows, so 200.3 (shown as 200) is Unhealthy, not Very unhealthy.
  function bandFor(aqi) {
    const v = Math.max(0, Math.round(Number(aqi) || 0));
    for (const b of BANDS) if (v <= b.hi) return b;
    return BANDS[BANDS.length - 1];
  }

  /* Each category gets an equal share of the ribbon so Good and Moderate stay readable. */
  function ribbonPercent(aqi) {
    const v = Math.max(0, Math.min(500, Math.round(Number(aqi) || 0)));
    const b = bandFor(v);
    const i = BANDS.indexOf(b);
    return ((i + (v - b.lo) / (b.hi - b.lo)) / BANDS.length) * 100;
  }

  function ribbonHTML() {
    const segs = BANDS.map((b) => `<span class="ribbon-seg" style="background:${b.color}"></span>`).join('');
    const ticks = [0, 50, 100, 150, 200, 300, 500]
      .map((t, i, arr) => {
        const cls = i === 0 ? 'is-first' : i === arr.length - 1 ? 'is-last' : '';
        return `<span class="${cls}" style="left:${(i / 6) * 100}%">${t}</span>`;
      })
      .join('');
    const names = BANDS.map((b) => `<span>${b.short}</span>`).join('');
    return `<div class="ribbon" role="img">
      <div class="ribbon-track">${segs}</div>
      <div class="ribbon-marker"></div>
      <div class="ribbon-ticks">${ticks}</div>
      <div class="ribbon-names">${names}</div>
    </div>`;
  }

  /* Build the ribbon once, then slide the marker on every update. */
  function setRibbon(el, aqi) {
    let marker = el.querySelector('.ribbon-marker');
    if (!marker) {
      el.innerHTML = ribbonHTML();
      marker = el.querySelector('.ribbon-marker');
      marker.style.left = '0%';
      void marker.offsetWidth; // let the browser paint the start position
    }
    const b = bandFor(aqi);
    el.querySelector('.ribbon').setAttribute(
      'aria-label',
      `AQI ${Math.round(aqi)}, ${b.name}, on a scale from Good to Hazardous`
    );
    marker.style.left = ribbonPercent(aqi) + '%';
  }

  function guidanceHTML(band) {
    return `<dt>Outdoors</dt><dd>${band.outdoor}</dd>
            <dt>Sensitive groups</dt><dd>${band.sensitive}</dd>
            <dt>At home</dt><dd>${band.indoors}</dd>`;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function fmtInt(n) {
    return Number(n).toLocaleString('en-US');
  }

  function fmtDate(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function fmtTime(iso) {
    const d = new Date(iso);
    return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /* Chance (0..1) that the AQI ends up above `limit`, from a forecast day's predictive quantiles.
     Returns null when the forecast has no quantiles. */
  function chanceAbove(quantiles, limit) {
    if (!Array.isArray(quantiles) || quantiles.length < 2) return null;
    const n = quantiles.length;
    const level = (i) => (i + 1) / (n + 1);
    if (limit < quantiles[0]) return 1 - level(0) / 2;
    for (let i = 0; i < n - 1; i++) {
      const a = quantiles[i];
      const b = quantiles[i + 1];
      if (limit < b) {
        const f = b > a ? (limit - a) / (b - a) : 1;
        return 1 - (level(i) + f * (level(i + 1) - level(i)));
      }
    }
    return (1 - level(n - 1)) / 2;
  }

  function fmtChance(p) {
    if (p == null) return '';
    if (p < 0.01) return 'under 1%';
    if (p > 0.99) return 'over 99%';
    return `${Math.round(p * 100)}%`;
  }

  /* Forecast dates are in the station's time zone, so "Tomorrow" is only shown when the day really
     is the reader's tomorrow; otherwise the weekday is named. */
  function isTomorrow(isoDate) {
    const t = new Date();
    t.setDate(t.getDate() + 1);
    const pad = (n) => String(n).padStart(2, '0');
    return isoDate === `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  }
  function dayLabel(isoDate, weekday = 'short') {
    return isTomorrow(isoDate) ? 'Tomorrow' : new Date(isoDate + 'T12:00:00').toLocaleDateString('en-GB', { weekday });
  }

  /* Country names, as on the Dashboard (waqi_history.py); others use the browser's own names. */
  const COUNTRIES = {
    AE: 'United Arab Emirates', AF: 'Afghanistan', AR: 'Argentina', AT: 'Austria', AU: 'Australia',
    BA: 'Bosnia and Herzegovina', BD: 'Bangladesh', BE: 'Belgium', BG: 'Bulgaria', BH: 'Bahrain',
    BO: 'Bolivia', BR: 'Brazil', CA: 'Canada', CH: 'Switzerland', CI: "Côte d'Ivoire", CL: 'Chile',
    CN: 'China', CO: 'Colombia', CR: 'Costa Rica', CW: 'Curaçao', CY: 'Cyprus', CZ: 'Czechia',
    DE: 'Germany', DK: 'Denmark', DZ: 'Algeria', EC: 'Ecuador', EE: 'Estonia', ES: 'Spain',
    ET: 'Ethiopia', FI: 'Finland', FR: 'France', GB: 'United Kingdom', GE: 'Georgia', GH: 'Ghana',
    GN: 'Guinea', GR: 'Greece', GT: 'Guatemala', HK: 'Hong Kong', HR: 'Croatia', HU: 'Hungary',
    ID: 'Indonesia', IE: 'Ireland', IL: 'Israel', IN: 'India', IQ: 'Iraq', IR: 'Iran',
    IS: 'Iceland', IT: 'Italy', JO: 'Jordan', JP: 'Japan', KG: 'Kyrgyzstan', KR: 'South Korea',
    KW: 'Kuwait', KZ: 'Kazakhstan', LA: 'Laos', LK: 'Sri Lanka', LT: 'Lithuania',
    MK: 'North Macedonia', ML: 'Mali', MM: 'Myanmar', MN: 'Mongolia', MO: 'Macao', MX: 'Mexico',
    MY: 'Malaysia', NL: 'Netherlands', NO: 'Norway', NP: 'Nepal', NZ: 'New Zealand', PE: 'Peru',
    PH: 'Philippines', PK: 'Pakistan', PL: 'Poland', PR: 'Puerto Rico', PT: 'Portugal',
    RE: 'Réunion', RO: 'Romania', RS: 'Serbia', RU: 'Russia', SA: 'Saudi Arabia', SE: 'Sweden',
    SG: 'Singapore', SK: 'Slovakia', SV: 'El Salvador', TH: 'Thailand', TJ: 'Tajikistan',
    TM: 'Turkmenistan', TR: 'Turkey', TW: 'Taiwan', UA: 'Ukraine', UG: 'Uganda',
    US: 'United States', UZ: 'Uzbekistan', VN: 'Vietnam', XK: 'Kosovo', ZA: 'South Africa',
  };
  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { /* older browser */ }
  function countryName(code) {
    if (COUNTRIES[code]) return COUNTRIES[code];
    try { return (regionNames && regionNames.of(code)) || code; } catch (e) { return code; }
  }

  /* A true minus sign (−) for negative numbers, to match the charts' axes. */
  function minus(value) {
    return String(value).replace(/^-/, '−');
  }

  function store(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ }
  }
  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }

  return { BANDS, bandFor, ribbonPercent, setRibbon, guidanceHTML, esc, fmtInt, fmtDate, fmtTime, store, load, chanceAbove, fmtChance,
    isTomorrow, dayLabel, countryName, minus };
})();
