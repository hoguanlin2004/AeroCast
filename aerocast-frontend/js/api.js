/*
 * One API object used by every page. Endpoints and payloads are documented in README.md.
 */
window.API = (function () {
  const cfg = window.APP_CONFIG;

  const query = (obj) =>
    new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== '' && v != null)).toString();

  async function http(path, options) {
    let res;
    try {
      res = await fetch(cfg.API_BASE + path, options);
    } catch (e) {
      throw new Error('Could not reach the server. Check that the API is running and try again.');
    }
    if (!res.ok) {
      let message = `The server returned an error (${res.status}).`;
      try { message = (await res.json()).error || message; } catch (e) { /* not JSON */ }
      throw new Error(message);
    }
    return res.json();
  }

  // from and to are months like "2020-06"; the server also accepts a bare year.
  const range = (f) => ({ country: f.country, city: f.city, from: f.from, to: f.to });

  const post = (body) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  return {
    live: (p) => http('/api/live?' + query(p)),
    forecast: (p) => http('/api/forecast?' + query(p)),
    map: (p) => http('/api/map?' + query(p)),
    predict: (body) => http('/api/predict', post(body)),
    dashFilters: () => http('/api/dashboard/filters'),
    dashSummary: (f) => http('/api/dashboard/summary?' + query(range(f))),
    dashTrend: (f) => http('/api/dashboard/trend?' + query({ ...range(f), measure: f.measure })),
    dashPollutants: (f) => http('/api/dashboard/pollutants?' + query(range(f))),
    dashCategories: (f) => http('/api/dashboard/categories?' + query(range(f))),
    dashNormalised: () => http('/api/dashboard/normalised'),   // the models' training data, not filtered
    dashCompare: (f) => http('/api/dashboard/compare?' + query({ from: f.from, to: f.to, measure: f.measure, countries: f.countries.join(',') })),
    dashCorrelation: () => http('/api/dashboard/correlation'),
    dashReport: (f) => http('/api/dashboard/report?' + query(range(f))),
    // A plain URL (not a fetch): the browser downloads the CSV itself.
    exportUrl: (f, kind) => cfg.API_BASE + '/api/dashboard/export?' + query({ ...range(f), kind }),
    dashWeather: () => http('/api/dashboard/weather'),
    dashImportance: () => http('/api/dashboard/importance'),
    dashModels: () => http('/api/dashboard/models'),
    pulseTimelapse: () => http('/api/pulse/timelapse'),
    pulseLive: () => http('/api/pulse/live'),
    forecastReliability: () => http('/api/forecast/reliability'),
    policyCities: () => http('/api/policy/cities'),
    policyEvaluate: (p) => http('/api/policy/evaluate?' + query(p)),
    leagueSeasons: () => http('/api/league/seasons'),
    leagueTable: (p) => http('/api/league/table?' + query(p)),
    leagueToday: () => http('/api/league/today'),
    chat: (message, context, history) => http('/api/chat', post({ message, context, history })),
    contact: (body) => http('/api/contact', post(body)),
  };
})();
