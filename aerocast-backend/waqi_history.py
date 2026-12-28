"""
Dashboard history endpoints (charts, report card and CSV export) on WAQI's daily city data,
summarised by month in data/waqi_monthly.csv.gz (see build_dashboard_history.py).

AQI is WAQI's daily AQI (US EPA scale); pollutant values are AQI sub-indices, not concentrations.
"""
import io
import json
import re
import unicodedata
from pathlib import Path

import numpy as np
import pandas as pd
from flask import Blueprint, Response, jsonify, request

COUNTRY_NAMES = {
    "AE": "United Arab Emirates", "AF": "Afghanistan", "AR": "Argentina", "AT": "Austria", "AU": "Australia",
    "BA": "Bosnia and Herzegovina", "BD": "Bangladesh", "BE": "Belgium", "BG": "Bulgaria", "BH": "Bahrain",
    "BO": "Bolivia", "BR": "Brazil", "CA": "Canada", "CH": "Switzerland", "CI": "Côte d'Ivoire", "CL": "Chile",
    "CN": "China", "CO": "Colombia", "CR": "Costa Rica", "CW": "Curaçao", "CY": "Cyprus", "CZ": "Czechia",
    "DE": "Germany", "DK": "Denmark", "DZ": "Algeria", "EC": "Ecuador", "EE": "Estonia", "ES": "Spain",
    "ET": "Ethiopia", "FI": "Finland", "FR": "France", "GB": "United Kingdom", "GE": "Georgia", "GH": "Ghana",
    "GN": "Guinea", "GR": "Greece", "GT": "Guatemala", "HK": "Hong Kong", "HR": "Croatia", "HU": "Hungary",
    "ID": "Indonesia", "IE": "Ireland", "IL": "Israel", "IN": "India", "IQ": "Iraq", "IR": "Iran",
    "IS": "Iceland", "IT": "Italy", "JO": "Jordan", "JP": "Japan", "KG": "Kyrgyzstan", "KR": "South Korea",
    "KW": "Kuwait", "KZ": "Kazakhstan", "LA": "Laos", "LK": "Sri Lanka", "LT": "Lithuania",
    "MK": "North Macedonia", "ML": "Mali", "MM": "Myanmar", "MN": "Mongolia", "MO": "Macao", "MX": "Mexico",
    "MY": "Malaysia", "NL": "Netherlands", "NO": "Norway", "NP": "Nepal", "NZ": "New Zealand", "PE": "Peru",
    "PH": "Philippines", "PK": "Pakistan", "PL": "Poland", "PR": "Puerto Rico", "PT": "Portugal",
    "RE": "Réunion", "RO": "Romania", "RS": "Serbia", "RU": "Russia", "SA": "Saudi Arabia", "SE": "Sweden",
    "SG": "Singapore", "SK": "Slovakia", "SV": "El Salvador", "TH": "Thailand", "TJ": "Tajikistan",
    "TM": "Turkmenistan", "TR": "Turkey", "TW": "Taiwan", "UA": "Ukraine", "UG": "Uganda",
    "US": "United States", "UZ": "Uzbekistan", "VN": "Vietnam", "XK": "Kosovo", "ZA": "South Africa",
}

# Name on the page -> (monthly mean column, its number of days)
MEASURES = {"AQI": ("aqi", "days"), "PM2.5": ("pm25", "pm25_days"), "PM10": ("pm10", "pm10_days"),
            "NO2": ("no2", "no2_days"), "SO2": ("so2", "so2_days"), "O3": ("o3", "o3_days"),
            "CO": ("co", "co_days")}
POLLUTANTS = ["PM2.5", "PM10", "NO2", "SO2", "O3", "CO"]
CATEGORY_LABELS = ["Good", "Moderate", "Unhealthy for sensitive groups", "Unhealthy", "Very unhealthy", "Hazardous"]
CATEGORY_COLUMNS = ["good", "moderate", "usg", "unhealthy", "very_unhealthy", "hazardous"]
TOP_COUNTRIES = 15  # countries shown in the pollutant chart
MAX_COMPARE = 5
MIN_TREND_MONTHS = 24  # shorter records show seasons, not a trend
MIN_YEAR_MONTHS = 10  # months a year needs before it is quoted on its own

