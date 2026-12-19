# Trained artifacts

Rebuild with `python ml_forecast.py` (24-hour tank level) and
`python -c "import ml_forecast; ml_forecast.train_demand()"` (7-day demand).
The API retrains automatically if a file is missing.

Both are trained on the 120-day simulated history in `backend/aquatwin.db`, exported for
reference as `data/aquatwin-readings-120d.csv.gz`.

## Measured on a held-out window (last 5 days, 24 h purge gap)

| model | metric | model | baseline |
| --- | --- | --- | --- |
| 24 h tank level (all horizons 5 min – 24 h) | MAE | **2.23 %** | — |
| 24 h tank level | R² | **0.569** | — |
| 24 h tank level, 24 h ahead | MAE | **3.38 %** | 4.59 % (persistence) |
| 7-day demand | MAE | **1,036 L/day** | 5,250 L/day (7-day average) |

The baseline is what the twin would say without a model — "the level stays where it is", or
"next week looks like this week's average" — so the improvement is measured, not asserted.
