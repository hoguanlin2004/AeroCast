"""
Database layer (SQLAlchemy): prediction logs, the cleaned dataset, contact messages, Air League
readings and the forecast log. Only contact messages hold personal data (name and email).

DATABASE_URL selects the database: SQLite (aerocast.db) by default, or MySQL. Errors are caught and
reported through db_status(), so a database problem never breaks the API.
"""
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import (Boolean, Column, DateTime, Date, Float, Integer, String, Text, create_engine, delete, desc,
                        func, inspect, select, text, update)
from sqlalchemy.orm import Session, declarative_base

BASE_DIR = Path(__file__).resolve().parent

FEATURES = ["pm25", "pm10", "no", "no2", "nox", "nh3", "co", "so2", "o3", "wind_speed", "humidity"]


def _database_url():
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        return f"sqlite:///{(BASE_DIR / 'aerocast.db').as_posix()}"
    # Some hosts give plain mysql:// URLs; SQLAlchemy needs the driver name.
    if url.startswith("mysql://"):
        url = "mysql+pymysql://" + url[len("mysql://"):]
    return url


DATABASE_URL = _database_url()
BACKEND = "mysql" if DATABASE_URL.startswith("mysql") else "sqlite" if DATABASE_URL.startswith("sqlite") else "other"

Base = declarative_base()


class PredictionLog(Base):
    __tablename__ = "prediction_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))
    pm25 = Column(Float, nullable=False)
    pm10 = Column(Float, nullable=False)
    no = Column(Float, nullable=False)
    no2 = Column(Float, nullable=False)
    nox = Column(Float, nullable=False)
    nh3 = Column(Float, nullable=False)
    co = Column(Float, nullable=False)
    so2 = Column(Float, nullable=False)
    o3 = Column(Float, nullable=False)
    wind_speed = Column(Float, nullable=False)
    humidity = Column(Float, nullable=False)
    lr_aqi = Column(Float, nullable=False)
    dt_aqi = Column(Float, nullable=False)
    rf_aqi = Column(Float, nullable=False)
    # Nullable: older rows have no Gradient Boosting prediction.
    gb_aqi = Column(Float, nullable=True)
    selected_model = Column(String(32), nullable=False)
    selected_aqi = Column(Float, nullable=False)
    category = Column(String(40), nullable=False)


class AirQualityRecord(Base):
    __tablename__ = "air_quality_records"

    id = Column(Integer, primary_key=True, autoincrement=True)
    country = Column(String(80), nullable=False, index=True)
    city = Column(String(80), nullable=False)
    record_date = Column(Date, nullable=False, index=True)
    year = Column(Integer, nullable=False)
    aqi = Column(Float, nullable=False)
    pm25 = Column(Float)
    pm10 = Column(Float)
    no = Column(Float)
    no2 = Column(Float)
    nox = Column(Float)
    nh3 = Column(Float)
    co = Column(Float)
    so2 = Column(Float)
    o3 = Column(Float)
    wind_speed = Column(Float)
    humidity = Column(Float)


class ContactMessage(Base):
    __tablename__ = "contact_messages"

    id = Column(Integer, primary_key=True, autoincrement=True)
    created_at = Column(DateTime, nullable=False, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))
    name = Column(String(80), nullable=False)
    email = Column(String(254), nullable=False)
    topic = Column(String(40), nullable=False)
    rating = Column(Integer)
    message = Column(Text, nullable=False)
    emailed = Column(Boolean, nullable=False, default=False)
    email_error = Column(String(255))


class LeagueReading(Base):
    """One live reading for the Air League's live season."""
    __tablename__ = "league_readings"

    city_key = Column(String(120), primary_key=True)        # e.g. "MY|Kuala Lumpur"
    observed_at = Column(DateTime, primary_key=True)  # station reading time, UTC
    local_date = Column(Date, nullable=False, index=True)  # local date in the city
    aqi = Column(Float, nullable=False)


LEAGUE_KEEP_DAYS = 70  # current and previous season


class ForecastLog(Base):
    """The latest forecast issued for a city before its target day began (one row per city and day)."""
    __tablename__ = "forecast_log"

    city_key = Column(String(120), primary_key=True)
    target_date = Column(Date, primary_key=True)  # local date being forecast
    predicted = Column(Float, nullable=False)
    issued_at = Column(DateTime, nullable=False)  # UTC

engine = create_engine(DATABASE_URL, pool_pre_ping=True, pool_recycle=280, future=True)

_state = {"ready": False, "error": None}


def init_db():
    """Create the tables if they don't exist yet. Never raises."""
    try:
        Base.metadata.create_all(engine)
        _add_missing_columns()
        _state.update(ready=True, error=None)
    except Exception as exc:  # noqa: BLE001
        _state.update(ready=False, error=f"{type(exc).__name__}: {exc}")
    return _state["ready"]


def _add_missing_columns():
    """Add gb_aqi to databases created before it existed (create_all() won't alter tables)."""
    cols = {c["name"] for c in inspect(engine).get_columns("prediction_logs")}
    if "gb_aqi" not in cols:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE prediction_logs ADD COLUMN gb_aqi FLOAT"))


def log_prediction(values, preds, selected_key, selected_aqi, category):
    """Store one prediction. Returns True on success, False on failure (never raises)."""
    if not _state["ready"]:
        return False
    try:
        with Session(engine) as session:
            session.add(PredictionLog(
                **{k: float(values[k]) for k in FEATURES},
                lr_aqi=preds["lr"], dt_aqi=preds["dt"], rf_aqi=preds["rf"], gb_aqi=preds.get("gb"),
                selected_model=selected_key, selected_aqi=float(selected_aqi), category=category,
            ))
            session.commit()
        return True
    except Exception as exc:  # noqa: BLE001
        _state["error"] = f"{type(exc).__name__}: {exc}"
        return False


