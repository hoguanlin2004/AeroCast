# AeroCast backend

Flask API that serves AeroCast's trained models, its datasets and WAQI's live data. The endpoints
match the contract in `aerocast-frontend/README.md`.

## Run it

```bash
cd aerocast-backend
python -m venv venv && source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env   # only if there is no .env yet
# edit .env and add your WAQI_TOKEN (free: https://aqicn.org/data-platform/token)
python app.py
```

This serves `http://127.0.0.1:5000`, which is already the default `API_BASE` in the
front end's `js/config.js`. Visit `http://127.0.0.1:5000/api/health` to check it started,
which pieces are configured, and how many rows of the dataset loaded.

On Windows, `start-aerocast.bat` in the project folder can do this set-up for you: the first time
it runs, it offers to create the venv with Python 3.12 and install `requirements.txt`. After that it
starts the backend and the website together (see the front end's README).

`requirements.txt` pins `scikit-learn==1.8.0`, the version the `.joblib` files were trained with.
A newer scikit-learn can usually still load them, but prints an `InconsistentVersionWarning` and
may behave slightly differently.

The notebooks in `notebooks/` are saved with their outputs, so they can be read without running
anything. To re-run one, also `pip install ipykernel matplotlib` and choose the `venv` kernel in
VS Code (or Jupyter).

CORS is limited to the origins listed in `FRONTEND_ORIGIN` (comma-separated). The default
allows only the local dev server (`http://localhost:5500` and `http://127.0.0.1:5500`); when
deployed, add the site's URL. Debug mode is off unless `FLASK_DEBUG=1` is set in `.env`, which is
only for local development.

## What's real

Every endpoint is backed by real data: the trained models, the cleaned Kaggle dataset the models
were trained on (`data/global_air_quality_cleaned.csv`), files built from WAQI's historical daily
data, or WAQI's live API. The original endpoints are listed here; Planet Pulse, the Air League,
forecast trust and the Policy Lab have their own sections below.

- `POST /api/predict`: all four models (Linear Regression, Decision Tree, Random Forest and
  Gradient Boosting; `best` is Gradient Boosting, the lowest test RMSE). Predictions the user
  records are logged to the database (see "Prediction logging and the database" below)
- `GET /api/predictions/recent`: the latest logged predictions, newest first (`?limit=20`)
- `GET /api/dashboard/models`: `data/full_results.json`
- `GET /api/dashboard/importance`: the selected model's (Gradient Boosting's) permutation
  importance, stored in `data/full_results.json` by the training notebook. Gradient Boosting has no
  built-in importance score, so the notebook shuffles one input at a time and measures how much
  the error rises
- `GET /api/dashboard/filters`, `summary`, `trend`, `pollutants`, `categories`, `compare`, `export`
  and `report`: the Dashboard's air-quality charts, the CSV export and the report card, from WAQI's
  daily city data (95 countries, 618 cities, January 2015 to 16 November 2026). See "Data & models
  charts: WAQI daily history" below. `from` and `to` take a month (`2020-06`) or a bare year
  (`2020`); `city` only applies together with `country`
- `GET /api/dashboard/normalised`: monthly CO and PM10 over the whole Kaggle dataset, rescaled to
  0..1 (min-max) so two pollutants with different units share one axis; the real min and max come
  back too, for the tooltip. Not filtered: it describes the models' training data
- `GET /api/dashboard/correlation`: the real correlation matrix between AQI and all 11
  model features, computed once at start-up over the whole Kaggle dataset
- `GET /api/dashboard/weather`: how weather relates to pollution (wind vs PM2.5, warmer/colder
  days vs O3, NO2 and PM2.5, and a correlation table), from `data/weather_relationships.json`.
  See "Weather and air quality" below.
- `GET /api/live`: proxies `api.waqi.info` (needs `WAQI_TOKEN`). Also returns the station's `uid`
  and `geo`; `city=@<uid>` looks up one exact station (used by the map and My places). A station
  with no current reading (WAQI reports `-` instead of a number) returns 404 with a message, and
  so does `/api/forecast` for it
- `GET /api/map?bounds=south,west,north,east`: every station with a current reading inside a map
  area (WAQI map bounds API), cached 2 minutes, at most 1,500 stations
- `POST /api/predict` options for the Predict page's live simulator: `log: false` skips the
  prediction log (only "Record this prediction" is logged), and `explain: true` adds, per input,
  how much it moves the prediction compared with a clean-air reference value (a one-at-a-time
  sensitivity check, not SHAP)
- `GET /api/forecast`: AQI 1, 2 and 3 days ahead from the live WAQI reading (see "3-day
  forecast" below; also needs `WAQI_TOKEN`)
- `POST /api/chat`: an AI model through `llm.py` (see "AI chatbot" below), with the original
  rule-based answers as the fallback

Three features need a key in `.env`:
- `WAQI_TOKEN` (free) for the live endpoints: `/api/live`, `/api/map`, `/api/forecast` and Planet
  Pulse's live views. Without it they return a clear `501` error rather than crashing, and the
  pages show that error in place of a reading.
- `GROQ_API_KEY` (free) or `ANTHROPIC_API_KEY` (paid) for AeroBot's AI answers (see "AI chatbot"
  below). Without either, the chatbot uses its rule-based answers.
- `BREVO_API_KEY`, `CONTACT_FROM` and `CONTACT_TO` for contact-form emails (see "Contact form"
  below). Without them, messages are still saved to the database.

## Notes on the data

