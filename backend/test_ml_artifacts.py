"""Smoke-test shipped models on fixture readings, without training or a database."""
import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd

import ml_forecast as ml


class ShippedModelsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        index = pd.date_range('2026-11-01', periods=14 * 288, freq='5min')
        cls.wide = pd.DataFrame({
            f'{sensor}{b}': (75 + 10 * np.sin(np.arange(len(index)) / 50)
                            if sensor == 'L' else np.full(len(index), 12.0))
            for b in range(1, 7) for sensor in ['L', 'B', 'C']
        }, index=index)

    def test_tank_artifact_predicts(self):
        result = ml.forecast_24h(wide=self.wide)
        self.assertEqual(len(result['buildings']), 6)
        for building in result['buildings']:
            self.assertEqual(len(building['series']), 48)
            self.assertTrue(all(0 <= p['level_pct'] <= 100 for p in building['series']))

    def test_demand_artifact_predicts(self):
        with patch.object(ml, 'load_wide', return_value=self.wide):
            result = ml.demand_7d()
        self.assertEqual(len(result['buildings']), 6)
        self.assertEqual(len(result['total']), 7)
        self.assertTrue(all(np.isfinite(p['litres']) and p['litres'] >= 0 for p in result['total']))


if __name__ == '__main__':
    unittest.main()