def save_contact(name, email, topic, rating, message):
    """Store a contact message. Returns its id, or None (never raises) if the database is down."""
    if not _state["ready"]:
        return None
    try:
        with Session(engine) as session:
            row = ContactMessage(name=name, email=email, topic=topic, rating=rating, message=message)
            session.add(row)
            session.commit()
            return row.id
    except Exception as exc:  # noqa: BLE001
        _state["error"] = f"{type(exc).__name__}: {exc}"
        return None


def mark_contact_emailed(message_id, ok, error=None):
    if message_id is None or not _state["ready"]:
        return
    try:
        with Session(engine) as session:
            session.execute(update(ContactMessage).where(ContactMessage.id == message_id)
                            .values(emailed=bool(ok), email_error=(error or None) and str(error)[:255]))
            session.commit()
    except Exception as exc:  # noqa: BLE001
        _state["error"] = f"{type(exc).__name__}: {exc}"


def recent_predictions(limit=20):
    limit = max(1, min(int(limit), 100))
    with Session(engine) as session:
        rows = session.execute(select(PredictionLog).order_by(desc(PredictionLog.id)).limit(limit)).scalars().all()
        return [
            {
                "id": r.id,
                "created_at": r.created_at.isoformat() + "Z",
                "inputs": {k: getattr(r, k) for k in FEATURES},
                "predictions": {"lr": r.lr_aqi, "dt": r.dt_aqi, "rf": r.rf_aqi, "gb": r.gb_aqi},
                "selected_model": r.selected_model,
                "selected_aqi": r.selected_aqi,
                "category": r.category,
            }
            for r in rows
        ]


def save_league_readings(rows):
    """Store new Air League readings. Returns how many were new, or None if the database is down."""
    if not _state["ready"] or not rows:
        return None if not _state["ready"] else 0
    try:
        with Session(engine) as session:
            times = {r[1] for r in rows}
            existing = set(session.execute(
                select(LeagueReading.city_key, LeagueReading.observed_at).where(LeagueReading.observed_at.in_(times))
            ).all())
            new = [LeagueReading(city_key=k, observed_at=t, local_date=d, aqi=float(a))
                   for k, t, d, a in rows if (k, t) not in existing]
            session.add_all(new)
            cutoff = datetime.now(timezone.utc).date() - timedelta(days=LEAGUE_KEEP_DAYS)
            session.execute(delete(LeagueReading).where(LeagueReading.local_date < cutoff))
            session.commit()
            return len(new)
    except Exception as exc:  # noqa: BLE001
        _state["error"] = f"{type(exc).__name__}: {exc}"
        return None


def league_readings_since(first_day):
    """Air League readings from `first_day` (a date) on, as (city_key, local_date, aqi) tuples."""
    if not _state["ready"]:
        return []
    try:
        with Session(engine) as session:
            return [tuple(r) for r in session.execute(
                select(LeagueReading.city_key, LeagueReading.local_date, LeagueReading.aqi)
                .where(LeagueReading.local_date >= first_day)
            ).all()]
    except Exception as exc:  # noqa: BLE001
        _state["error"] = f"{type(exc).__name__}: {exc}"
        return []


def save_forecast_log(rows):
    """Store forecasts, keeping the newest per city and day. Returns rows written or None."""
    if not _state["ready"] or not rows:
        return None if not _state["ready"] else 0
    try:
        with Session(engine) as session:
            days = {r[1] for r in rows}
            existing = {(f.city_key, f.target_date): f for f in session.execute(
                select(ForecastLog).where(ForecastLog.target_date.in_(days))).scalars()}
            written = 0
            for key, day, predicted, issued in rows:
                old = existing.get((key, day))
                if old is None:
                    session.add(ForecastLog(city_key=key, target_date=day, predicted=float(predicted), issued_at=issued))
                    written += 1
                elif issued > old.issued_at:
                    old.predicted, old.issued_at = float(predicted), issued
                    written += 1
            cutoff = datetime.now(timezone.utc).date() - timedelta(days=LEAGUE_KEEP_DAYS)
            session.execute(delete(ForecastLog).where(ForecastLog.target_date < cutoff))
            session.commit()
            return written
    except Exception as exc:  # noqa: BLE001
        _state["error"] = f"{type(exc).__name__}: {exc}"
        return None


def forecast_log_since(first_day):
    """Logged forecasts for days from `first_day` on, as (city_key, target_date, predicted) tuples."""
    if not _state["ready"]:
        return []
    try:
        with Session(engine) as session:
            return [tuple(r) for r in session.execute(
                select(ForecastLog.city_key, ForecastLog.target_date, ForecastLog.predicted)
                .where(ForecastLog.target_date >= first_day)
            ).all()]
    except Exception as exc:  # noqa: BLE001
        _state["error"] = f"{type(exc).__name__}: {exc}"
        return []


def db_status():
    info = {"backend": BACKEND, "ready": _state["ready"], "error": _state["error"]}
    if _state["ready"]:
        try:
            with Session(engine) as session:
                info["prediction_logs"] = session.execute(select(func.count(PredictionLog.id))).scalar_one()
                info["air_quality_records"] = session.execute(select(func.count(AirQualityRecord.id))).scalar_one()
                info["contact_messages"] = session.execute(select(func.count(ContactMessage.id))).scalar_one()
                info["league_readings"] = session.execute(select(func.count()).select_from(LeagueReading)).scalar_one()
                info["forecast_log"] = session.execute(select(func.count()).select_from(ForecastLog)).scalar_one()
        except Exception as exc:  # noqa: BLE001
            info["error"] = f"{type(exc).__name__}: {exc}"
    return info
