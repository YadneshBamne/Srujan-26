"""Forecast seasonality and intermittent automatic tank refilling."""
from datetime import timedelta
import unittest

import network as N
from simulator import Simulator
from insights import Insights


class RefillingPhysics(unittest.TestCase):
    def test_canteen_and_workshop_resume_refilling_when_tanks_draw_down(self):
        sim = Simulator(start=N.LIVE_START)
        for b in N.BUILDINGS:
            sim.level[b['id']] = .95 * b['tank_l']
            sim.float_open[b['id']] = False
        idle, filling = set(), set()
        for _ in range(3 * 24 * 60 // N.DT_MIN):
            sim.step()
            for i in ('3', '6'):
                if sim.truth['inflow'][i] > 0: filling.add(i)
                else: idle.add(i)
        self.assertEqual(idle, {'3', '6'})
        self.assertEqual(filling, {'3', '6'})


class ForecastTests(unittest.TestCase):
    def history(self, zero=False):
        ins = Insights()
        # Monday-Friday differ in the observations; the model must retain that
        # information rather than copying one weekday curve to all five days.
        for k in range(30 * 24):
            h = N.START + timedelta(hours=k)
            value = 0 if zero else (12 + h.weekday() * 5) * (2 if 8 <= h.hour <= 17 else .4)
            ins.hourly['1'].append((h, value))
        return ins

    def test_weekday_profiles_are_distinct_and_deterministic(self):
        ins = self.history()
        forecast = ins.forecast('1')
        self.assertEqual(forecast, ins.forecast('1'))
        noon = {p['ts'][:10]: p['value'] for p in forecast['hourly'] if 'T12:' in p['ts']}
        self.assertGreater(len(set(noon.values())), 4)
        for p in forecast['hourly']:
            self.assertLessEqual(p['lo'], p['value'])
            self.assertLessEqual(p['value'], p['hi'])
            self.assertGreaterEqual(p['value'], 0)

    def test_seven_complete_windows_include_midday_start(self):
        ins = self.history()
        # End training at 13:00 so forecast starts mid-day, not at midnight.
        ins.hourly['1'] = ins.hourly['1'][:-10]
        f = ins.forecast('1')
        self.assertEqual(len(f['hourly']), 168)
        self.assertEqual(len(f['daily']), 7)
        self.assertEqual(f['daily'][0]['start'], f['hourly'][0]['ts'])
        for i, day in enumerate(f['daily']):
            self.assertEqual(day['litres'], round(sum(p['value'] for p in f['hourly'][i * 24:(i + 1) * 24]) * 60))

    def test_zero_use_is_not_replaced_by_invented_variation(self):
        f = self.history(zero=True).forecast('1')
        self.assertTrue(all(p['value'] == 0 for p in f['hourly']))
        self.assertIsNone(f['change_pct'])
        self.assertIsNone(f['mape_daily_pct'])

    def test_new_matching_history_changes_prediction(self):
        ins = self.history()
        before = ins.forecast('1')['next_7d_litres']
        last = ins.hourly['1'][-1][0]
        for i in range(24): ins.hourly['1'].append((last + timedelta(hours=i + 1), 80))
        self.assertNotEqual(ins.forecast('1')['next_7d_litres'], before)


if __name__ == '__main__': unittest.main()
