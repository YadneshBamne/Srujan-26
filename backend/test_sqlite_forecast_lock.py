"""Forecast readers must not be blocked by the simulator's write transaction."""
import os
import tempfile
import unittest
from unittest.mock import patch

import db
from ml_forecast import load_wide


class ForecastConcurrencyTest(unittest.TestCase):
    def test_forecast_reads_committed_snapshot_during_write(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, 'test.db')
            writer = db.sqlite_connect(path)
            try:
                self.assertEqual(writer.execute('PRAGMA journal_mode').fetchone()[0], 'wal')
                self.assertEqual(writer.execute('PRAGMA busy_timeout').fetchone()[0], 30000)
                writer.execute('CREATE TABLE readings (ts TEXT, sensor_id TEXT, value REAL)')
                writer.execute("INSERT INTO readings VALUES ('2026-12-18T00:00:00', 'L1', 75)")
                writer.commit()
                writer.execute('BEGIN IMMEDIATE')
                writer.execute("UPDATE readings SET value=50 WHERE sensor_id='L1'")
                # Both explicit training paths and production inference use WAL connections.
                self.assertEqual(load_wide(path).iloc[-1]['L1'], 75)
                with patch.dict(os.environ, {'DATABASE_URL': 'sqlite:///' + path}):
                    self.assertEqual(load_wide().iloc[-1]['L1'], 75)
                writer.commit()
                self.assertEqual(load_wide(path).iloc[-1]['L1'], 50)
            finally:
                writer.close()


if __name__ == '__main__':
    unittest.main()
