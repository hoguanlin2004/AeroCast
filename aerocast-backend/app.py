"""AeroCast Flask API. Setup and the list of endpoints are in README.md."""

import json
import os
import re
import time
from pathlib import Path

import joblib
import pandas as pd
import requests
from flask import Flask, jsonify, request
from flask_cors import CORS

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

# Imported after load_dotenv() so they pick up the settings in .env.
import db
import forecast_data as fd
import llm
import mailer
import planet_pulse
import air_league
import forecast_trust
import policy_lab
import waqi_history

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
MODELS_DIR = BASE_DIR / "models"
CLEANED_CSV_PATH = DATA_DIR / "global_air_quality_cleaned.csv"

WAQI_TOKEN = os.environ.get("WAQI_TOKEN", "").strip()
# Comma-separated origins allowed to call the API (CORS).
FRONTEND_ORIGINS = [
    o.strip().rstrip("/")
    for o in os.environ.get("FRONTEND_ORIGIN", "http://localhost:5500,http://127.0.0.1:5500").split(",")
    if o.strip()
]
# Keep debug off when deployed: it exposes an interactive console on errors.
DEBUG = os.environ.get("FLASK_DEBUG", "0").strip().lower() in ("1", "true", "yes")

# Must match the column order the models were trained on.
CORE_FEATURES = ["pm25", "pm10", "no", "no2", "nox", "nh3", "co", "so2", "o3", "wind_speed", "humidity"]

NICE_NAMES = {
    "pm25": "PM2.5", "pm10": "PM10", "no": "NO", "no2": "NO2", "nox": "NOx",
    "nh3": "NH3", "co": "CO", "so2": "SO2", "o3": "O3",
    "wind_speed": "Wind speed", "humidity": "Humidity",
}

MODEL_LABELS = {"lr": "Linear Regression", "dt": "Decision Tree", "rf": "Random Forest", "gb": "Gradient Boosting"}
MODEL_KEYS = tuple(MODEL_LABELS)

# CSV column -> short key, for the columns used here.
CSV_COLUMNS = {
    "Country": "country", "City": "city", "Date_parsed": "date", "Year": "year",
    "AQI": "AQI", "PM2.5 (ug/m3)": "PM2.5", "PM10 (ug/m3)": "PM10", "NO (ug/m3)": "NO",
    "NO2 (ug/m3)": "NO2", "NOx (ppb)": "NOx", "NH3 (ug/m3)": "NH3", "CO (mg/m3)": "CO",
    "SO2 (ug/m3)": "SO2", "O3 (ug/m3)": "O3",
    "Wind_Speed (km/h)": "Wind speed", "Humidity (%)": "Humidity",
    "AQI_Bucket_standardised": "category",
}


def _load_json(name):
    with open(DATA_DIR / name) as f:
        return json.load(f)


models = {key: joblib.load(MODELS_DIR / f"model_{key}.joblib") for key in MODEL_KEYS}
full_results = _load_json("full_results.json")
feature_ranges = _load_json("feature_ranges.json")
BEST_MODEL_KEY = full_results.get("best_model", "gb")


def _load_cleaned_dataset():
    """Load the cleaned CSV and rebuild its date column.

    The raw Date column is day-first (1/<month>/<year>), but the CSV's Date_parsed column was
    parsed month-first, so the date is re-parsed here with dayfirst=True.
    """
    if not CLEANED_CSV_PATH.exists():
        return None
    columns = list(CSV_COLUMNS.keys()) + ["Date"]
    raw = pd.read_csv(CLEANED_CSV_PATH, usecols=columns)
    raw = raw.rename(columns=CSV_COLUMNS)
    raw["date"] = pd.to_datetime(raw["Date"], dayfirst=True)
    raw = raw.drop(columns=["Date"])
    return raw


def _compute_correlation(df):
    """Correlation of AQI against the model's 11 input features, over the whole dataset."""
    labels = ["AQI"] + [NICE_NAMES[k] for k in CORE_FEATURES]
    cols = ["AQI"] + [NICE_NAMES[k] for k in CORE_FEATURES]
    corr = df[cols].corr().round(2)
    matrix = corr.loc[labels, labels].values.tolist()
    return {"labels": labels, "matrix": matrix}