SOURCE_LINE = ("World Air Quality Index project (aqicn.org) and the originating environmental agencies: daily city "
               "data summarised by month by AeroCast, with faulty sensor readings removed. WAQI states the data is "
               "not fully verified, and its terms do not allow redistributing the raw data.")

bp = Blueprint("waqi_history", __name__)
_cfg = {"data_dir": None}
_data = {"table": None, "meta": {}, "countries": [], "cities": {}, "months": None}


def init_app(app, *, data_dir):
    _cfg["data_dir"] = Path(data_dir)
    app.register_blueprint(bp)


def _load():
    if _data["table"] is None:
        path = _cfg["data_dir"] / "waqi_monthly.csv.gz"
        if not path.exists():
            return None
        t = pd.read_csv(path)
        code = t["city"].str.split("|", n=1).str[0]
        t["city_name"] = t["city"].str.split("|", n=1).str[1]
        t["country"] = code.map(COUNTRY_NAMES).fillna(code)
        t["date"] = pd.to_datetime(t["month"] + "-01")
        meta_path = _cfg["data_dir"] / "waqi_monthly_meta.json"
        _data.update(
            table=t,
            meta=json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {},
            countries=sorted(t["country"].unique().tolist(), key=_sort_key),
            cities={c: sorted(g.unique().tolist(), key=_sort_key) for c, g in t.groupby("country")["city_name"]},
            months=[t["month"].min(), t["month"].max()],
        )
    return _data["table"]


def _sort_key(name):
    """Sort key that ignores accents, so Côte d'Ivoire sorts with C."""
    return unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii").casefold()


def status():
    t = _load()
    return {"built": t is not None, "city_months": None if t is None else int(len(t)),
            "countries": len(_data["countries"])}


def _error(message, status_code=400):
    return jsonify({"error": message}), status_code


def _missing():
    return _error("The air-quality history hasn't been built yet. Run build_dashboard_history.py "
                  "(after build_policy_data.py).", 501)


def _parse_month(value, is_end):
    """'2020' or '2020-06' -> first day of that month (of the next month for an end bound)."""
    parts = str(value).strip().split("-")
    year = int(parts[0])
    month = int(parts[1]) if len(parts) > 1 and parts[1] else (12 if is_end else 1)
    if not 1 <= month <= 12:
        raise ValueError("month out of range")
    ts = pd.Timestamp(year=year, month=month, day=1)
    return ts + pd.offsets.MonthBegin(1) if is_end else ts


def _parse_filters(args):
    """Country, city and from/to range; unreadable values fall back to the whole period."""
    country = args.get("country") or ""
    city = (args.get("city") or "") if country else ""   # a city only makes sense inside a country
    first, last = _data["months"]
    try:
        start = _parse_month(args.get("from") or first, False)
        end = _parse_month(args.get("to") or last, True)
    except (ValueError, TypeError):
        start, end = _parse_month(first, False), _parse_month(last, True)
    return country, city, start, end


def _select(t, country, city, start, end):
    mask = (t["date"] >= start) & (t["date"] < end)
    if country:
        mask &= t["country"] == country
    if city:
        mask &= t["city_name"] == city
    return t[mask]


def _weighted(sub, measure, keys=None):
    """The average of every daily reading: monthly means weighted by their number of days."""
    col, days = MEASURES[measure]
    has = sub[col].notna()
    num = np.where(has, sub[col] * sub[days], 0.0)
    den = np.where(has, sub[days], 0)
    if keys is None:
        total = den.sum()
        return float(num.sum() / total) if total else None
    frame = sub[keys if isinstance(keys, list) else [keys]].copy()
    frame["num"], frame["den"] = num, den
    g = frame.groupby(keys)[["num", "den"]].sum()
    return g["num"] / g["den"].where(g["den"] > 0)


def _r(x, digits=1):
    return None if x is None or pd.isna(x) else round(float(x), digits)


