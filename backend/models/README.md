Trained artifacts from `backend/ml_forecast.py`. Rebuild with `python ml_forecast.py`; the API retrains automatically if a file is missing.

Runtime: install `backend/requirements.txt`. These artifacts were trained with
scikit-learn **1.7.2**; loading them with a newer release is unsupported (1.9.1
fails with `No module named '_loss'`). Pandas is required for inference as well as
training. Restart the API after updating dependencies.

Smoke test (no database or retraining): from `backend/`, run
`OMP_NUM_THREADS=1 python -m unittest test_ml_artifacts -v`.

The dashboard's Forecast & actions tab displays these models first, followed by
the separately labelled usage-profile forecast. Model inputs come from persisted
readings, not the live WebSocket; the panel displays its readings timestamp.