def _compute_normalised(df):
    """Monthly CO and PM10, min-max scaled to 0..1 so both fit on one axis."""
    monthly = df.groupby(df["date"].dt.to_period("M"))[["PM10", "CO"]].mean().sort_index()
    series, ranges = {}, {}
    for col, unit in (("PM10", "µg/m³"), ("CO", "mg/m³")):
        v = monthly[col]
        lo, hi = float(v.min()), float(v.max())
        span = hi - lo
        series[col] = [round(float((x - lo) / span), 3) if span else 0.0 for x in v]
        ranges[col] = {"min": round(lo, 2), "max": round(hi, 2), "unit": unit}
    return {"dates": [p.strftime("%Y-%m-01") for p in monthly.index], "series": series, "ranges": ranges,
            "source": "Kaggle dataset (the models' training data), all countries"}


dataset = _load_cleaned_dataset()
correlation_cache = _compute_correlation(dataset) if dataset is not None else None
normalised_cache = _compute_normalised(dataset) if dataset is not None else None

app = Flask(__name__)
CORS(app, origins="*" if "*" in FRONTEND_ORIGINS else FRONTEND_ORIGINS)

# If the database is unreachable the API still runs; predictions just aren't logged.
db.init_db()


def error(message, status=400):
    return jsonify({"error": message}), status


def _dataset_required():
    if dataset is None:
        return error(
            "The cleaned dataset (data/global_air_quality_cleaned.csv) isn't present, so this "
            "endpoint has nothing to compute from.", 501,
        )
    return None


@app.route("/api/predict", methods=["POST"])
def predict():
    body = request.get_json(silent=True) or {}

    values = {}
    for key in CORE_FEATURES:
        if key not in body or body[key] in (None, ""):
            return error(f"Missing value for {key}.")
        try:
            v = float(body[key])
        except (TypeError, ValueError):
            return error(f"{key} must be a number.")
        bounds = feature_ranges[key]
        if v < bounds["min"] or v > bounds["max"]:
            return error(f"{key} must be between {bounds['min']} and {bounds['max']}.")
        values[key] = v

    row = pd.DataFrame([values], columns=CORE_FEATURES)

    all_predictions = []
    for key in MODEL_KEYS:
        aqi = float(models[key].predict(row)[0])
        all_predictions.append({"model": MODEL_LABELS[key], "key": key, "aqi": round(max(0.0, aqi), 1)})

    requested = body.get("model", "best")
    chosen_key = BEST_MODEL_KEY if requested == "best" else requested
    chosen = next((p for p in all_predictions if p["key"] == chosen_key), None)
    if chosen is None:
        return error(f"Unknown model '{requested}'. Use best, lr, dt, rf or gb.")

    # Best effort: log_prediction never raises. The live simulator sends log: false.
    if body.get("log", True) is not False:
        db.log_prediction(
            values,
            {p["key"]: p["aqi"] for p in all_predictions},
            chosen_key, chosen["aqi"], _band(chosen["aqi"])[0],
        )

    result = {
        "selected": {"model": chosen["model"], "aqi": chosen["aqi"]},
        "all": all_predictions,
    }
    if body.get("explain"):
        result["explain"] = _explain(models[chosen_key], values, chosen["aqi"])
    return jsonify(result)


# Clean-air reference values for the simulator's "what's driving this" breakdown.
CLEAN_REFERENCE = {
    k: (feature_ranges[k]["p75"] if k == "wind_speed"
        else feature_ranges[k]["median"] if k == "humidity"
        else feature_ranges[k]["p25"])
    for k in CORE_FEATURES
}


def _explain(model, values, predicted):
    """Per-input effect on the prediction versus a clean-air reference (one at a time, not SHAP)."""
    rows = []
    for key in CORE_FEATURES:
        variant = dict(values)
        variant[key] = CLEAN_REFERENCE[key]
        rows.append(variant)
    preds = model.predict(pd.DataFrame(rows, columns=CORE_FEATURES))
    impacts = [
        {"key": key, "label": NICE_NAMES[key], "impact": round(float(predicted) - max(0.0, float(p)), 1),
         "reference": CLEAN_REFERENCE[key]}
        for key, p in zip(CORE_FEATURES, preds)
    ]
    return sorted(impacts, key=lambda x: abs(x["impact"]), reverse=True)


@app.route("/api/predictions/recent", methods=["GET"])
def predictions_recent():
    """Most recent logged predictions, newest first."""
    if not db._state["ready"]:
        return error("The prediction log database isn't available. See /api/health for details.", 501)
    try:
        limit = int(request.args.get("limit", 20))
    except ValueError:
        return error("limit must be a whole number.")
    rows = db.recent_predictions(limit)
    return jsonify({"count_returned": len(rows), "predictions": rows})


