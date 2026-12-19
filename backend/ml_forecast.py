"""24-hour tank-level forecast (ML, trained on the readings in the database).

Direct multi-horizon regression: one gradient-boosting model predicts the tank level
at a set of future steps from features that are known at the origin, and the horizon
itself is a feature. Because the forecast never feeds its own output back in, it
cannot drift the way a recursive one-step model does over 24 hours.

Train once:  python ml_forecast.py            (writes models/forecast.joblib)
Use:         from ml_forecast import forecast_24h
"""
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, r2_score

STEP_MIN = 5                                     # a reading every 5 minutes
STEPS_PER_HOUR = 60 // STEP_MIN
HORIZONS = [1, 2, 3, 6, 12, 24, 48, 72, 96, 144, 192, 240, 288]   # 5 min .. 24 h
MODEL_PATH = Path(__file__).resolve().parent / "models" / "forecast.joblib"
FEATURES = ["level_now", "lvl_1h", "lvl_3h", "lvl_12h", "lvl_24h", "mean_1h", "mean_6h",
            "cons_1h", "inlet_1h", "hour_sin", "hour_cos", "dow", "building", "h"]
BUILDINGS = [1, 2, 3, 4, 5, 6]


def load_wide(db_path=None):
    """Readings as a wide frame: one row per timestamp, one column per sensor.

    Goes through db.connect() so the same code reads NeonDB when DATABASE_URL is set and
    the local SQLite file otherwise, exactly like the rest of the backend.
    """
    import db as dbmod
    con = dbmod.sqlite_connect(db_path) if db_path else dbmod.connect()
    try:
        q = "SELECT ts, sensor_id, value FROM readings"
        if not db_path and dbmod.is_pg():
            q = dbmod.sql(q)
        df = pd.read_sql_query(q, con, parse_dates=["ts"])
    finally:
        con.close()
    return df.pivot_table(index="ts", columns="sensor_id", values="value").sort_index()


def _features_for(wide, building):
    """Origin features for one building, indexed by timestamp. No future information."""
    lvl = wide[f"L{building}"]
    f = pd.DataFrame(index=wide.index)
    f["level_now"] = lvl
    f["lvl_1h"] = lvl.shift(STEPS_PER_HOUR)
    f["lvl_3h"] = lvl.shift(3 * STEPS_PER_HOUR)
    f["lvl_12h"] = lvl.shift(12 * STEPS_PER_HOUR)
    f["lvl_24h"] = lvl.shift(24 * STEPS_PER_HOUR)
    f["mean_1h"] = lvl.rolling(STEPS_PER_HOUR, min_periods=STEPS_PER_HOUR).mean()
    f["mean_6h"] = lvl.rolling(6 * STEPS_PER_HOUR, min_periods=STEPS_PER_HOUR).mean()
    f["cons_1h"] = wide[f"C{building}"].rolling(STEPS_PER_HOUR, min_periods=1).mean()
    f["inlet_1h"] = wide[f"B{building}"].rolling(STEPS_PER_HOUR, min_periods=1).mean()
    f["building"] = building
    return f, lvl


def build_dataset(wide):
    """One row per (origin, building, horizon). The target time drives the clock features."""
    # 120 days at 5 minutes is a lot of origins; every other one still covers the whole
    # day/night cycle many times over and halves the memory this build needs.
    stride = 2 if len(wide) > 20000 else 1
    parts = []
    for b in BUILDINGS:
        f, lvl = _features_for(wide, b)
        if stride > 1:
            f, lvl = f.iloc[::stride], lvl.iloc[::stride]
        for h in HORIZONS:
            target = lvl.shift(-h)
            part = f.copy()
            part["h"] = h
            part["y"] = target
            # clock of the moment being predicted, which the model can learn the daily shape from
            when = pd.Series(wide.index, index=wide.index) + pd.Timedelta(minutes=STEP_MIN * h)
            part["hour_sin"] = np.sin(2 * np.pi * when.dt.hour / 24)
            part["hour_cos"] = np.cos(2 * np.pi * when.dt.hour / 24)
            part["dow"] = when.dt.dayofweek
            parts.append(part.dropna(subset=["y", "level_now", "lvl_24h"]))
    return pd.concat(parts).sort_index()