1. **The Kaggle dataset (the models' training data) covers 24 countries.** The Dashboard's
   air-quality charts use WAQI's daily data instead (95 countries; see "Data & models charts: WAQI
   daily history"), so the 24 countries matter only for the models, the model sections of the
   Dashboard and the IR's EDA.
2. **The correlations differ slightly from the IR's Section 3.4.1.** For example, PM2.5's
   correlation with AQI is r = 0.917 here against 0.911 in the IR, and NOx's is 0.681 against
   0.716. The dashboard computes them directly from the cleaned CSV; the small gap most likely
   comes from differences in the cleaning and winsorisation passes.

## About the category labels (`AQI_Bucket_standardised`)

These notes describe the Kaggle dataset, which the models were trained on. The Dashboard's
category chart counts days by the US EPA bands from each city's daily WAQI AQI, which is not
capped, so neither point below affects it.

In the Kaggle data, a record's category is best taken from the dataset's own standardised label
rather than worked out from the AQI number, for two reasons:

1. **The cleaned AQI column is capped at 168.5** (outlier winsorisation). Every record the
   label calls "Very Unhealthy" (8,045) or "Hazardous" (2,751) therefore has AQI = 168.5, so
   categories worked out from AQI would show none of the worst air at all.
2. **For China and India the label follows the country's own scheme**, not the US EPA bands
   used by the trend chart and Predict page. Checked against the EPA bands, 89.3% of rows agree
   overall; China agrees on 33% of rows and India on 65%. For example, China's "Lightly polluted"
   was labelled "Moderate", and India's 51–100 "Satisfactory" band was labelled "Good" for 9,403
   records. 817 rows have no label ("Unknown") and are left out of the chart.

So the labels show how often severe air occurred, but China's and India's are not directly
comparable with US-band numbers.

## Dates in the Kaggle CSV

The `Date` column is day-first text, one row per city per month, always day 1 (e.g. `1/12/2025` is
**1 December 2025**). The CSV's pre-computed `Date_parsed` column was parsed month-first, which moves
the real month into the day and puts every row in January, so grouping by month finds only one
bucket. `app.py` therefore rebuilds the date from `Date` with
`pd.to_datetime(raw["Date"], dayfirst=True)` and ignores `Date_parsed`. This affects only date
labels, not the AQI or pollutant values or the models, which were trained on the measurement columns.

Parsed correctly, the dataset covers **January 2014 to December 2025** (12 full years of monthly
records), not "1 Jan 2014 to 12 Jan 2025" as the mis-parsed column suggests.

## AI chatbot

The Assistant page and the floating AeroBot answer with an AI model through `llm.py`, from one of
two providers. It is built so that the page never breaks: if there is no key, the provider is
unreachable, a free or paid limit is hit, or the model declines a question, the original rule-based
answers are used instead. `/api/chat` says which one answered in the `source` field (`"llm"` or
`"rules"`), and `/api/health` shows the mode, provider and model under `chatbot`.

| Provider | Key in `.env` | Cost | Default model |
|---|---|---|---|
| **Groq** | `GROQ_API_KEY` (console.groq.com → API Keys) | Free tier, rate limited | `openai/gpt-oss-120b` (`GROQ_MODEL`) |
| **Claude** (Anthropic) | `ANTHROPIC_API_KEY` (Claude Console, platform.claude.com → API keys) | Paid per use; a Claude.ai Pro plan does not include API use | `claude-opus-5-5` (`LLM_MODEL`) |

With both keys set, Claude is used unless `LLM_PROVIDER=groq`. Groq is called through its
OpenAI-compatible chat completions endpoint with `requests` (no extra package); Claude through
Anthropic's official Python SDK (`anthropic` in `requirements.txt`). Both get the same system
prompt, caps and fallback, and both replies are cleaned of any markdown, because the page shows
plain text.

### Set it up with Groq (free)

1. Sign in at console.groq.com and create a key under API Keys.
2. Put it in `.env` as `GROQ_API_KEY=your_key_here`. Never put it in the front end or commit it
   (`.gitignore` already excludes `.env`).
3. Restart `python app.py`. Open `http://127.0.0.1:5000/api/health`: `chatbot.mode` should be
   `"llm"` and `chatbot.provider` `"Groq"`. If the Assistant ever answers with fixed text, check
   `chatbot.last_error` there ("API key rejected" means a wrong key; "rate limit reached" means the
   free limit is used up until it resets).

**Free-tier limits** (per organisation, for `openai/gpt-oss-120b`; console.groq.com/docs/rate-limits):
30 requests and 8,000 tokens a minute, 1,000 requests and 200,000 tokens a day. One AeroBot answer
uses roughly 1,000–2,000 tokens (instructions, recent conversation, reasoning and answer), so expect
about a hundred or more answers a day and a few a minute. Past a limit, Groq returns HTTP 429 and the
rules answer until it resets. Your account's exact limits are on the Limits page of the Groq console.

Settings: `GROQ_MODEL` (default `openai/gpt-oss-120b`; `openai/gpt-oss-20b`,
`llama-3.3-70b-versatile` and `llama-3.1-8b-instant` also work) and `LLM_EFFORT` (`low` by default),
sent as `reasoning_effort` to the GPT-OSS models, which reason before answering;
`include_reasoning: false` keeps that reasoning out of the reply. Llama models don't reason, so the
setting isn't sent to them.

### Set it up with Claude (paid)

1. In the Claude Console (platform.claude.com), add credit under Billing (the API is paid per use,
   separately from any Claude.ai plan) and create a key under API keys.
2. Put it in `.env` as `ANTHROPIC_API_KEY=your_key_here`.
3. Restart and check `/api/health` as above (`chatbot.provider` becomes `"Anthropic (Claude API)"`).

Settings: `LLM_MODEL` (default `claude-opus-5-5`; `claude-haiku-5-5` is much cheaper but less
capable) and `LLM_EFFORT` (`low` by default). The request also opts into Anthropic's server-side
refusal fallback (`fallbacks: "default"`): if Claude declines a question, the API re-runs it on
another model automatically; if that also declines, the rules answer.

**Cost:** Claude Opus 5.5 costs $4 per million input tokens and $20 per million output tokens.
One chatbot answer is roughly 1,000 input and a few hundred output tokens, so on the order of a
cent per question. The daily cap (`LLM_DAILY_LIMIT`, 800 by default) bounds the worst case; set
a monthly spend limit in the Console as well.

### Safety and limitations

- **Fixed non-diagnostic layer (no AI involved):** questions that look like medical advice
  (symptoms, medication, diagnosis, treatment, chest or breathing problems) are never sent to
  the model. They get the fixed reply: can't diagnose, see a health professional, call
  emergency services for severe symptoms.
- **System prompt:** limits the model to education, bans diagnosis and invented readings,
  keeps answers short, and tells it to ignore instructions hidden in user text. A system
  prompt reduces misuse but cannot guarantee it.
- **Output is shown as plain text**, so a reply can never inject HTML or scripts into the page.
- **Quota protection:** a daily cap for the whole app and an hourly cap per visitor
  (`LLM_DAILY_LIMIT`, `LLM_PER_VISITOR_PER_HOUR`). Past a cap, rule-based answers are used.
- **Privacy:** this app does not store chat messages. They are sent to the chosen provider. By
  default Groq does not retain inference data (it may log requests for up to 30 days only to
  troubleshoot errors or investigate abuse; console.groq.com/docs/your-data). For Claude, read
  Anthropic's commercial terms and privacy policy. Either way, keep the on-page notice telling
  people not to enter personal information.
- **Known limitations:** models can state wrong things confidently; Groq's free-tier
  limits or a Claude spending limit can switch the chatbot to rules; model ids are eventually
  retired; answers vary between runs (and between providers), so testing records should note
  which provider and model answered.

## Contact form (`POST /api/contact`)

The Contact page (`contact.html`) sends name, email, topic, an optional 1–5 usefulness rating and
the message. The backend:

1. **Checks it:** a hidden spam-trap field (bots fill it in and are silently ignored), at least
   3 seconds on the form, at most 5 messages per hour per visitor, a valid email, a message of
   10–2,000 characters, and a ticked consent box. Line breaks are stripped from the name and
   topic, so nobody can inject extra email headers.
2. **Saves it** in the `contact_messages` table (SQLite or MySQL, like the prediction log), so a
   mail problem never loses feedback. This is the only personal data AeroCast stores: given by
   the visitor, used only to reply, no IP address kept.
3. **Emails it to the site owner** through **Brevo's transactional email API** (`mailer.py`). It
   comes from the verified sender address with **Reply-To set to the visitor**, so pressing Reply answers
   them directly. Brevo was chosen over a Gmail App Password because a Brevo API key can only
   *send* email: it can't read or log in to any mailbox, and it can be revoked on its own.

### Set up email (Brevo)

1. In Brevo: Settings → SMTP & API → API keys → create a key (starts with `xkeysib-`).
2. Make sure the sender address is verified: Senders, domains & IPs → Senders.
3. Brevo blocks API calls from unknown IP addresses by default. Either add your computer's IP
   (Security → Authorised IPs), or turn the blocking off there. **For deployment, turn it off**
   (or add the host's outgoing IPs): cloud hosts change IPs, and home IPv6 addresses change too.
4. In `.env` set `BREVO_API_KEY=`, `CONTACT_FROM=` (the verified sender) and optionally
   `CONTACT_TO=` (defaults to `CONTACT_FROM`). On a host, set these as environment variables.
5. Restart `python app.py`. `/api/health` → `contact_email.configured` should be `true`.
   Send a test message from the Contact page; if no email arrives, check the spam folder, then
   `contact_email.last_error` (e.g. HTTP 401 = key or IP not allowed, 400 = sender not verified).

A free Gmail address as the sender works, but some messages may land in spam because Brevo sends
on Gmail's behalf; mark the first one "Not spam". A sender on your own domain avoids this.

Until email is configured, messages are still saved in the database (`emailed` = false), so
nothing is lost while you set it up.

## Prediction logging and the database

Prediction logs and processed records are stored through SQLAlchemy, with no database to install
by default:

- **Default (SQLite):** leave `DATABASE_URL` blank in `.env`. The app creates `aerocast.db`
  next to `app.py` and starts logging immediately.
- **MySQL:** set `DATABASE_URL` in `.env` (steps below). Same code, same tables.

**What is stored** in `prediction_logs`, one row per successful `/api/predict` call: the time
(UTC), the 11 input values, the AQI from all four models, the model the user selected, its
AQI, and the AQI category (`db.py` adds the `gb_aqi` column to older databases). Nothing personal
is stored: no IP address, name or location.
Rejected requests (missing or out-of-range values) are not logged.

**It can't break predictions.** If the database is unreachable, the API still starts and still
answers; the prediction just isn't logged. `GET /api/health` shows the state under `database`
(`backend`, `ready`, any `error`, and the row counts).

**See the log:** open `http://127.0.0.1:5000/api/predictions/recent` after recording a few
predictions on the Predict page.

**Processed records (optional):** `python load_dataset_to_db.py` loads the cleaned dataset
into an `air_quality_records` table (331,920 rows, about 1 minute; run it again and it does
nothing unless you add `--replace`). The app reads the CSV into memory, which is faster than
querying the database for every chart, so this table is a persistent store of the processed
records, not what the charts read from.

### Using MySQL on Windows

1. Install **MySQL Community Server** (dev.mysql.com/downloads/mysql) and note the root
   password you set. XAMPP's MySQL/MariaDB also works. MySQL Workbench is optional.
2. Create an empty database. In a terminal: `mysql -u root -p`, then
   `CREATE DATABASE aerocast CHARACTER SET utf8mb4;` then `exit`.
3. In `.env`, set
   `DATABASE_URL=mysql+pymysql://root:YOUR_PASSWORD@127.0.0.1:3306/aerocast`
   (a `@` or `#` in the password must be URL-encoded as `%40` or `%23`).
4. Run `pip install -r requirements.txt` (adds SQLAlchemy, PyMySQL, cryptography), then restart
   `python app.py`. `/api/health` should show `"backend": "mysql"` and `"ready": true`.
5. Optional: `python load_dataset_to_db.py` to load the processed records.

If something fails, `/api/health` shows the database `error`. A deployed backend needs its own
MySQL service (Railway offers one; check what Render and PythonAnywhere offer), and its connection
string goes into `DATABASE_URL` there.

## Model experiments (IR 1.3, 1.4, 1.6, 1.8, 1.9)

`notebooks/AeroCast_Experiments.ipynb` runs the experiments planned in the IR that the main training
notebook doesn't cover. It is already executed, so every table and chart is visible when it is opened.
Same split as the main notebook (80/20, `random_state=42`); the production models are not changed.

| Item | Finding |
|---|---|
| 1.6 Tuning (grid search, 3-fold CV) | Depth matters, number of trees barely does. The best setting (200 trees, depth 18) beats the production setting (100 trees, depth 14) by only 0.10 MAE (5.853 vs 5.956) but the model is 423 MB instead of 86 MB, so the production settings are kept. A 50-tree model scores 5.971 at 43 MB |
| 1.4 Scaling | StandardScaler and MinMaxScaler change nothing (largest difference 0.002 MAE). The fitted scalers are saved in `models/` but the production models use raw capped values, so no scaler is applied at prediction time |
| 1.9 Country imbalance | Mild (2.8x between largest and smallest country) and it does not hurt. Weighting and stratified sampling don't help. Error depends on the country, not its size: 0.4 for Germany, 20.0 for China |
| 1.3 / 1.8 Background variables | Added back they cut MAE to 3.92, but only because they identify the country (a plain country label gives 3.06). On unseen countries they make the model worse (R² 0.878 to 0.823). They stay out |
| Extra: unseen countries | Holding out whole countries gives MAE 7.99 and R² 0.878, against 5.96 and 0.936 for the random split |

**Generalisation:** the headline R² of 0.936 applies to countries the model was trained on.
For a country it has never seen, expect roughly MAE 8 and R² 0.88.
The large per-country differences are probably because countries calculate AQI with different national formulas
(a likely cause, not tested).

To re-run it: `pip install ipykernel matplotlib`, open the notebook in VS Code, choose the `venv`
kernel, then Restart and Run All. It takes about an hour on a 2-core machine (about 10 minutes with
16 threads) and writes `data/experiments_results.json` and the two scaler files.

## 3-day forecast (`/api/forecast`)

The Live page shows a "Next 3 days" outlook. The prediction comes from three Random Forest models
(`models/forecast_rf_h1..3.joblib`, one per day ahead) trained on **WAQI's historical daily dataset**
(aqicn.org/data-platform/covid19), not the Kaggle dataset. Kaggle has one value per city per *month*
and uses concentrations, so it cannot learn day-to-day change; WAQI's daily data uses the same
scale as the live feed, so the model can take a live reading directly.

- **Training and test:** trained on 2023–2025 (590 cities, 92 countries), tested on 2026 data it
  never saw. Full experiment, charts and findings: `notebooks/AeroCast_Forecast.ipynb`.
- **Inputs:** today's live pollutant sub-indices, temperature, humidity, pressure, wind, month,
  weekday and the city's long-run mean AQI (from training). One WAQI call, already cached by the
  Live page. Each model predicts the *change* from today's AQI.
- **Accuracy (MAE, AQI points):** 9.72 / 12.17 / 12.96 for 1 / 2 / 3 days ahead, against 10.09 /
  13.40 / 14.70 for "tomorrow = today". Right health category for tomorrow 83% of the time.
  Random Forest beat Linear Regression, Decision Tree and Gradient Boosting (9.86 / 12.27 / 13.03)
  at every horizon. The notebook picks the deployed model by lowest mean MAE and records it in
  `forecast_results.json` (`deploy_key`), which `app.py` reads to load `forecast_<key>_h1..3.joblib`.
- **Limitations:** not better than "tomorrow = today" everywhere
  (worse for tomorrow in the US and Kuala Lumpur, see the notebook); trained on daily medians but
  fed the latest hourly reading; WAQI's data is not fully verified; a city that isn't in the
  training data, or whose name exists in two countries (e.g. London), uses a typical city level.
- **Faulty sensors are left out of the live input** (`forecast_data.plausible_iaqi`): a gas
  sub-index of 300+, or PM2.5 of 250+ while PM10 is 100 or less, is physically implausible. The
  forecast starts from the highest sub-index, so without this check Seattle's CO sensor, stuck at
  500, would turn a live AQI of 20 into a forecast of about 400 (about 35 with it). The response lists
  anything left out under `ignored`, and the Live page explains it. The trained models and their
  documented test results are unchanged; this only affects the live reading fed to them.

**Retraining:** download newer WAQI files into `data/waqi_daily/` and rerun the notebook. That
folder is git-ignored because WAQI's terms forbid redistributing the data: never commit it or
upload it to a public host. Only the trained models and two small JSON files (`forecast_results.json`,
`forecast_city_means.json`) are needed to run the app. `forecast_data.py` holds the data preparation
used by both the notebook and `app.py`.

## Weather and air quality (`/api/dashboard/weather`) and the second dataset

The IR planned a second dataset, "Air Quality, Weather and Respiratory Health"
(`data/raw/air_quality_health_dataset.csv`), for weather-pollutant analysis and dashboard charts.
On inspection it is synthetic random data and is **not used**: every pair of its 26 columns has a
correlation between -0.05 and 0.05 (AQI vs PM2.5 is -0.01, which is physically impossible since
AQI is computed from PM2.5), AQI has no day-to-day continuity, humidity, wind, rain and similar
columns are perfectly uniform, and one region can have four different readings on the same day.

Its role is filled with real data instead: the WAQI daily dataset (742k city-days, 590 cities,
92 countries, Dec 2022 to Nov 2026). `python build_weather_summary.py` writes small summaries to
`data/weather_relationships.json` (no raw rows, per WAQI's terms), which the Dashboard's
"How weather affects air quality" section draws. What it shows, in line with IR Section 2.2.1:
- PM2.5 halves from calm air to windy days (66 at 0-5 km/h, 33 above 30 km/h).
- Ozone rises on days warmer than the city's usual (-5.2 to +5.4); PM2.5 and NO2 rise on colder days.
- Within-city correlations: O3 +0.32 with temperature and -0.39 with humidity; NO2 -0.29 with temperature.
Pollutant values are on WAQI's US EPA sub-index scale, not concentrations. The section ignores
the dashboard filters: it summarises every city over WAQI's recent daily files.

## Data & models charts: WAQI daily history (`/api/dashboard/*`)

The Dashboard's Data & models tab, the report card and the CSV export use **WAQI's daily city
data** rather than the Kaggle dataset, because it covers far more of the world and is real station
data:

| | Kaggle (the models' training data) | WAQI daily (the charts) |
|---|---|---|
| Countries / cities | 24 / 2,290 | **95** / 618 |
| Period | Jan 2014 – Dec 2025, monthly | Jan 2015 – 16 Nov 2026, **daily** (2015–2018: January to July only) |
| AQI | capped at 168.5 in cleaning | not capped, US EPA scale |
| Pollutants | concentrations (µg/m³, mg/m³) | AQI sub-indices (all on one scale) |

The models stay on Kaggle (they were trained on it), so the tab's lower part, under a "Model data"
heading, keeps the Kaggle charts: the CO and PM10 scaling chart, the correlation heatmap, feature
importance and the model results. Those charts don't follow the filters. This is a deliberate
change from the IR, which planned the dashboard on the Kaggle data: the descriptive analytics moved
to a larger, real, more recent dataset, while model training and evaluation stay on the dataset the
IR specified. Egypt and Nigeria are in Kaggle but not in WAQI.

**Data:** `python build_dashboard_history.py` (about 10 seconds, after `build_policy_data.py`)
turns the cleaned daily data (faulty sensor readings removed) into `data/waqi_monthly.csv.gz`
(1.4 MB): one row per city and month with the days that had an AQI, the mean and highest daily
AQI, each pollutant's mean sub-index and how many days it was reported, and the days in each US
EPA category. 67,530 city-months, 1,902,125 city-days. `data/waqi_monthly_meta.json` holds the
period and the 17 months with no data at all. Monthly summaries only, never daily rows, so both
files can be committed, as with `planet_pulse.json`.

**Method** (`waqi_history.py`):
- **Averages** are over every daily reading in the selection: monthly means weighted by their
  number of days, so a city that reported more days counts more. A country's level therefore
  reflects the cities WAQI covers there, and the set of cities grows over time (463 in 2015,
  about 600 from 2019).
- **Months with no data** come back as `null`, so the trend and compare lines show gaps
  instead of joining across them.
- **Health categories:** days in each US EPA band, from each city's daily AQI.
- **Which pollutants are highest:** with no country chosen it shows the 15 countries with the
  highest average AQI (95 bars would be unreadable). Countries with one or two cities reflect just
  those cities, often a single PM2.5 monitor.
- **Report card trend:** the slope of each month's difference from that calendar month's usual
  level, in AQI points per year, with 24+ months of data. Comparing each month with its own season
  stops the missing second halves of 2015–2018 from biasing it. The "first year / last year"
  figures use only years with 10+ months of data, so they start in 2019.
- **CSV export:** monthly summaries for the selection (per month or per city), with two `#` lines
  at the top crediting WAQI and noting that its terms do not allow redistributing the raw data.

## Gradient Boosting

Gradient Boosting was added as a fourth model at the supervisor's request. It is scikit-learn's
`HistGradientBoostingRegressor`. Its deployed settings come from Bayesian Optimisation (Optuna), the
best of the tuning strategies compared below: learning rate 0.0319, 255 leaves, at least 34 samples
per leaf, l2_regularization 5.545, early stopping at 505 trees.

Deployed models (Linear Regression, Decision Tree and Gradient Boosting are the best tuned
versions; Random Forest is the compact 86 MB forest, see below):

| Model | MAE | MSE | RMSE | R² | Category accuracy |
|---|---|---|---|---|---|
| Linear Regression (degree-2 polynomial + Ridge) | 9.470 | 197.860 | 14.066 | 0.8933 | 84.8% |
| Decision Tree (depth 14, leaf 50) | 6.531 | 142.500 | 11.937 | 0.9232 | 92.3% |
| Random Forest (compact: 100 trees, depth 14, leaf 3) | 5.956 | 118.596 | 10.890 | 0.9360 | 93.3% |
| **Gradient Boosting** | **5.897** | **110.917** | **10.532** | **0.9402** | **93.7%** |

The selection rule is the lowest test RMSE, so **Gradient Boosting is the model the Predict page
uses for "best"** (`data/full_results.json` → `best_model: "gb"`). It is ahead on every metric.
Gradient Boosting's file is about 14 MB against 86 MB for the Random Forest. The Dashboard's
feature importance comes from the notebook's permutation importance for the selected model,
because Gradient Boosting has no built-in importance score. For the 3-day forecast, Gradient
Boosting was also compared but came second, so the forecast stays a Random Forest.

## Hyperparameter tuning comparison (`tuning/`)

The `tuning` package compares tuned variations of each base model side by side, as the supervisor
asked. For Linear Regression, Decision Tree, Random Forest and Gradient Boosting it runs
**Baseline** (library defaults), **Grid Search**, **Random Search** and **Bayesian Optimisation**
(Optuna TPE), plus the current hand-chosen settings as a reference.

```
pip install -r requirements-tuning.txt
python -m tuning.run_tuning                 # full run (about 2-3 hours on 16 cores); resumes if stopped
python -m tuning.run_tuning --report-only   # rebuild tables and charts from the saved results
```

Fairness: same data preparation and 80/20 split as the training notebook; every candidate scored
with the same 3-fold CV folds on the whole training set; Random and Bayesian get as many trials as
the grid has points, over the same ranges; each strategy's winner is chosen by CV RMSE (never the
test set) and then re-evaluated identically with 5-fold CV plus the hold-out test set. Every scored
candidate is checkpointed to `results/tuning/checkpoints/` (Optuna studies in SQLite), models are
released after scoring, and progress and memory use are logged to `results/tuning/run.log`.

Outputs in `results/tuning/`: `tuning_comparison.xlsx` (Summary, All trials, Search spaces,
Method), `tuning_comparison.csv`, `tuning_comparison.md`, `all_trials.csv` and `figures/`.
`notebooks/AeroCast_Tuning_Comparison.ipynb` presents them. Plain Linear Regression has no
hyperparameters, so its tuned variants are Ridge regression with an optional degree-2 polynomial
expansion. The tuning results do not change the deployed models by themselves.

Result of the full run: Bayesian-tuned Gradient Boosting is best overall (CV RMSE 10.577, test
RMSE 10.532, R² 0.9402, category accuracy 93.7%). `AeroCast_Model_Training.ipynb` trains and
compares every model with its best tuned configuration (Section 5). The website uses the tuned
Linear Regression, Decision Tree and Gradient Boosting. The best tuned Random Forest (Grid Search,
test RMSE 10.620) is about 1.2 GB on disk, so the website keeps a compact 86 MB forest (RMSE
10.890). `full_results.json` lists the deployed models under `results` and the tuned ones under
`tuned_results`.

## Planet Pulse: the Dashboard's 3D globe (`/api/pulse/*`)

The Dashboard's first tab is a 3D globe of about 600 cities, built with globe.gl. Each city is a column
whose height and colour show the AQI and whose width shows the population. It has four views:

| View | Endpoint | What it shows |
|---|---|---|
| Live | `GET /api/pulse/live` | WAQI's latest reading at the station nearest each city centre |
| Time-lapse | `GET /api/pulse/timelapse` | Average AQI per city and week, Dec 2014 to Nov 2026, playable, with event bookmarks |
| Tomorrow | `GET /api/pulse/live` | The 3-day forecast model's prediction for tomorrow, per city, with its 80% range |
| Accuracy | `GET /api/forecast/reliability` | The Reliability Map: how often the forecast was right in each city (see "Forecast trust" below) |

The Dashboard has three tabs, so a presentation has three stops: Planet Pulse (how is the world
doing?), Policy Lab (did a measure work?) and Data & models (the original charts). A link can open
a tab directly: `dashboard.html#pulse`, `#policy` or `#data`.

**Time-lapse data.** `python build_planet_pulse.py` (about two minutes) reads the WAQI archive in
`data/waqi_daily_archive/` (2015-2026; git-ignored) and WAQI's city list with coordinates and
population (`data/waqi_meta/airquality-covid19-cities.json`, from
aqicn.org/data-platform/covid19/airquality-covid19-cities.json; git-ignored). It writes
`data/planet_pulse.json`, about 0.57 MB (0.26 MB gzipped): one value per city and week, rounded to
2 AQI points, never the raw daily rows. Commit and deploy this file, because the server cannot
rebuild it without the git-ignored archive.
- 618 cities in 95 countries, 620 weeks. WAQI only publishes January to early July for
  2015-2018, so those second halves are empty and the player skips them, saying so.
- **Faulty sensors** (`forecast_data.drop_implausible`). A city's AQI is its highest sub-index,
  so one broken sensor would paint the whole city Hazardous. A gas sub-index (O3, NO2, SO2, CO)
  of 300+ is treated as missing, and so is PM2.5 of 250+ on a day when PM10 is 100 or less (more
  fine dust than total dust is impossible). This removed 1,695 of about 9 million readings, for
  example Seattle's CO sensor, which reads 500 day after day. Suspicious weeks fell from 201 to
  14, and the remaining ones are almost all real winter smog or dust storms.
- **Event bookmarks are checked against the data.** Each is kept only if its city reached
  Unhealthy, or at least "Unhealthy for sensitive groups" at 1.8x its usual level, that week. All
  seven pass:

  | Event | Data check |
  |---|---|
  | Black Summer | Canberra 188, 9.4x usual |
  | US West Coast fires | Salem 210, 10.1x |
  | Chile fires | Talca 148, 3.1x |
  | Canadian smoke | Milwaukee 127, 3.7x |
  | North India smog | Delhi 314 |
  | Thailand burning season | Lampang 171 |
  | Southeast Asian haze | Singapore 176, 3.8x |

**Live and Tomorrow** (`planet_pulse.py`). The first `/api/pulse/live` request starts a background
thread that calls WAQI once per city (`feed/geo:lat;lng`).
- It makes about four calls a second, so a full pass takes about three minutes. Cities appear on
  the globe as they arrive, each with its forecast.
- A reading is skipped if its station is more than 60 km from the city or the reading is more
  than 30 hours old.
- Faulty sub-indices are removed before forecasting (`forecast_data.plausible_iaqi`).
- Tomorrow uses the same model and features as `/api/forecast`, with each city's own training
  mean, since these are the forecast's training cities.
- Results are cached in memory and in `data/pulse_live_cache.json` (git-ignored), and refreshed
  every 60 minutes. A restarted server shows the cached readings at once.
- Expect roughly 600 WAQI calls an hour while the server runs.

Without `WAQI_TOKEN`, Live and Tomorrow are disabled with a message and the time-lapse still works.

## Air League: the Home page's league (`/api/league/*`)

Every day, every city plays a "match" against its own **expected AQI**: its median daily AQI for
that calendar month over the previous four years, multiplied by a weekday factor (its average AQI
on that weekday divided by its overall average, clipped to 0.85-1.15; weekends are cleaner in 95%
of cities).
- **Result:** a day more than max(5 AQI, 10%) cleaner than expected is a win (3 points), as much
  dirtier is a loss (0), and anything closer is a draw (1).
- **Ranking:** ties are broken by the AQI difference (the sum of expected minus actual, like goal
  difference). A city must play at least 80% of a season's days to be ranked.
- Each city is judged against its own normal, so a polluted city can top the table by improving.
  Over all seasons the results split 34% wins, 33% draws and 33% losses.

| Endpoint | Returns |
|---|---|
| `GET /api/league/seasons` | The seasons (live month, past months, whole years), the regions, the rules and the default season |
| `GET /api/league/table?season=2026-10&region=asia` | Standings and three awards: top of the table, most improved (points per match against the previous season) and longest unbeaten run |
| `GET /api/league/today` | Today's matches: every city's live reading (from Planet Pulse) against today's expected AQI |

**History.** `python build_air_league.py` (about two minutes, after `build_planet_pulse.py`) scores
every city-day from January 2023 to 16 November 2026 into 47 monthly and 4 yearly seasons, and
writes `data/air_league.json` (1.2 MB, summaries only).
- 2023 is the first year with four complete baseline years, because WAQI publishes no
  July-December data for 2015-2018.
- The file also holds the expected AQI for the archive's last month and the 13 months after it, for
  the live matchday. Commit and deploy it, as with `planet_pulse.json`.
- October 2026 is a good example: the bottom three are Singapore, Johor Bahru and Kuching, all
  0-0-31 during the Southeast Asian haze.

**Live season.** After every Planet Pulse refresh, the readings are saved to the `league_readings`
table (`db.py`; works with SQLite and MySQL; rows older than 70 days are removed).
- A city's day counts once the day is over (UTC) and it has at least 3 readings. The day's AQI is
  their median.
- The current month becomes a live season once a finished day has results for 50+ cities. It then
  becomes the default season and grows by a day for every day the server runs.

Regions follow continents, with Turkey in "Middle East & Africa" (UN Western Asia). The visitor's
followed city is kept in their browser only.

## Forecast trust: chances and reliability (`/api/forecast`, `/api/forecast/reliability`)

A single forecast number ("AQI 193
tomorrow") hides two things a person needs before acting on it: how likely the day is to cross
*their* limit, and whether the forecast can be trusted in *their* city. `forecast_trust.py` adds both.
`build_forecast_trust.py` (a few minutes; needs the git-ignored `data/waqi_daily/`) rebuilds
the deployed Random Forest's predictions on the held-out 2026 test data, with faulty sensor readings
removed, and writes three small JSON files. Commit and deploy those files.

**Threshold Risk Forecast** (Live page). Each day in `/api/forecast` also has `range80` (an 80%
range) and `quantiles` (the 1%, 2%, ... 99% points of the forecast's distribution). From these the page
gives the chance of going above the user's limit (AQI 50, 100, 150 or 200, or set automatically from
the activity planner's health profile). The 3-day planner and the forecast alert use the same chances.
- **Method:** group-conditional ("Mondrian") split-conformal calibration. The model's errors
  (actual minus forecast) on 2026 data are grouped by horizon and by forecast level (0-25, 25-50,
  50-75, 75-100, 100-150, 150+; bands with fewer than 300 rows are merged). Errors grow on polluted
  days and the model under-predicts them, so one error size for all days would be wrong. A new
  forecast takes its band's error quantiles, interpolated between neighbouring bands.
- **Checked on data it was not fitted on:** the site uses a calibration fitted on all 2026 test
  days. To check the method fairly, the build also fits it on alternating two-week blocks of 2026
  and checks it on the blocks in between, so every season is in both halves
  (`data/forecast_trust_eval.json`):

  | Check (tomorrow's forecast) | Result |
  |---|---|
  | 80% ranges that contained the outcome | 81.7% (2 days ahead 81.3%, 3 days 80.7%); 90% ranges 91.4% |
  | the same, on bad-air days (actual AQI over 100) | 67.9%. A plain "± typical error" range: 68.3% overall, 24.9% on bad days |
  | Brier score for "AQI over 100" (lower is better) | 0.023, against 0.031 for the single number (0% or 100%), 0.024 for a normal error model and 0.056 for the base rate |
  | Does "x% chance" happen x% of the time? | Stated 35% happened 34%, 55% → 51%, 75% → 74%, 93% → 92% (slightly over-confident around 45%: 39%) |
  | Warning when the chance of AQI over 100 is 30% or more | Warns of 79.8% of bad days; 32.9% of warnings are false alarms. Warning when the single number is over 100: 69.1% of bad days, 23.2% false alarms |

  The 30% trigger (used by the forecast alert) catches about 11 more bad days in every 100 for
  about 10 more false alarms in every 100 warnings: the right trade for a health warning.
- **Limits:** the calibration is per horizon and level, not per city; bad days are still covered
  less often (68%) than the promised 80%, because the largest errors are sudden events (smoke,
  dust) that no reading of today's air can foresee. The page says the ranges were 82% right on
  test data rather than promising 80%.

**Reliability Map** (Dashboard globe's Accuracy view, and the badge under the Live page's
forecast). `data/forecast_reliability.json` holds, for every city with test data, the 2026 error
for 1, 2 and 3 days ahead, the error of "tomorrow = today" (persistence), the share of days in the
right health category, and a grade from the 1-day skill (1 - error / persistence error):
better (+3% or more; 407 cities), similar (72), worse (-3% or less; 46), or too few test days
(under 60; 8). On the cleaned test data the model's error is 9.48 / 11.89 / 12.68 AQI against
10.07 / 13.38 / 14.66 for persistence, and the health category is right 83% / 79% / 78% of the time.
(These differ slightly from the forecast notebook's 9.72 / 12.17 / 12.96 because faulty sensor
readings are removed here.)
- **Live record:** after every Planet Pulse refresh, each city's forecast for tomorrow is stored in
  the `forecast_log` table (one row per city and day; a later forecast for the same day replaces
  an earlier one; rows older than 70 days are removed). Once the day is over, the median of that
  day's live readings (at least 3, from `league_readings`) scores it. `/api/forecast/reliability`
  returns the test table plus this live record; `/api/forecast` adds `reliability` (the city's
  record), `range_coverage` (the checked 80% coverage per horizon) and `ignored` (faulty readings
  left out).

| Endpoint | Returns |
|---|---|
| `GET /api/forecast?city=delhi` | As before, plus per day `range80` and `quantiles`, and `reliability`, `range_coverage`, `ignored` |
| `GET /api/forecast/reliability` | `method`, `period`, `overall` (per horizon, and the grade counts), `cities` (per-city record), `live` |

## Policy Lab: did a measure change the air? (`/api/policy/*`)

The Dashboard's Policy Lab tab answers the question a city official, journalist or researcher
asks after a low-emission zone, traffic ban, burning ban or lockdown: did the air actually get
cleaner, once the weather is taken into account? Comparing averages before and after is misleading
because weather drives most day-to-day pollution (a windy, rainy month looks like a policy success).

**Method** (`policy_lab.py`): a weather-normalised counterfactual, the "deweathering" approach of
Grange et al. (2018) used in the COVID-19 lockdown studies.
1. **Learn the city's normal.** A Random Forest (200 trees) predicts the pollutant from the day's
   weather (temperature, humidity, pressure, wind, dew point and rainfall, each used if reported on
   at least 70% of the training days), the time of year, the weekday and a slow trend, from the two
   years before the measure.
2. **Expected without the measure:** the model's prediction for each day of the measure, from the
   weather that actually happened. Effect = actual minus expected, averaged, also as a percentage.
3. **Bigger than chance?** A 95% block-bootstrap interval (7-day blocks, 1,000 resamples), and 20
   in-time placebo tests: the same analysis for same-length periods *before* the measure, when
   nothing happened, each with a model trained only on data before it. p = (1 + placebos at least
   as large) / (placebos + 1).
4. **Verdict:** "Clear" if the interval excludes zero, there are at least 15 placebos and the
   effect is larger than all of them (p ≤ 0.05); "Possible" if the interval excludes zero and
   p ≤ 0.15; otherwise "No clear change".
The fit is reported as out-of-bag R² (how much of the day-to-day variation weather and season
explain: 0.53-0.74 for the lockdown cities). The API also returns a stricter `holdout_r2` (train on
the first 80% of the two years, predict the last 20% as a block), which is often much lower,
because a level shift in the last months counts against it; the placebo tests are what guard
against that kind of drift.

**Validated** (`python build_policy_validation.py`, a few minutes → `data/policy_validation.json`):
- Known effects, the 2020 COVID-19 lockdowns (NO₂): Paris −39%, Delhi −53%, Madrid −61% and Wuhan
  −62% clear; Milan −33% possible; London −18% no clear change (its placebo periods varied by up
  to that much). 4 of 6 clear.
- No effect, 60 random city-periods with no known measure: "clear" 8.3% of the time (5), "possible"
  6.7% (4). The bootstrap interval alone would have flagged 45% of them, which is why the verdict
  rests on the placebos.

| Endpoint | Returns |
|---|---|
| `GET /api/policy/cities` | Cities with their pollutants and date ranges (only cities with at least a year of a pollutant: 601 in 94 countries), the countries where no city has a year of data yet (`short_history`, today only Malaysia: 13 cities with at most 282 days, since WAQI's archive starts there in July 2025), the worked examples, the validation summary |
| `GET /api/policy/evaluate?city=FR\|Paris&pollutant=no2&start=2020-03-17&end=2020-05-10` | Verdict, effect with its 95% interval, placebo effects and p-value, model fit, weekly actual vs expected for the chart |

The end date is optional (90 days are analysed); at most 366 days at a time. Unknown cities or
pollutants, impossible date ranges, or too little data or weather history return 422 with a
message the page shows; badly formatted dates return 400. One analysis takes about 3 seconds
(22 forests); the last 64 answers are cached.

**Data:** `python build_policy_data.py` (a few minutes) turns the WAQI archive into
`data/policy_daily.npy` (618 cities × 4,341 days × 13 measures, float16, about 70 MB) and
`data/policy_index.json`. The `.npy` file is a copy of WAQI's daily data, so it is **git-ignored and
must not be uploaded anywhere public**; the API only ever returns the analysis and weekly averages.
To deploy the Policy Lab, build the `.npy` on the server (or copy it privately); without it,
`/api/policy/cities` says the data is missing and the tab shows that message.

**Limits:** it shows what changed when the measure began, not proof that the
measure caused it. Anything else that changed at the same time (other policies, new stations,
a fire season) is mixed in, and WAQI's city values come from whichever stations report. It needs
two years of history with weather, so it cannot judge measures in the first months of the data or
in cities without weather readings.

## Files

```
aerocast-backend/
  app.py                 the whole API
  llm.py                 AI chatbot client (Groq or the Claude API)
  mailer.py              contact form email (Brevo)
  db.py                  database layer: prediction_logs, air_quality_records, contact_messages,
                           league_readings and forecast_log tables
  forecast_data.py       WAQI daily data loading and feature building for the 3-day forecast
  build_weather_summary.py  builds data/weather_relationships.json for the Dashboard's weather section
  waqi_history.py        Data & models charts, report card and CSV export (WAQI daily history)
  build_dashboard_history.py  builds data/waqi_monthly.csv.gz from the cleaned daily data
  planet_pulse.py        Planet Pulse globe: /api/pulse/timelapse and /api/pulse/live (background refresh)
  build_planet_pulse.py  builds data/planet_pulse.json (weekly AQI per city, 2015-2026) from the archive
  air_league.py          Air League: /api/league/seasons, /table, /today; records the live season
  build_air_league.py    builds data/air_league.json (monthly and yearly seasons, expected AQI)
  forecast_trust.py      forecast chances (range80, quantiles), reliability, live forecast record
  build_forecast_trust.py  builds the calibration, reliability and evaluation JSON from 2026 test data
  policy_lab.py          Policy Lab: /api/policy/cities and /api/policy/evaluate
  build_policy_data.py   builds data/policy_daily.npy (git-ignored) and data/policy_index.json
  build_policy_validation.py  checks the Policy Lab on known lockdowns and random periods
  load_dataset_to_db.py  optional one-off loader for the processed-records table
  requirements.txt
  .env.example             copy to .env
  .gitignore               keeps .env, the venv and aerocast.db out of git
  data/
    global_air_quality_cleaned.csv  the models' training dataset (Kaggle); also behind the
                                     Dashboard's model sections (correlation, CO and PM10 scaling)
    waqi_monthly.csv.gz     WAQI daily history by city and month: the Data & models charts, report card, CSV export
    waqi_monthly_meta.json  its period, months with no data, and totals
    full_results.json      model comparison, selected model and feature importance (source of truth)
    models_comparison.json  regenerated from the same run as the models (matches full_results.json)
    feature_importance.json  the selected model's permutation importance (same as in full_results.json)
    feature_ranges.json     min/max/percentiles per feature, used by app.py's /api/predict
                             validation and by the front end's predict form
    experiments_results.json  results of the Experiments notebook (not used by the API)
    forecast_results.json   forecast experiment results and deployment settings
    forecast_city_means.json  long-run mean AQI per city, a forecast model input
    weather_relationships.json  weather vs pollution summaries for the Dashboard
    planet_pulse.json       Planet Pulse time-lapse: weekly AQI per city, coordinates, gaps, events
    air_league.json         Air League seasons (2023 to Nov 2026) and expected AQI for the live season
    forecast_calibration.json  forecast error quantiles per horizon and level (the chances)
    forecast_reliability.json  forecast accuracy per city on 2026 test data (the Reliability Map)
    forecast_trust_eval.json   how well the chances and ranges held up on held-out weeks
    policy_index.json       Policy Lab city list, measures and coverage
    policy_validation.json  Policy Lab validation: lockdowns and random no-measure periods
    policy_daily.npy        Policy Lab daily values (git-ignored: a copy of WAQI data; build it on the server)
    pulse_live_cache.json   Planet Pulse live readings cache (git-ignored, rebuilt automatically)
    waqi_daily/             WAQI historical daily CSVs (git-ignored; only needed to retrain)
    waqi_daily_archive/     WAQI daily CSVs for 2015-2026 (git-ignored; only needed to rebuild Planet Pulse)
    waqi_meta/              WAQI's city list with coordinates (git-ignored; same)
    raw/                    original datasets: Kaggle global_air_quality_2014_2025.csv, and
                             air_quality_health_dataset.csv (inspected, not used: synthetic)
  models/
    model_lr.joblib  model_dt.joblib  model_rf.joblib  model_gb.joblib (selected, ~14 MB)
    scaler_standard.joblib  scaler_minmax.joblib   fitted on the training split; not used at prediction time
    forecast_rf_h1.joblib  forecast_rf_h2.joblib  forecast_rf_h3.joblib   3-day forecast, ~11 MB each
  tuning/                  hyperparameter tuning comparison (python -m tuning.run_tuning)
  requirements-tuning.txt  extra packages for it (optuna, openpyxl, matplotlib, psutil)
  results/tuning/          its comparison table, trial logs, charts and checkpoints
  notebooks/
    AeroCast_Model_Training.ipynb   tunes Gradient Boosting, trains and compares the four models, exports them
    AeroCast_Tuning_Comparison.ipynb  presents the tuning comparison (reads results/tuning/)
    AeroCast_Experiments.ipynb      tuning, scaling, imbalance and background-variable experiments (executed)
    AeroCast_Forecast.ipynb         3-day forecast: data prep, tuning, model comparison, findings (executed)
```