@app.route("/api/dashboard/models", methods=["GET"])
def dashboard_models():
    rows = [
        {"model": r["label"], "mae": r["mae"], "mse": r["mse"], "rmse": r["rmse"], "r2": r["r2"]}
        for r in full_results["results"]
    ]
    return jsonify(rows)


@app.route("/api/dashboard/importance", methods=["GET"])
def dashboard_importance():
    # Permutation importance from the training notebook (GB has no built-in importance).
    feats = sorted(
        [{"name": NICE_NAMES[f["name"]], "importance": round(float(f["importance"]), 4)}
         for f in full_results["feature_importance"]],
        key=lambda x: x["importance"], reverse=True,
    )
    return jsonify({"model": MODEL_LABELS[BEST_MODEL_KEY], "features": feats,
                    "method": full_results.get("feature_importance_method", "permutation")})


@app.route("/api/dashboard/normalised", methods=["GET"])
def dashboard_normalised():
    """Monthly CO and PM10 over the training data, scaled to 0..1. Ignores the Dashboard filters."""
    if normalised_cache is None:
        return _dataset_required()
    return jsonify(normalised_cache)


@app.route("/api/dashboard/correlation", methods=["GET"])
def dashboard_correlation():
    if correlation_cache is None:
        return _dataset_required()
    return jsonify(correlation_cache)


# Pre-computed weather vs air quality summaries (build_weather_summary.py).
WEATHER_SUMMARY_PATH = DATA_DIR / "weather_relationships.json"
weather_summary = json.loads(WEATHER_SUMMARY_PATH.read_text()) if WEATHER_SUMMARY_PATH.exists() else None


@app.route("/api/dashboard/weather", methods=["GET"])
def dashboard_weather():
    if weather_summary is None:
        return error("The weather summary hasn't been built yet. Run build_weather_summary.py.", 501)
    return jsonify(weather_summary)


_live_cache = {}
_LIVE_CACHE_TTL = 120  # seconds


def _waqi_fetch(path):
    now = time.time()
    cached = _live_cache.get(path)
    if cached and now - cached[0] < _LIVE_CACHE_TTL:
        return cached[1]

    try:
        res = requests.get(f"https://api.waqi.info/feed/{path}/", params={"token": WAQI_TOKEN}, timeout=8)
        res.raise_for_status()
        payload = res.json()
    except requests.RequestException:
        raise RuntimeError("Could not reach the WAQI service. Try again in a moment.")

    _live_cache[path] = (now, payload)
    return payload


def _live_reading(args):
    """Fetch and simplify the WAQI reading for ?city= or ?lat=&lng=."""
    if not WAQI_TOKEN:
        return None, error("Live data isn't configured yet. Set WAQI_TOKEN in your environment.", 501)

    lat, lng, city = args.get("lat"), args.get("lng"), args.get("city")
    if lat and lng:
        path = f"geo:{lat};{lng}"
    elif city:
        path = city.strip()
    else:
        return None, error("Pass either city, or lat and lng.")

    try:
        payload = _waqi_fetch(path)
    except RuntimeError as e:
        return None, error(str(e), 502)

    if payload.get("status") != "ok":
        msg = payload.get("data") or "No station found for that location."
        return None, error(str(msg), 404)

    d = payload["data"]
    name = d.get("city", {}).get("name", city or "Unknown location")
    try:
        aqi = round(float(d.get("aqi")))
    except (TypeError, ValueError, OverflowError):  # stations without a current reading report "-"
        return None, error(f"{name} has no current AQI reading. Try again later, or search for another station.", 404)
    iaqi_raw = d.get("iaqi", {})
    # Pressure isn't shown on the page, but the forecast model uses it.
    iaqi = {k: iaqi_raw[k]["v"] for k in ("pm25", "pm10", "o3", "no2", "so2", "co", "t", "h", "w", "p") if k in iaqi_raw}
    return {
        "city": name,
        "aqi": aqi,
        "dominant": d.get("dominentpol"),
        "time": d.get("time", {}).get("iso"),
        "iaqi": iaqi,
        # Station id, so the map and My places can refer to this exact station.
        "uid": d.get("idx"),
        "geo": d.get("city", {}).get("geo"),
    }, None


