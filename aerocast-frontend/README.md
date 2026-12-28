# AeroCast: front end

Static front end for the FYP air quality system (HTML, CSS, JavaScript, Bootstrap 5, Plotly, Chart.js,
Leaflet, globe.gl). It calls the Flask backend in the sibling `aerocast-backend/` folder, which serves
the trained models, the historical datasets and WAQI's live data; see its README for setup, and
"Connecting the Flask backend" below for the endpoint contract. The backend must be running for the
pages to show data.

## Run it

```bash
cd aerocast-frontend
python -m http.server 5500
# open http://localhost:5500
```

Open it through a local server rather than by double-clicking the files (geolocation and some
browsers' storage rules need `http://`). Bootstrap, Plotly, Chart.js, Leaflet, globe.gl and the fonts load from CDNs, so you need internet.

**One-click start on Windows:** double-click `start-aerocast.bat` in the project folder (or run
`.\start-aerocast.bat` in a terminal). The first time, it offers to set up the backend's Python
environment. It starts the backend and this website server, each in its own window, and opens the
site at `http://127.0.0.1:5500/` once the backend is ready. A part that is already running, such as VS Code's Live Server, is reused. Close the windows to
stop AeroCast.

## Design

The visual design is adapted from the **TemplateMo 600 Prism Flux** template
(https://templatemo.com/tm-600-prism-flux): dark
carbon background with a moving grid, neon prism accents, Orbitron headings with Rajdhani body text,
glowing metal-edged cards, and a fixed blurred header with a mobile menu. Its 3D carousel, stat
counters, pillar cards and hexagon grid are used on the About page with AeroCast's own content.
All styling lives in `css/app.css`; the header and footer markup is in `js/layout.js`. The six AQI
category colours keep their US EPA meaning, brightened in `js/aqi.js` for the dark background.
The site itself does not show a template credit. Animations are switched off for visitors whose
system asks for reduced motion.

## AQI alerts

`js/alerts.js` runs on every page. Rules (set on My places, or "🔔 Alert me" on the Live page) are
stored in `localStorage`: "live AQI goes above N" or "forecast gives a 30%+ chance of going above N"
for a saved place. The chance comes from the forecast's calibrated quantiles (see the Live page
below); on 2026 test data the 30% trigger warned of 80% of the days that went above 100, against 69%
when only the forecast number was compared, at the cost of more false alarms (33% of warnings
against 23%). While any AeroCast page is open, rules are checked every 10 minutes (one tab per
round, coordinated through a timestamp in `localStorage`); a rule fires once when the level crosses
the threshold, and a forecast rule once per predicted day. Alerts appear as an on-page pop-up and, if the visitor
allowed it, a browser notification. Limitation: with no push server or email service, nothing is
checked while AeroCast is closed.

## Floating chat widget

Every page except the full Assistant page shows a small robot button in the bottom-right corner
(`js/chat-widget.js`, styles at the end of `css/app.css`). Clicking it opens a compact chat window
that talks to the same `/api/chat` endpoint as the Assistant page, with suggestion chips, a "new chat"
button, and a button to open the full page. The button can be dragged anywhere on screen with a mouse or a
finger (a short tap still opens the chat); where it is left is remembered in `localStorage`
(`aerocast.chat.pos`) on every page, and the chat window opens on whichever side of it has room. The conversation is kept in `sessionStorage`
(`aerocast.chat.v1`), so it survives moving between pages and continues on the full Assistant page;
it disappears when the tab is closed. A one-time greeting bubble appears a few seconds after the
first page load of a visit and hides itself after about 12 seconds (the red badge stays on that page as
a reminder). Replies are inserted as plain text, so model output can't inject HTML.
The Assistant page is therefore linked from the footer rather than the top navigation.

## Pages

| Page | File | Features |
|---|---|---|
| Home | `index.html` | Animated landing page: live AQI widget for the station nearest the visitor, with 3-day mini forecast (the browser asks for location once, then it is read on every visit; the position is rounded to about 1 km, used only to find the nearest station and never stored; if location is blocked or unavailable, the widget shows the last city searched on the Live page, or Kuala Lumpur, and says why), then the **Air League** (`js/league.js`: every city plays its own expected AQI each day; live "today's matchday" with biggest wins and defeats, season and region tables with form guides, awards, and a followed "your team" kept in localStorage), counters, feature cards, how-it-works pipeline, interactive AQI guide, model R² bars, SDG 11, assistant shortcuts (`js/home.js`) |
| Live air quality | `live.html` | Real-time WAQI display, category, health guidance, "Save place", "Alert me", and the 3-day AQI forecast as a **Threshold Risk Forecast**: each day shows an "80% likely" range and the chance of going above *your* limit (AQI 50/100/150/200, or automatic: 100 for sensitive groups or activities, otherwise 150), from the forecast's calibrated error distribution; under it, a **trust badge** says how good the forecast has been in this city (Reliable here / Mixed record here / Weak here / No local record, from 2026 test days and the live record). Then the **activity planner** (`js/planner.js`: activity + an optional sensitive group (one at a time, or "None of these") → Today/Tomorrow/Day 3 verdicts from the US EPA activity guidance, each forecast day with its chance of crossing the limit; the EPA advice is the same for every sensitive group, so the verdicts name the chosen group and, on days above AQI 100, its own published tip is shown under the days (US EPA Air Quality Guide for Particle Pollution, 2023, and AirNow); profile and limit stored only in the browser and never sent to the server or AeroBot); `live.html?city=@<uid>` opens a specific station |
| Report card | `report.html` | Printable report for the Dashboard's selection (`?country=&city=&from=&to=`), from WAQI's daily city data: key figures, plain-language summary, trend/seasonal/category charts, best/worst months, pollutant levels (AQI sub-indices); print or save as PDF on a white page (`js/report.js`) |
| Map | `map.html` | Leaflet map (OpenStreetMap tiles, darkened with a CSS filter; no API key) of every station in view, colour-coded by AQI and grouped into average-AQI bubbles when zoomed out (Leaflet.markercluster); click for reading, pollutants, 3-day forecast, save, ask AeroBot; city search and "locate me"; `map.html?lat=&lng=&uid=` deep link (`js/map.js`) |
| My places | `places.html` | Saved places (localStorage, `js/places.js`) side by side: live AQI, 3-day forecast, cleanest vs most polluted, sorting, reordering, auto-refresh every 10 minutes (`js/places-page.js`); the homepage shows up to 4 of them |
| Predict AQI | `predict.html` | Prediction form, category, guidance, all four models side by side |
| Dashboard | `dashboard.html` | Three tabs (`js/dash-tabs.js`; arrow keys move between them; `#pulse`, `#policy` or `#data` in the address opens one, and a section's id inside a tab, such as `#weatherSection`, opens that tab and scrolls to it). **Planet Pulse** (`js/pulse.js`, globe.gl): a 3D globe of ~600 cities with Live, Time-lapse (weekly, 2015-2026, play/scrub, event bookmarks), Tomorrow (forecast with its 80% range) and **Accuracy** views; Accuracy is the Reliability Map: column height = how often tomorrow's forecast was in the right health category on 2026 test days, colour = better / about the same / weaker than "tomorrow = today"; top/bottom city lists and a city card with its weekly history since 2015. **Policy Lab** (`js/policy.js`): pick a country, then one of its cities (only cities with at least a year of readings; a country with none, such as Malaysia today, leaves the City list empty and says why), a pollutant and the dates of a measure (or a worked example, the 2020 lockdowns); the backend works out what the air would have been without it from the weather, and shows a verdict, the difference with its 95% interval, a weekly actual-vs-expected chart and the measure against 20 placebo periods. **Data & models**: from WAQI's daily city data (95 countries, Jan 2015 to Nov 2026) with country, city and month-range filters: trend (gaps where WAQI has no data), compare up to five countries, health-category days, pollutant levels, weather and air quality, a monthly or per-city CSV export and the report card; then, under "Model data", the Kaggle training data and models: CO vs PM10 on one scale, correlation heatmap, feature importance, model metrics table and charts. Each tab loads its data when first opened, and leaving Planet Pulse pauses its time-lapse |
| Assistant | `assistant.html` | Educational chatbot (non-diagnostic) |
| About | `about.html` | What AeroCast is and the gap it fills (forecasts that show their uncertainty and record), a 3D carousel of the features (standout ones first), SDG 11 alignment, the data in numbers (WAQI daily data and the Kaggle training data), CRISP-DM methodology, the tools it is built with, project details (`js/about.js` holds the carousel and tool lists) |
| Data sources | `sources.html` | What each dataset powers (WAQI live readings, WAQI daily city history, the Kaggle training data), the faulty-sensor rules, AQI thresholds, map and globe credits, AeroBot's AI provider, and what the site keeps about visitors |
| Not found | `404.html` | Static error page, same header/footer/styling as the rest of the site |

## Structure

```
aerocast-frontend/
  index.html (home)  live.html  map.html  places.html  predict.html  dashboard.html  report.html
  assistant.html  contact.html  about.html  sources.html  404.html
  assets/icon.svg      the AeroCast mark, used as favicon and header logo
  css/app.css          design tokens and all styling
  js/config.js         API_BASE  <- the only file you edit to go live
  js/aqi.js            AQI categories, ribbon scale, guidance text (single source of truth)
  js/api.js            one function per backend endpoint
  js/layout.js         shared header and footer, and the nav link list
  js/home.js  live.js  map.js  places-page.js  predict.js  dashboard.js  report.js
     assistant.js  contact.js  about.js  sources.js          one per page
  js/places.js         saved places (localStorage), shared by several pages
  js/chat-widget.js    the floating AeroBot chat (every page except the Assistant page)
  js/pulse.js          the Dashboard's Planet Pulse globe (loads globe.gl from jsDelivr)
  js/policy.js         the Dashboard's Policy Lab tab
  js/dash-tabs.js      the Dashboard's tabs
  js/planner.js        the Live page's activity planner and your AQI limit
  js/alerts.js         AQI alerts (every page)
  js/league.js         the Home page's Air League
```

`about.html` and `sources.html` are static content: besides the shared scripts every page loads
(`config.js`, `aqi.js`, `api.js`, `layout.js` for the header and footer, `chat-widget.js` and
`alerts.js`), they only add a tiny script that smooth-scrolls the "jump to section" chips.
`404.html` is the same, minus even the jump-to chips.

## Connecting the Flask backend

1. `API_BASE` in `js/config.js` matches the backend's default (`http://127.0.0.1:5000`), so nothing
   needs changing for local development.
2. Start the backend (see `aerocast-backend/README.md`). CORS is already handled there.
3. The endpoints below are what the front end calls, and the backend implements every one of them.
   Its README has notes on the data (the Kaggle data covers 24 countries, and the correlation
   figures differ slightly from the IR's).

| Method and path | Query or body | Response |
|---|---|---|
| GET `/api/live` | `city=` or `lat=&lng=` | `{ city, aqi, dominant, time, iaqi: { pm25, pm10, o3, no2, so2, co, t, h, w } }` (wraps WAQI's response; `time` is ISO 8601; `w` is m/s); 404 with a readable message when the station has no current reading |
| GET `/api/map` | `bounds=south,west,north,east` | `{ stations: [{ uid, lat, lng, aqi, name, time }], count }` |
| GET `/api/forecast` | `city=` or `lat=&lng=` | `{ city, matched_city, based_on: { aqi, time }, days: [{ date, days_ahead, aqi, category, typical_error, range80: [low, high], quantiles: [99 values, 1%..99%] }], model, ignored: [faulty readings left out], reliability: { city, overall, period, live, live_overall }, range_coverage: [per day ahead], note }` (3 days; `AQI.chanceAbove(quantiles, limit)` turns the quantiles into a chance) |
| GET `/api/forecast/reliability` | | `{ method, period, overall: { horizons: { 1: { mae, persistence_mae, category_acc } ... }, grades }, cities: { key: { n, mae, pmae, skill, cat, bias, grade } }, live }` (`mae`, `skill`, `cat` have one value per day ahead; `grade` is `better`, `similar`, `worse` or `few`) |
| GET `/api/policy/cities` | | `{ available, first_day, last_day, pollutants: { id: label }, cities: [{ k, n, c, pollutants: { id: [from, to] } }], short_history: [{ c, cities, days }], min_days, examples: [{ label, city, pollutant, start, end }], validation }` (`cities` lists only cities with at least `min_days` of a pollutant; `short_history` lists countries where no city has that yet, with the most days any of them has) |
| GET `/api/policy/evaluate` | `city, pollutant, start, end` (end optional) | `{ city, pollutant, period: { start, end, days_with_data }, actual_mean, expected_mean, effect: { abs, pct, ci_abs, ci_pct }, placebo: { n, pct, range_pct, p_value }, verdict: { code, label }, fit: { r2, holdout_r2, mae, train_days, train_from, train_to, weather }, chart: [{ week, actual, expected }] }`; 422 with a readable message when it can't be answered |
| POST `/api/predict` | `{ pm25, pm10, no, no2, nox, nh3, co, so2, o3, wind_speed, humidity, model }` where `model` is `best`, `gb`, `rf`, `dt` or `lr` (`best` = Gradient Boosting, the lowest-RMSE model) | `{ selected: { model, aqi }, all: [{ model, key, aqi }, ...] }` |
| GET `/api/dashboard/filters` | | `{ countries: [...95 names], cities: { country: [...] }, years: [2015, 2026], months: ["2015-01", "2026-11"], last_day, missing_months, source }` (WAQI daily history, like the rows below up to `compare`) |
| GET `/api/dashboard/summary` | `country, city, from, to` (`from`/`to` are months like `2020-06`, or a year) | `{ records, countries, cities, start, end, unit }` (`records` = daily city readings) |
| GET `/api/dashboard/trend` | `country, city, from, to, measure` | `{ measure, unit, dates: ["2015-01-01", ...], values: [... or null] }` (monthly averages of every daily reading; null for months with no data; `unit` is `""` for AQI and `"sub-index"` for a pollutant) |
| GET `/api/dashboard/pollutants` | `country, city, from, to` | `{ groups: [...], series: { "PM2.5": [...], PM10, NO2, SO2, O3, CO }, unit: "AQI sub-index", top }` (with no country: the 15 countries with the highest average AQI, `top: { shown, of }`; with a country, `[country, "All countries"]`; with a city, `[city, country, "All countries"]`) |
| GET `/api/dashboard/categories` | `country, city, from, to` | `{ labels: [...6 categories], counts, percents, total, unlabelled: 0, unit: "days" }` (days in each US EPA band) |
| GET `/api/dashboard/normalised` | | `{ dates, series: { PM10: [0..1], CO: [0..1] }, ranges: { PM10: { min, max, unit }, CO: {...} }, source }` (the Kaggle training data, whole dataset; no filters) |
| GET `/api/dashboard/compare` | `countries` (comma list, 1 to 5), `measure, from, to` | `{ measure, unit, dates, series: { country: [...] } }` (null where a month has no data) |
| GET `/api/dashboard/correlation` | | `{ labels: [...], matrix: [[...]] }` |
| GET `/api/dashboard/weather` | | `{ period, city_days, cities, countries, wind_kmh: { bands, counts, series }, temperature_vs_usual: { bands, counts, series }, correlation: { rows, cols, matrix } }` (WAQI dataset; not filtered) |
| GET `/api/dashboard/importance` | | `{ model, features: [{ name, importance }] }` (importance 0 to 1) |
| GET `/api/dashboard/models` | | `[{ model, mae, mse, rmse, r2 }]` |
| POST `/api/chat` | `{ message, context: { city, aqi } or null, history?: [{ role, content }] }` | `{ reply, suggestions?: [...], source?: "llm" or "rules" }` |
| GET `/api/pulse/timelapse` | | `{ first_week, n_weeks, stats, cities: [{ k, n, c, lat, lon, pop }], values, gaps: [{ from, to, label }], events: [{ id, label, week, city, lat, lon, about, note }] }`; `values` is base64 of one byte per city and week (0 = no data, otherwise AQI = (byte − 1) × 2) |
| GET `/api/pulse/live` | | `{ status: "warming" or "ready", refreshing, updated, progress: { done, total }, refresh_minutes, forecast: { model, days_ahead, typical_error }, cities: [{ k, aqi, dom, t, lt, st, uid, tom, tr }] }`; `tom` is tomorrow's forecast, `tr` its 80% range, `lt` the station's local time |
| GET `/api/league/seasons` | | `{ seasons: [{ id, label, kind: "live", "month" or "year", days, complete }], default, regions: { id: label }, rules, last_data_day }` |
| GET `/api/league/table` | `season, region` (`all` or a region id) | `{ season, region, rows: [{ pos, k, n, c, p, w, d, l, gd, pts, form, avg, exp, run }], unqualified, awards: { champion, most_improved, best_run } }` |
| GET `/api/league/today` | | `{ status, refreshing, updated, counts: { W, D, L }, matches: [{ k, n, c, r, aqi, exp, res, diff }] }` |

Errors: a non-2xx status with `{ "error": "message a person can read" }`, which the page shows.

## Things to check

- **Real data only.** Every endpoint returns real data. The live features (`/api/live`, `/api/map`, `/api/forecast` and
  Planet Pulse's live views) need a free WAQI token in the backend's `.env`, and AeroBot needs a
  Groq (free) or Anthropic API key there for AI answers (without one it uses its rule-based answers); see
  `aerocast-backend/README.md`.
- **Category cut-offs.** `js/aqi.js` uses the US EPA breakpoints (50, 100, 150, 200, 300, 500), so they only need changing in one place.
- **Input ranges** on the Predict form (`js/predict.js`) are the real min/max the models were trained on, from `aerocast-backend/data/feature_ranges.json`. The backend enforces the same bounds, so a value the form accepts will never be rejected server-side.
- **WAQI values.** The `iaqi` numbers WAQI returns are per-pollutant AQI sub-indices, not concentrations, so the live page never feeds them into the prediction model.
- **Predict form fields** are the 11 core features only. The four contextual fields in the proposal (deforestation rate, industry growth, CO2 emission, population density) aren't part of the final trained model, so the form doesn't ask for them.
- **Two datasets on the Data & models tab.** The air-quality charts, filters, report card and CSV export use WAQI's daily city data (95 countries, Jan 2015 to Nov 2026, pollutants as AQI sub-indices). The sections under the "Model data" heading (CO and PM10 scaling, correlation, feature importance, model results) use the Kaggle dataset the models were trained on (24 countries) and ignore the filters. "Compare countries" adds countries from a list (up to five) rather than showing a checkbox for each of the 95.

## Hosting the 404 page

Vercel, the planned frontend host, serves a top-level `404.html` automatically for any unmatched
path, the same convention as GitHub Pages and Netlify, so no extra configuration is needed. A
`vercel.json` with custom `routes` or `rewrites` would take over routing; in that case, add a
rewrite sending unmatched paths to `/404.html`.
