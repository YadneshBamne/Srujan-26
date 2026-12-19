"""Write the sensor history the ML models are trained on to one wide CSV.

Usage:  python export_data.py [out_path]

One row per 5-minute tick, one column per sensor, plus the timestamp — the same shape
`ml_forecast.load_wide()` builds, so the file can be read back without the database:

    import pandas as pd
    df = pd.read_csv("data/aquatwin-readings-120d.csv.gz", parse_dates=["ts"]).set_index("ts")

The history is produced by `seed.py` from the physics simulator in `simulator.py` with a
fixed random seed, so re-running seed.py reproduces exactly this file.
"""
import gzip
import io
import sys
from pathlib import Path

import db

DEFAULT_OUT = Path(__file__).resolve().parent.parent / "data" / "aquatwin-readings-120d.csv.gz"


def export(out_path=DEFAULT_OUT):
    con = db.connect()
    try:
        cur = con.cursor()
        cur.execute("SELECT ts, sensor_id, value FROM readings ORDER BY ts")
        rows = cur.fetchall()
    finally:
        con.close()
    cols = sorted({r[1] for r in rows})
    wide = {}
    for ts, sensor, value in rows:
        wide.setdefault(ts, {})[sensor] = value
    buf = io.StringIO()
    buf.write("ts," + ",".join(cols) + "\n")
    for ts in sorted(wide):
        buf.write(ts + "," + ",".join(f"{wide[ts].get(c, 0):.3f}" for c in cols) + "\n")
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(out_path, "wb", compresslevel=6) as f:
        f.write(buf.getvalue().encode())
    print(f"wrote {len(wide):,} ticks x {len(cols)} sensors to {out_path} "
          f"({out_path.stat().st_size / 1e6:.2f} MB gz)")
    return out_path


if __name__ == "__main__":
    export(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_OUT)