@app.route("/api/live", methods=["GET"])
def live():
    reading, err = _live_reading(request.args)
    return err if err is not None else jsonify(reading)


_map_cache = {}
_MAP_MAX_STATIONS = 1500


@app.route("/api/map", methods=["GET"])
def map_stations():
    if not WAQI_TOKEN:
        return error("Live data isn't configured yet. Set WAQI_TOKEN in your environment.", 501)
    try:
        south, west, north, east = (float(x) for x in (request.args.get("bounds") or "").split(","))
    except ValueError:
        return error("Pass bounds=south,west,north,east as four numbers.")
    # Clamp and round so small pans reuse the cached answer.
    south, north = sorted((max(-90.0, min(90.0, south)), max(-90.0, min(90.0, north))))
    west, east = max(-180.0, min(180.0, west)), max(-180.0, min(180.0, east))
    if east <= west:
        west, east = -180.0, 180.0
    key = ",".join(f"{v:.1f}" for v in (south, west, north, east))

    now = time.time()
    cached = _map_cache.get(key)
    if cached and now - cached[0] < _LIVE_CACHE_TTL:
        return jsonify(cached[1])
    try:
        res = requests.get(
            "https://api.waqi.info/map/bounds/",
            params={"latlng": key, "networks": "all", "token": WAQI_TOKEN},
            timeout=10,
        )
        res.raise_for_status()
        payload = res.json()
    except requests.RequestException:
        return error("Could not reach the WAQI service. Try again in a moment.", 502)
    if payload.get("status") != "ok":
        return error(str(payload.get("data") or "WAQI could not return stations for this area."), 502)

    stations = []
    for s in payload.get("data", []):
        try:
            aqi = float(s.get("aqi"))  # stations without a current reading report "-"
        except (TypeError, ValueError):
            continue
        st = s.get("station") or {}
        stations.append({
            "uid": s.get("uid"), "lat": s.get("lat"), "lng": s.get("lon"), "aqi": round(aqi),
            "name": st.get("name") or "Unnamed station", "time": st.get("time"),
        })
    stations = stations[:_MAP_MAX_STATIONS]
    result = {"stations": stations, "count": len(stations)}
    if len(_map_cache) > 500:  # keep memory bounded on a long-running server
        _map_cache.clear()
    _map_cache[key] = (now, result)
    return jsonify(result)


# Forecast models: notebooks/AeroCast_Forecast.ipynb, settings in data/forecast_results.json.

def _load_forecast():
    path = DATA_DIR / "forecast_results.json"
    if not path.exists():
        return None
    info = json.loads(path.read_text())
    key = info.get("deploy_key", "rf")
    label = info.get("deploy_model", "Random Forest")
    files = [MODELS_DIR / f"forecast_{key}_h{h}.joblib" for h in fd.HORIZONS]
    if not all(f.exists() for f in files):
        return None
    city_means = json.loads((DATA_DIR / "forecast_city_means.json").read_text())
    by_name = {}
    for k in city_means:
        by_name.setdefault(k.split("|", 1)[1].lower(), []).append(k)
    rows = [r for r in info["results"]
            if r["variant"] == f"{info['deploy_variant']} / {info['target_mode']}" and r["model"] == label]
    return {
        "models": {h: joblib.load(f) for h, f in zip(fd.HORIZONS, files)},
        "label": label,
        "target_mode": info["target_mode"],
        "city_means": city_means,
        "by_name": by_name,
        "typical_error": {r["horizon"]: r["mae"] for r in rows},
        "category_acc": {r["horizon"]: r["category_acc"] for r in rows},
        "test_period": info["test_period"],
    }


forecast = _load_forecast()

planet_pulse.init_app(app, data_dir=DATA_DIR, waqi_token=WAQI_TOKEN, forecast=forecast)
air_league.init_app(app, data_dir=DATA_DIR)
forecast_trust.init_app(app, data_dir=DATA_DIR, planet_pulse=planet_pulse)
policy_lab.init_app(app, data_dir=DATA_DIR)
waqi_history.init_app(app, data_dir=DATA_DIR)


def _match_forecast_city(*names):
    """Find the training city for a WAQI station name. Ambiguous names are skipped."""
    for name in names:
        if not name:
            continue
        parts = [p.strip().lower() for p in re.sub(r"\(.*?\)", "", name).split(",")]
        for part in parts:
            keys = forecast["by_name"].get(part, [])
            if len(keys) == 1:
                return keys[0]
    return None