def _month_axis(series_index):
    """Every month from the first to the last one with data, so months without data become gaps."""
    if not len(series_index):
        return pd.DatetimeIndex([])
    return pd.date_range(series_index.min(), series_index.max(), freq="MS")


def _unit(measure):
    return "" if measure == "AQI" else "sub-index"


def _place(country, city):
    return f"{city}, {country}" if city else (country or "All countries")


def _own_months(sub, start, end):
    """Months a place has data for within start..end, so comparisons use the same months."""
    if sub.empty:
        return start, end
    return sub["date"].min(), sub["date"].max() + pd.offsets.MonthBegin(1)


def _last_day(month_start):
    """The last day with data in a month: the month's end, or the archive's last day."""
    end = month_start + pd.offsets.MonthEnd(0)
    last = _data["meta"].get("last_day")
    return min(end, pd.Timestamp(last)) if last else end


@bp.route("/api/dashboard/filters", methods=["GET"])
def filters():
    if _load() is None:
        return _missing()
    first, last = _data["months"]
    return jsonify({
        "countries": _data["countries"],
        "cities": _data["cities"],
        "years": [int(first[:4]), int(last[:4])],
        "months": [first, last],
        "last_day": _data["meta"].get("last_day"),
        "missing_months": _data["meta"].get("missing_months", []),
        "source": "WAQI daily city data",
    })


@bp.route("/api/dashboard/summary", methods=["GET"])
def summary():
    t = _load()
    if t is None:
        return _missing()
    sub = _select(t, *_parse_filters(request.args))
    if sub.empty:
        return jsonify({"records": 0, "countries": 0, "cities": 0, "start": None, "end": None, "unit": "daily readings"})
    return jsonify({
        "records": int(sub["days"].sum()),
        "countries": int(sub["country"].nunique()),
        "cities": int(sub["city"].nunique()),
        "start": sub["date"].min().strftime("%Y-%m-%d"),
        "end": _last_day(sub["date"].max()).strftime("%Y-%m-%d"),
        "unit": "daily readings",
    })


@bp.route("/api/dashboard/trend", methods=["GET"])
def trend():
    t = _load()
    if t is None:
        return _missing()
    measure = request.args.get("measure", "AQI")
    if measure not in MEASURES:
        return _error(f"Unknown measure '{measure}'.")
    monthly = _weighted(_select(t, *_parse_filters(request.args)), measure, "date").dropna()
    axis = _month_axis(monthly.index)
    return jsonify({
        "measure": measure,
        "unit": _unit(measure),
        "dates": [d.strftime("%Y-%m-01") for d in axis],
        "values": [_r(monthly.get(d)) for d in axis],
    })


@bp.route("/api/dashboard/pollutants", methods=["GET"])
def pollutants():
    t = _load()
    if t is None:
        return _missing()
    country, city, start, end = _parse_filters(request.args)
    if country:
        start, end = _own_months(_select(t, country, city, start, end), start, end)
    period = _select(t, "", "", start, end)  # all countries, same months
    if country:
        groups = [country, "All countries"]
        slices = [period[period["country"] == country], period]
        if city:
            groups = [city] + groups
            slices = [period[(period["country"] == country) & (period["city_name"] == city)]] + slices
        series = {p: [_r(_weighted(s, p)) for s in slices] for p in POLLUTANTS}
        top = None
    else:
        ranked = _weighted(period, "AQI", "country").dropna().sort_values(ascending=False)
        groups = ranked.index[:TOP_COUNTRIES].tolist()
        chosen = period[period["country"].isin(groups)]
        series = {p: [_r(v) for v in _weighted(chosen, p, "country").reindex(groups)] for p in POLLUTANTS}
        top = {"shown": len(groups), "of": int(len(ranked))}
    return jsonify({"groups": groups, "series": series, "unit": "AQI sub-index", "top": top})


@bp.route("/api/dashboard/categories", methods=["GET"])
def categories():
    t = _load()
    if t is None:
        return _missing()
    sub = _select(t, *_parse_filters(request.args))
    counts = [int(sub[c].sum()) for c in CATEGORY_COLUMNS]
    total = sum(counts)
    return jsonify({
        "labels": CATEGORY_LABELS,
        "counts": counts,
        "percents": [round(100 * c / total, 1) if total else 0 for c in counts],
        "total": total,
        "unlabelled": 0,
        "unit": "days",
    })


