# Training data

`aquatwin-readings-120d.csv.gz` is the sensor history both ML models are trained on:
120 days at 5-minute ticks, 30 sensors, **34,560 rows × 31 columns** (1,036,800 readings),
2.4 MB compressed.

It is the output of the physics simulator in `backend/simulator.py`, seeded by
`backend/seed.py` with a fixed random seed — not measured campus data. That is the honest
framing: the models learn the twin's behaviour, so every accuracy claim is published next to
a naive baseline (see `backend/models/README.md`).

## Shape

One row per tick, one column per sensor, timestamp first:

| column | meaning |
| --- | --- |
| `ts` | tick time, 5-minute grid, ISO 8601 |
| `M0` | main meter flow, L/min |
| `PR_M0` | main meter pressure, bar |
| `Z1`, `Z2` | zone meter flow, L/min |
| `PR_Z1`, `PR_Z2` | zone meter pressure, bar |
| `B1`–`B6` | building inlet flow, L/min |
| `C1`–`C6` | building consumption flow, L/min |
| `L1`–`L6` | building tank level, % |
| `PR_B1`–`PR_B6` | building inlet pressure, bar |

Buildings: 1 Hostel A, 2 Hostel B, 3 Canteen, 4 Academic 1, 5 Academic 2, 6 Workshop.

## Reading it

```python
import pandas as pd
df = pd.read_csv("data/aquatwin-readings-120d.csv.gz", parse_dates=["ts"]).set_index("ts")
df["C1"].resample("1h").mean()      # Hostel A use, hourly
```

`backend/ml_forecast.py` reads the same columns straight out of the `readings` table, so
training on this file and training on the database are the same computation.

## Rebuilding it

```bash
cd backend
python seed.py            # regenerate the 120-day history (deterministic, ~4 s)
python export_data.py     # rewrite this file
```