@app.route("/api/forecast", methods=["GET"])
def forecast_endpoint():
    if forecast is None:
        return error("The forecast models aren't available. Run notebooks/AeroCast_Forecast.ipynb first.", 501)
    reading, err = _live_reading(request.args)
    if err is not None:
        return err
    # Ignore faulty sensors (e.g. CO stuck at 500), which would otherwise drive the forecast.
    iaqi = fd.plausible_iaqi(reading["iaqi"])
    ignored = sorted(k for k in reading["iaqi"] if k not in iaqi)
    if not any(isinstance(iaqi.get(k), (int, float)) for k in fd.POLLUTANTS):
        return error("This station doesn't report any pollutant readings, so there is nothing to forecast from.", 422)

    when = pd.Timestamp(reading["time"]) if reading.get("time") else pd.Timestamp.now()
    city_key = _match_forecast_city(reading["city"], request.args.get("city"))
    row = fd.live_feature_row(iaqi, when, forecast["city_means"].get(city_key))
    today_aqi = float(row["aqi"].iloc[0])

    days = []
    for h, model in forecast["models"].items():
        value = float(model.predict(row)[0]) + (today_aqi if forecast["target_mode"] == "change" else 0.0)
        value = min(500.0, max(0.0, value))
        days.append({
            "date": (when + pd.Timedelta(days=h)).strftime("%Y-%m-%d"),
            "days_ahead": h,
            "aqi": round(value, 1),
            "category": _band(round(value, 1))[0],
            "typical_error": forecast["typical_error"].get(h),
            # Calibrated ranges and quantiles (forecast_trust.py)
            **(forecast_trust.forecast_uncertainty(h, value) or {}),
        })

    return jsonify({
        "city": reading["city"],
        "matched_city": city_key.replace("|", ", ") if city_key else None,
        "based_on": {"aqi": round(today_aqi, 1), "time": reading.get("time")},
        "days": days,
        "model": forecast["label"],
        "ignored": ignored,
        "reliability": forecast_trust.reliability_for(city_key),
        "range_coverage": forecast_trust.checked_coverage(),
        "note": "Forecast from the current live reading, using a model trained on WAQI daily data "
                "for 2023-2025. typical_error is the model's average error on 2026 test data. "
                "'ignored' lists readings left out as faulty (physically implausible).",
    })


SUGGESTIONS = ["What causes poor air quality?", "What is PM2.5?", "Should I wear a mask?"]

AQI_BANDS = [
    (0, 50, "Good", "Air quality is satisfactory. Outdoor activity is fine for everyone.",
     "No special precautions needed."),
    (50, 100, "Moderate", "Acceptable for most people. Normal outdoor activity is fine.",
     "If you are unusually sensitive to air pollution, take it easier during long or hard outdoor exertion."),
    (100, 150, "Unhealthy for sensitive groups",
     "Most people can carry on, but cut back on long or intense exertion outdoors.",
     "Children, older adults, and people with heart or lung conditions should reduce prolonged or heavy outdoor exertion."),
    (150, 200, "Unhealthy",
     "Everyone may start to notice effects. Shorten outdoor exercise and take more breaks.",
     "Sensitive groups should avoid prolonged outdoor exertion and stay indoors where possible."),
    (200, 300, "Very unhealthy", "Avoid long or intense outdoor activity. Move exercise indoors.",
     "Sensitive groups should stay indoors and keep activity light."),
    (300, 500, "Hazardous", "Avoid all outdoor exertion and stay indoors as much as you can.",
     "Sensitive groups should stay indoors and avoid any exertion."),
]


def _band(aqi):
    v = int(max(0, aqi) + 0.5)   # the site shows whole numbers, so 200.3 counts as 200
    for lo, hi, name, outdoor, sensitive in AQI_BANDS:
        if v <= hi:
            return name, outdoor, sensitive
    return AQI_BANDS[-1][2:]


# Medical-advice questions (whole words only).
MEDICAL_RE = re.compile(
    r"\b(diagnos\w*|symptoms?|cough\w*|asthma\w*|medicines?|medications?|treat(s|ed|ing|ment|ments)?"
    r"|sick(ness)?|ill(ness|nesses)?|chest|breath(ing)? (problem|difficult)\w*)\b"
)

