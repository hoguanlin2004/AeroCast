# AeroCast

Source code for the final-year project **"Development of a Machine Learning-Based Air Quality
Monitoring and Prediction System for Global Communities"** (Asia Pacific University).

AeroCast predicts the Air Quality Index (AQI) from pollutant readings with four compared machine
learning models, forecasts AQI up to three days ahead from live WAQI readings, and shows air quality
around the world on a website: live readings and a map, saved places with alerts, a dashboard with
the Planet Pulse globe, the Air League and the Policy Lab, and the AeroBot assistant.

## Folders

```
aerocast/
  aerocast-backend/    Flask API, trained models, data files, notebooks and build scripts
  aerocast-frontend/   the website (HTML, CSS and JavaScript)
  start-aerocast.bat   starts the backend and the website together on Windows
```

Each part has its own README with the details. `aerocast-backend/README.md` covers set-up, every
API endpoint, the data, the models and how each data file is built. `aerocast-frontend/README.md`
covers the pages and how they use the API.

## Download

To run AeroCast, download `AeroCast.zip` from the
[Releases page](https://github.com/hoguanlin2004/AeroCast/releases) and unzip it. It holds the whole
project.

The code shown on GitHub doesn't run by itself, and neither do the "Source code" files that GitHub
adds to each release. The large model and data files are only in `AeroCast.zip`, because GitHub's
website limits the size of uploads:

- `model_rf.joblib`, `model_gb.joblib`, `forecast_rf_h1.joblib`, `forecast_rf_h2.joblib` and
  `forecast_rf_h3.joblib` in `aerocast-backend/models/`
- `global_air_quality_cleaned.csv` in `aerocast-backend/data/`
- `global_air_quality_2014_2025.csv` in `aerocast-backend/data/raw/` (only for the notebooks and the
  tuning)

## Running it on Windows

You need Python 3.12 (developed with 3.12.9) and an internet connection, because the live data
and the page libraries load online. If Python 3.12 is not installed, its last Windows installer
(3.12.10) is at https://www.python.org/downloads/release/python-31210/.

Double-click `start-aerocast.bat`:

- The first time, it offers to set up the backend's Python environment. It creates
  `aerocast-backend\venv` with Python 3.12 and installs the libraries in `requirements.txt`, which
  downloads about 90 MB, uses about 400 MB of disk space and takes a few minutes. If it says the
  folder's path is too long, move the `aerocast` folder to a shorter path, such as `C:\aerocast`,
  and run it again.
- It then starts the backend on port 5000 and the website on port 5500, and opens
  http://127.0.0.1:5500/ once the backend has loaded its models and data.

To set up the environment by hand instead, run these once in a terminal in this folder (use
`python` instead of `py -3.12` if that runs Python 3.12):

```
cd aerocast-backend
py -3.12 -m venv venv
venv\Scripts\python -m pip install -r requirements.txt
```

Live data needs a settings file with your own keys, which isn't in this repository because keys are
private. In `aerocast-backend`, run `copy .env.example .env`, open `.env` in a text editor, fill in
the keys you want to use and restart the backend. Start with `WAQI_TOKEN`; the others are optional.

| Setting in `.env` | Needed for | Where to get it |
|---|---|---|
| `WAQI_TOKEN` | Live readings, the map, the forecast, the live globe and today's Air League matches | Free: https://aqicn.org/data-platform/token |
| `GROQ_API_KEY` | AeroBot's AI answers. Without it, AeroBot answers from its built-in rules | Free: https://console.groq.com |
| `BREVO_API_KEY` and `CONTACT_FROM` | Emails from the contact form. Without them, messages are only saved in the local database | https://www.brevo.com |

To start the two parts by hand instead, run `venv\Scripts\python app.py` in `aerocast-backend` and
`python -m http.server 5500` in `aerocast-frontend`, then open http://127.0.0.1:5500/.

## Files that are not included

These files are kept out of this repository because they are private, or because WAQI's terms do
not allow its data to be redistributed:

| File in `aerocast-backend/` | What it is | Without it |
|---|---|---|
| `.env` | The settings file with the API keys | Add your own keys, as described above |
| `aerocast.db` | The SQLite database of predictions, contact messages and live readings | The backend creates an empty one when it starts |
| `data/policy_daily.npy` | The Policy Lab's daily data | The Policy Lab tab says its data is missing |
| `data/waqi_daily/`, `data/waqi_daily_archive/` and `data/waqi_meta/` | WAQI's historical daily data (2015 to 2026) and its city list | The website still runs. They are only needed to retrain the forecast models and rebuild the data files |
| `data/pulse_live_cache.json` | The last Planet Pulse live readings | The backend collects new readings within a few minutes of starting, if it has a WAQI token |

To use the Policy Lab, download WAQI's daily files from https://aqicn.org/data-platform/covid19/
into `aerocast-backend/data/waqi_daily_archive/`, then run
`venv\Scripts\python build_policy_data.py` in `aerocast-backend`. The backend README describes this
and the other build scripts.

The Python environment (`aerocast-backend/venv/`) is not included, because a virtual environment
only works on the computer where it was created. `start-aerocast.bat` creates it on the first run.