@bp.route("/api/dashboard/compare", methods=["GET"])
def compare():
    """Monthly averages for several countries at once: ?countries=A,B,C&measure=AQI&from=&to="""
    t = _load()
    if t is None:
        return _missing()
    measure = request.args.get("measure", "AQI")
    if measure not in MEASURES:
        return _error(f"Unknown measure '{measure}'.")
    asked = list(dict.fromkeys(c.strip() for c in (request.args.get("countries") or "").split(",") if c.strip()))
    unknown = [c for c in asked if c not in _data["countries"]]
    if unknown:
        return _error(f"Unknown country: {unknown[0]}.")
    if not asked:
        return _error("Choose at least one country to compare.")
    if len(asked) > MAX_COMPARE:
        return _error(f"Choose at most {MAX_COMPARE} countries to compare.")
    _, _, start, end = _parse_filters(request.args)
    sub = _select(t, "", "", start, end)
    sub = sub[sub["country"].isin(asked)]
    if sub.empty:
        return jsonify({"measure": measure, "unit": _unit(measure), "dates": [], "series": {c: [] for c in asked}})
    table = _weighted(sub, measure, ["date", "country"]).dropna().unstack("country")
    axis = _month_axis(table.index)
    return jsonify({
        "measure": measure,
        "unit": _unit(measure),
        "dates": [d.strftime("%Y-%m-01") for d in axis],
        "series": {c: [_r(table[c].get(d)) if c in table else None for d in axis] for c in asked},
    })


def _export_columns(groups, sub):
    """Shared CSV columns: averages of every daily reading in each group, and category days."""
    out = pd.DataFrame({"city_days": sub.groupby(groups)["days"].sum()})
    out["aqi_mean"] = _weighted(sub, "AQI", groups).round(1)
    out["aqi_highest_day"] = sub.groupby(groups)["aqi_max"].max()
    for p in POLLUTANTS:
        out[f"{MEASURES[p][0]}_mean"] = _weighted(sub, p, groups).round(1)
    for c in CATEGORY_COLUMNS:
        out[f"{c}_days"] = sub.groupby(groups)[c].sum()
    return out