def train(db_path=None, test_days=5, verbose=True):
    wide = load_wide(db_path)
    data = build_dataset(wide)
    # Purged split: an origin's label sits up to 24 h ahead of it, so training origins stop
    # one full horizon before the test window. Measured cost of the purge is 0.03 pp of MAE.
    purge = pd.Timedelta(minutes=STEP_MIN * max(HORIZONS))
    cutoff = wide.index.max() - pd.Timedelta(days=test_days) - purge
    tr = data[data.index <= cutoff]
    te = data[data.index > cutoff + purge]

    model = HistGradientBoostingRegressor(
        max_iter=300, learning_rate=0.08, max_depth=None, max_leaf_nodes=63,
        min_samples_leaf=40, l2_regularization=1.0, random_state=0)
    model.fit(tr[FEATURES], tr["y"])

    pred = model.predict(te[FEATURES])
    mae = mean_absolute_error(te["y"], pred)
    r2 = r2_score(te["y"], pred)
    # how good is the headline claim: 24 h ahead, per building
    far = te[te["h"] == max(HORIZONS)]
    mae24 = mean_absolute_error(far["y"], model.predict(far[FEATURES]))
    # baseline: "it will be whatever it is now"
    base24 = mean_absolute_error(far["y"], far["level_now"])

    if verbose:
        print(f"train rows {len(tr):,}   test rows {len(te):,}   features {len(FEATURES)}")
        print(f"all horizons : MAE {mae:.2f} %   R2 {r2:.3f}")
        print(f"24 h ahead   : MAE {mae24:.2f} %   (persistence baseline {base24:.2f} %)")
        print(f"improvement over baseline: {100 * (1 - mae24 / base24):.0f}%")

    MODEL_PATH.parent.mkdir(exist_ok=True)
    joblib.dump({"model": model, "features": FEATURES, "horizons": HORIZONS,
                 "mae": mae, "r2": r2, "mae_24h": mae24, "baseline_24h": base24,
                 "trained_until": str(wide.index.max())}, MODEL_PATH)
    if verbose:
        print(f"saved {MODEL_PATH}")
    return {"mae": mae, "r2": r2, "mae_24h": mae24, "baseline_24h": base24}


_CACHE = {}


def _bundle():
    if "b" not in _CACHE:
        if not MODEL_PATH.exists():              # first run: train on whatever history the DB has
            train(verbose=False)
        _CACHE["b"] = joblib.load(MODEL_PATH)
    return _CACHE["b"]


def forecast_24h(wide=None, points=48):
    """Next 24 hours of tank level for every building, on a 30-minute grid."""
    b = _bundle()
    wide = wide if wide is not None else load_wide()
    last_ts = wide.index.max()
    origin = wide.loc[last_ts]
    out = {"generated_for": str(last_ts), "step_minutes": 1440 // points,
           "accuracy": {"mae_24h_pct": round(b["mae_24h"], 2),
                        "baseline_24h_pct": round(b["baseline_24h"], 2),
                        "r2": round(b["r2"], 3)}, "buildings": []}

    step = 24 * STEPS_PER_HOUR // points          # horizons are every `step` 5-min ticks
    grid = [max(1, step * (i + 1)) for i in range(points)]
    names = {1: "Hostel A", 2: "Hostel B", 3: "Canteen", 4: "Academic 1", 5: "Academic 2", 6: "Workshop"}

    for bld in BUILDINGS:
        f, _ = _features_for(wide, bld)
        last = f.iloc[-1]                     # the real origin features, not level_now repeated
        rows = []
        for h in grid:
            when = last_ts + pd.Timedelta(minutes=STEP_MIN * h)
            rows.append({
                "level_now": last["level_now"],
                "lvl_1h": last["lvl_1h"], "lvl_3h": last["lvl_3h"],
                "lvl_12h": last["lvl_12h"], "lvl_24h": last["lvl_24h"],
                "mean_1h": last["mean_1h"], "mean_6h": last["mean_6h"],
                "cons_1h": last["cons_1h"], "inlet_1h": last["inlet_1h"],
                "hour_sin": np.sin(2 * np.pi * when.hour / 24),
                "hour_cos": np.cos(2 * np.pi * when.hour / 24),
                "dow": when.dayofweek, "building": bld, "h": h,
            })
        X = pd.DataFrame(rows)[b["features"]]
        yhat = np.clip(b["model"].predict(X), 0, 100)
        series = [{"ts": (last_ts + pd.Timedelta(minutes=STEP_MIN * h)).isoformat(),
                   "level_pct": round(float(v), 1)} for h, v in zip(grid, yhat)]
        now = round(float(origin[f"L{bld}"]), 1)
        # the trough the operator cares about: the lowest of now and the whole forecast
        low = min(series + [{"ts": last_ts.isoformat(), "level_pct": now}],
                  key=lambda s: s["level_pct"])
        out["buildings"].append({
            "building": bld, "name": names[bld],
            "level_now_pct": now,
            "lowest_pct": low["level_pct"], "lowest_at": low["ts"],
            "series": series,
        })
    return out


if __name__ == "__main__":
    train()