# Pollutant names with digits, so their numbers aren't read as AQI values.
POLLUTANT_NAME_RE = re.compile(r"\bpm\s?(2\.5|25|10)\b|\b(no|so)\s?2\b|\bnh\s?3\b|\bo3\b")


def _rule_based_chat(message, context):
    """Rule-based answers, used when the AI model is unavailable and for medical questions."""
    text = message.lower()

    if MEDICAL_RE.search(text):
        return ({
            "reply": "I can't diagnose conditions or give medical advice. I can explain what an AQI level "
                     "usually means and the precautions health agencies suggest.\n\nIf you feel unwell or "
                     "have trouble breathing, contact a health professional. For severe symptoms, call your "
                     "local emergency number.",
            "suggestions": SUGGESTIONS,
        })

    num = re.search(r"\b(\d{1,3})\b", POLLUTANT_NAME_RE.sub(" ", text))
    if num and re.search(r"aqi|mean|level|reading|index", text):
        n = min(500, int(num.group(1)))
        name, outdoor, sensitive = _band(n)
        return ({"reply": f'An AQI of {n} falls in the "{name}" category.\n\n{outdoor} {sensitive}',
                         "suggestions": SUGGESTIONS})

    if re.search(r"exercise|run|jog|workout|outdoor|walk|cycle|sport", text):
        if context.get("aqi") is not None:
            name, outdoor, sensitive = _band(context["aqi"])
            return ({
                "reply": f"The latest reading for {context.get('city')} is AQI {round(context['aqi'])} ({name})."
                         f"\n\n{outdoor} {sensitive}",
                "suggestions": SUGGESTIONS,
            })
        return ({
            "reply": 'I need a reading to answer that. Look up your city on the Live air quality page, or '
                     'tell me an AQI number, for example "Is AQI 120 okay for a run?"',
            "suggestions": SUGGESTIONS,
        })

    if re.search(r"cause|why|source|come from", text):
        return ({
            "reply": "Poor air quality mostly comes from burning fuel and dust. Common sources are vehicle "
                     "exhaust, factories and power plants, open burning and seasonal haze, construction dust, "
                     "and cooking or heating with solid fuels. Weather matters too: still, humid air traps "
                     "pollutants near the ground, while wind and rain clear them away.",
            "suggestions": ["What is PM2.5?", "What does AQI 180 mean?", "Should I wear a mask?"],
        })

    if re.search(r"pm ?2\.?5|particulate|particle", text):
        return ({
            "reply": "PM2.5 is airborne particles 2.5 micrometres or smaller, about 30 times thinner than a "
                     "human hair. They come from combustion and can travel deep into the lungs, which is why "
                     "PM2.5 is the pollutant that most often drives the AQI.",
            "suggestions": ["What causes poor air quality?", "What does AQI 180 mean?"],
        })

    if re.search(r"mask|n95|respirator", text):
        return ({
            "reply": "Health agencies generally suggest a well-fitted N95 or FFP2 respirator when AQI is in "
                     "the unhealthy range and you have to be outdoors. Ordinary cloth and surgical masks block "
                     "very little fine particulate matter. Staying indoors with windows closed is usually more "
                     "effective.",
            "suggestions": SUGGESTIONS,
        })

    if re.search(r"what is (the )?aqi|aqi stand|air quality index", text):
        return ({
            "reply": "The Air Quality Index (AQI) turns pollutant measurements into a single number from 0 to "
                     "500. Higher means more polluted. The number maps to six categories, from Good to "
                     "Hazardous, each with suggested precautions.",
            "suggestions": ["What does AQI 180 mean?", "What causes poor air quality?"],
        })

    return ({
        "reply": "I can explain what AQI levels mean, what pollutants like PM2.5 are, what causes poor air "
                 "quality, and what precautions are usually suggested. Try one of the questions below.",
        "suggestions": ["What does AQI 180 mean?", "Is it safe to exercise today?", "What causes poor air quality?"],
    })


def _client_id():
    """Client address for the per-visitor rate limit (kept in memory only)."""
    forwarded = request.headers.get("X-Forwarded-For", "")
    return (forwarded.split(",")[0].strip() or request.remote_addr or "unknown")