@bp.route("/api/dashboard/export", methods=["GET"])
def export():
    """CSV download of the current selection (monthly summaries only)."""
    t = _load()
    if t is None:
        return _missing()
    kind = request.args.get("kind", "monthly")
    country, city, start, end = _parse_filters(request.args)
    sub = _select(t, country, city, start, end)
    if sub.empty:
        return _error("No data for this selection.", 404)
    if kind == "monthly":
        out = _export_columns("month", sub)
        out.insert(0, "cities", sub.groupby("month")["city"].nunique())
        out = out.reset_index()
    elif kind == "cities":
        g = sub.groupby(["country", "city_name"])
        out = _export_columns(["country", "city_name"], sub)
        out.insert(0, "last_month", g["month"].max())
        out.insert(0, "first_month", g["month"].min())
        out.insert(0, "months", g["month"].count())
        out = out.reset_index().rename(columns={"city_name": "city"}).sort_values("aqi_mean", ascending=False)
    else:
        return _error("kind must be monthly or cities.")

    first_month, last_month = sub["month"].min(), sub["month"].max()
    buf = io.StringIO()
    buf.write(f"# AeroCast export: {_place(country, city)}, {first_month} to {last_month}. Averages of daily AQI "
              "readings (US EPA scale); the pollutant columns are AQI sub-indices, not concentrations.\n")
    buf.write(f"# Source: {SOURCE_LINE}\n")
    out.to_csv(buf, index=False)
    slug = re.sub(r"[^a-z0-9]+", "-", _place(country, city).lower()).strip("-")
    filename = f"aerocast_{kind}_{slug}_{first_month}_to_{last_month}.csv"
    return Response(buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@bp.route("/api/dashboard/report", methods=["GET"])
def report():
    """Data for the printable report card of the current selection."""
    t = _load()
    if t is None:
        return _missing()
    country, city, start, end = _parse_filters(request.args)
    sub = _select(t, country, city, start, end)
    if sub.empty:
        return _error("No data for this selection.", 404)
    start, end = _own_months(sub, start, end)   # compare over the months this place has data
    period_all = _select(t, "", "", start, end)
    sub = sub.assign(year=sub["date"].dt.year, calendar_month=sub["date"].dt.month)

    monthly = _weighted(sub, "AQI", "date").dropna()
    mean_aqi = _weighted(sub, "AQI")
    global_mean = _weighted(period_all, "AQI")

    # Trend: slope of the deseasonalised monthly AQI, in points per year (needs 2+ years).
    trend = {"slope_per_year": None, "direction": "not enough data (select 2 years or more)"}
    if len(monthly) >= MIN_TREND_MONTHS:
        anomaly = monthly - monthly.groupby(monthly.index.month).transform("mean")
        years = (monthly.index.year + (monthly.index.month - 1) / 12).to_numpy(dtype=float)
        slope = float(np.polyfit(years, anomaly.to_numpy(dtype=float), 1)[0])
        trend = {"slope_per_year": round(slope, 2),
                 "direction": "improving" if slope < -1 else "worsening" if slope > 1 else "stable"}
    months_per_year = sub.groupby("year")["month"].nunique()
    full_years = months_per_year[months_per_year >= MIN_YEAR_MONTHS].index
    yearly = _weighted(sub[sub["year"].isin(full_years)], "AQI", "year").dropna()
    if len(yearly) >= 2:
        trend["first_year"] = {"year": int(yearly.index[0]), "aqi": _r(yearly.iloc[0])}
        trend["last_year"] = {"year": int(yearly.index[-1]), "aqi": _r(yearly.iloc[-1])}

    # Rank: country among countries, or city among its country's cities (1 = cleanest).
    rank = None
    if city:
        peers = _weighted(_select(t, country, "", start, end), "AQI", "city_name").dropna().sort_values()
        rank = {"of": int(len(peers)), "position": int(list(peers.index).index(city)) + 1, "among": f"cities in {country}"}
    elif country:
        peers = _weighted(period_all, "AQI", "country").dropna().sort_values()
        rank = {"of": int(len(peers)), "position": int(list(peers.index).index(country)) + 1, "among": "countries"}

    ordered = monthly.sort_values()
    to_list = lambda s: [{"month": d.strftime("%Y-%m"), "aqi": _r(v)} for d, v in s.items()]  # noqa: E731
    seasonal = _weighted(sub, "AQI", "calendar_month")
    counts = [int(sub[c].sum()) for c in CATEGORY_COLUMNS]
    total = sum(counts)

    return jsonify({
        "place": _place(country, city),
        "level": "city" if city else "country" if country else "global",
        "period": [sub["month"].min(), sub["month"].max()],
        "records": int(sub["days"].sum()),
        "cities": int(sub["city"].nunique()),
        "countries": int(sub["country"].nunique()),
        "mean_aqi": _r(mean_aqi),
        "global_mean_aqi": _r(global_mean),
        "vs_global_pct": round((mean_aqi - global_mean) / global_mean * 100, 1) if global_mean else None,
        "trend": trend,
        "rank": rank,
        "worst_months": to_list(ordered[::-1][:3]),
        "best_months": to_list(ordered[:3]),
        "monthly": to_list(monthly),
        "seasonal": [_r(seasonal.get(m)) for m in range(1, 13)],
        "categories": {"labels": CATEGORY_LABELS, "counts": counts,
                       "percents": [round(100 * c / total, 1) if total else 0 for c in counts]},
        "pollutant_means": {p: _r(_weighted(sub, p)) for p in POLLUTANTS},
        "unit": "AQI sub-index",
        "source": SOURCE_LINE,
        "note": "The AQI is WAQI's daily AQI (the highest pollutant sub-index, US EPA scale, not capped) and the "
                "pollutant levels are AQI sub-indices, not concentrations. Months with no data are left out; the "
                "trend compares each month with that calendar month's usual level, so missing months don't bias it.",
    })