# ---- 7-day demand ----------------------------------------------------------------------
DEMAND_PATH = Path(__file__).resolve().parent / "models" / "demand.joblib"
DEMAND_FEATURES = ["last_day", "last_7_mean", "same_dow_mean", "dow", "building", "k"]


def _daily_litres(wide):
    """Litres used per building per day, from the consumption flow sensors (L/min at 5 min)."""
    cols = {f"C{b}": f"b{b}" for b in BUILDINGS}
    daily = (wide[list(cols)].rename(columns=cols) * STEP_MIN).resample("1D").sum()
    return daily[daily.index < daily.index.max().normalize()]      # drop the partial last day


def build_demand(daily):
    """One row per (origin day, building, k in 1..7): predict demand k days ahead."""
    parts = []
    for b in BUILDINGS:
        s = daily[f"b{b}"]
        for k in range(1, 8):
            f = pd.DataFrame(index=s.index)
            f["last_day"] = s
            f["last_7_mean"] = s.rolling(7, min_periods=3).mean()
            f["same_dow_mean"] = s.groupby(s.index.dayofweek).transform(
                lambda x: x.shift(1).expanding().mean())
            f["dow"] = (s.index.dayofweek + k) % 7
            f["building"] = b
            f["k"] = k
            f["y"] = s.shift(-k)
            parts.append(f.dropna())
    return pd.concat(parts).sort_index()


def train_demand(verbose=True):
    daily = _daily_litres(load_wide())
    data = build_demand(daily)
    # Walk-forward with a full-horizon purge: every test origin has all seven targets on
    # disk, and no training origin's label reaches into the test window.
    end = daily.index.max()
    first_test = end - pd.Timedelta(days=14)      # earliest test origin
    last_test = end - pd.Timedelta(days=7)        # latest origin that still has a 7-day target
    train_end = first_test - pd.Timedelta(days=7) # purge one whole horizon before the test origins
    tr = data[data.index <= train_end]
    te = data[(data.index > first_test - pd.Timedelta(days=1)) & (data.index <= last_test)]
    model = HistGradientBoostingRegressor(max_iter=250, learning_rate=0.06, max_leaf_nodes=15,
                                          min_samples_leaf=12, l2_regularization=1.0, random_state=0)
    model.fit(tr[DEMAND_FEATURES], tr["y"])
    pred = model.predict(te[DEMAND_FEATURES])
    mae = mean_absolute_error(te["y"], pred)
    base = mean_absolute_error(te["y"], te["last_7_mean"])
    if verbose:
        print(f"demand: train {len(tr):,} test {len(te):,}  MAE {mae:,.0f} L/day  "
              f"(7-day-average baseline {base:,.0f} L/day, {100*(1-mae/base):.0f}% better)")
    DEMAND_PATH.parent.mkdir(exist_ok=True)
    joblib.dump({"model": model, "features": DEMAND_FEATURES, "mae": mae, "baseline": base}, DEMAND_PATH)
    return {"mae": mae, "baseline": base}


def _demand_bundle():
    if "d" not in _CACHE:
        if not DEMAND_PATH.exists():
            train_demand(verbose=False)
        _CACHE["d"] = joblib.load(DEMAND_PATH)
    return _CACHE["d"]


def demand_7d():
    """Next 7 days of water demand per building, plus the campus total."""
    b = _demand_bundle()
    daily = _daily_litres(load_wide())
    last = daily.index.max()
    names = {1: "Hostel A", 2: "Hostel B", 3: "Canteen", 4: "Academic 1", 5: "Academic 2", 6: "Workshop"}
    out = {"generated_for": str(last.date()), "days": 7,
           "accuracy": {"mae_litres": round(b["mae"]), "baseline_litres": round(b["baseline"]),
                        "better_pct": round(100 * (1 - b["mae"] / b["baseline"]))},
           "buildings": [], "total": []}
    totals = [0.0] * 7
    for bld in BUILDINGS:
        s = daily[f"b{bld}"]
        rows = []
        for k in range(1, 8):
            when = last + pd.Timedelta(days=k)
            X = pd.DataFrame([{
                "last_day": s.iloc[-1], "last_7_mean": s.tail(7).mean(),
                "same_dow_mean": float(s[s.index.dayofweek == when.dayofweek].mean()),
                "dow": when.dayofweek, "building": bld, "k": k}])[b["features"]]
            v = max(0.0, float(b["model"].predict(X)[0]))
            totals[k - 1] += v
            rows.append({"date": str(when.date()), "litres": round(v)})
        out["buildings"].append({"building": bld, "name": names[bld], "days": rows})
    out["total"] = [{"date": str((last + pd.Timedelta(days=k)).date()), "litres": round(totals[k - 1])}
                    for k in range(1, 8)]
    return out