@app.route("/api/chat", methods=["POST"])
def chat():
    body = request.get_json(silent=True) or {}
    message = body.get("message")
    if not isinstance(message, str) or not message.strip():
        return error("message is required.")
    message = message.strip()[:llm.MAX_MESSAGE_CHARS]

    # Accept only simple values from the page's context.
    raw = body.get("context") if isinstance(body.get("context"), dict) else {}
    context = {}
    if isinstance(raw.get("aqi"), (int, float)) and not isinstance(raw.get("aqi"), bool):
        context["aqi"] = float(raw["aqi"])
        context["city"] = str(raw.get("city") or "")[:60]

    # Medical questions always get the fixed reply; the model isn't asked.
    if not MEDICAL_RE.search(message.lower()):
        reply = llm.ask(message, context, body.get("history"), _client_id(), AQI_BANDS)
        if reply:
            return jsonify({"reply": reply, "suggestions": SUGGESTIONS, "source": "llm"})

    payload = _rule_based_chat(message, context)
    payload["source"] = "rules"
    return jsonify(payload)


CONTACT_TOPICS = ["General feedback", "Report a bug", "Question about the data", "Feature idea", "Other"]
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[A-Za-z]{2,}$")
_contact_hits = {}  # visitor -> recent submission times
CONTACT_PER_HOUR = 5


def _clean_text(value, limit, multiline=False):
    text = str(value or "")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)  # control characters
    if not multiline:
        text = re.sub(r"[\r\n\t]+", " ", text)
    return text.strip()[:limit]


@app.route("/api/contact", methods=["POST"])
def contact():
    body = request.get_json(silent=True) or {}

    # Spam traps: a hidden honeypot field and a minimum time on the form.
    if str(body.get("website") or "").strip():
        return jsonify({"ok": True, "emailed": True})
    try:
        elapsed = float(body.get("elapsed_ms", 0))
    except (TypeError, ValueError):
        elapsed = 0
    if elapsed < 3000:
        return error("That was quick! Please take a moment to check your message, then send it again.")

    name = _clean_text(body.get("name"), 80)
    email = _clean_text(body.get("email"), 254)
    topic = _clean_text(body.get("topic"), 40)
    message = _clean_text(body.get("message"), 2000, multiline=True)
    rating = body.get("rating")
    if not name:
        return error("Please enter your name.")
    if not EMAIL_RE.match(email):
        return error("Please enter a valid email address, so we can reply.")
    if topic not in CONTACT_TOPICS:
        return error("Please choose a topic.")
    if len(message) < 10:
        return error("Please write a message of at least 10 characters.")
    if rating in (None, "", 0):
        rating = None
    else:
        try:
            rating = int(rating)
        except (TypeError, ValueError):
            return error("Rating must be from 1 to 5.")
        if not 1 <= rating <= 5:
            return error("Rating must be from 1 to 5.")
    if body.get("consent") is not True:
        return error("Please tick the box to agree that we can use your details to reply.")

    now = time.time()
    who = _client_id()
    hits = [t for t in _contact_hits.get(who, []) if now - t < 3600]
    if len(hits) >= CONTACT_PER_HOUR:
        return error("You've sent several messages in the last hour. Please try again later.", 429)
    hits.append(now)
    _contact_hits[who] = hits
    if len(_contact_hits) > 5000:
        _contact_hits.clear()

    # Save first so a mail failure can't lose the message.
    message_id = db.save_contact(name, email, topic, rating, message)
    emailed, mail_error = mailer.send(name, email, topic, rating, message, message_id)
    db.mark_contact_emailed(message_id, emailed, mail_error)
    if message_id is None and not emailed:
        return error("Sorry, your message couldn't be delivered right now. Please try again later.", 503)
    return jsonify({"ok": True, "emailed": emailed, "reference": message_id})


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({
        "status": "ok",
        "models_loaded": list(models.keys()),
        "waqi_configured": bool(WAQI_TOKEN),
        "forecast_loaded": forecast is not None,
        "planet_pulse": planet_pulse.status(),
        "air_league": air_league.status(),
        "policy_lab": policy_lab.status(),
        "air_quality_history": waqi_history.status(),
        "cleaned_csv_found": dataset is not None,
        "dataset_rows": None if dataset is None else int(len(dataset)),
        "database": db.db_status(),
        "chatbot": llm.status(),
        "contact_email": mailer.status(),
    })


@app.errorhandler(404)
def not_found(_e):
    return error("Not found.", 404)


@app.errorhandler(500)
def server_error(_e):
    return error("Something went wrong on the server.", 500)


if __name__ == "__main__":
    app.run(debug=DEBUG, port=5000)
