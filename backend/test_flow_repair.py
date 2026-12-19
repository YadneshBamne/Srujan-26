"""Damage reduces delivery; repair releases owned isolation without a reload."""
import os
import tempfile
import unittest
from unittest.mock import patch

import network as N
from simulator import Simulator


class DamagePhysics(unittest.TestCase):
    def test_scoped_loss_and_conservation(self):
        for target in ('T1', 'ZA', 'S2'):
            healthy, broken = Simulator(), Simulator()
            broken.inject('leak', target, 20)
            healthy.step(); broken.step()
            affected = {'T1': '123456', 'ZA': '123', 'S2': '2'}[target]
            for b in N.BUILDINGS:
                i = b['id']
                if i in affected:
                    self.assertLess(broken.truth['inflow'][i], healthy.truth['inflow'][i])
                else:
                    self.assertAlmostEqual(broken.truth['inflow'][i], healthy.truth['inflow'][i])
                expected = .6 * b['tank_l'] + N.DT_MIN * (broken.truth['inflow'][i] - broken.truth['true']['C' + i] - broken.truth['spill'][i])
                self.assertAlmostEqual(broken.level[i], expected)
            t = broken.truth['true']
            self.assertAlmostEqual(t['M0'], t['Z1'] + t['Z2'] + broken.truth['leak']['T1'])

    def test_severe_damage_cuts_only_affected_zone(self):
        sim = Simulator()
        sim.inject('burst', 'ZA', 500)
        sim.step()
        self.assertTrue(all(sim.truth['inflow'][i] == 0 for i in '123'))
        self.assertTrue(all(sim.truth['inflow'][i] > 0 for i in '456'))


class RepairAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient
        from seed import seed
        import db
        import app as A
        cls.A = A
        cls.tmp = tempfile.TemporaryDirectory()
        cls.env = patch.dict(os.environ, DATABASE_URL='', SQLITE_PATH=cls.tmp.name + '/test.db')
        cls.env.start()
        seed(db.connect())
        cls.client = TestClient(A.app)
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        cls.A.twin.writer.idle.clear()
        cls.A.twin.writer.q.put(('rows', []))
        assert cls.A.twin.writer.idle.wait(5), 'writer did not drain'
        cls.env.stop(); cls.tmp.cleanup()

    def setUp(self):
        self.client.post('/api/reset')
        self.client.post('/api/sim', json={'paused': True})
        # A known requesting state makes delivery assertions independent of warmup.
        for b in N.BUILDINGS:
            self.A.twin.sim.level[b['id']] = .6 * b['tank_l']
            self.A.twin.sim.float_open[b['id']] = True
        self.A.twin.brain._forget_recent()
        self.A.twin.refresh_physics()

    def tick(self):
        twin = self.A.twin
        twin.last = twin.message(*twin.tick())

    def state(self):
        return self.client.get('/api/state').json()

    def test_repair_burst_immediate_while_paused(self):
        c = self.client
        f = c.post('/api/inject', json={'type': 'burst', 'target': 'ZA'}).json()
        self.assertEqual(self.state()['physical_readings']['B1'], 0)
        for _ in range(4): self.tick()
        self.assertEqual(self.state()['valves']['V-A'], 'CLOSED')
        before_time = self.A.twin.sim.t
        levels = dict(self.A.twin.sim.level)
        self.assertEqual(c.post(f"/api/faults/{f['id']}/clear").status_code, 200)
        state = self.state()
        self.assertEqual(state['valves']['V-A'], 'OPEN')
        self.assertGreater(state['physical_readings']['B1'], 0)
        self.assertFalse(state['faults'])
        self.assertFalse(any(a['location'] == 'ZA' and a['type'] == 'burst' for a in state['open_alerts']))
        self.assertEqual(before_time, self.A.twin.sim.t)
        self.assertEqual(levels, self.A.twin.sim.level)
        for _ in range(4): self.tick()
        self.assertEqual(self.state()['valves']['V-A'], 'OPEN')

    def test_manual_closure_survives_repair(self):
        c = self.client
        f = c.post('/api/inject', json={'type': 'burst', 'target': 'ZA'}).json()
        for _ in range(4): self.tick()
        c.post('/api/valves/V-A', json={'state': 'CLOSED'})
        c.post(f"/api/faults/{f['id']}/clear")
        self.assertEqual(self.state()['valves']['V-A'], 'CLOSED')

    def test_leak_clear_restores_delivery_without_detector(self):
        before = self.state()['physical_readings']['B2']
        f = self.client.post('/api/inject', json={'type': 'leak', 'target': 'S2', 'magnitude': 20}).json()
        self.assertLess(self.state()['physical_readings']['B2'], before)
        self.client.post(f"/api/faults/{f['id']}/clear")
        self.assertAlmostEqual(self.state()['physical_readings']['B2'], before)

    def test_trunk_repair_restores_auto_stopped_pump(self):
        self.client.post('/api/sim', json={'jump_to': '02:00'})
        f = self.client.post('/api/inject', json={'type': 'burst', 'target': 'T1'}).json()
        for _ in range(4): self.tick()
        self.assertFalse(self.A.twin.sim.pump_on)
        self.client.post(f"/api/faults/{f['id']}/clear")
        self.assertTrue(self.A.twin.sim.pump_on)

    def test_overlapping_faults_hold_isolation_until_all_repaired(self):
        c = self.client
        f = c.post('/api/inject', json={'type': 'burst', 'target': 'ZA'}).json()
        for _ in range(4): self.tick()
        other = c.post('/api/inject', json={'type': 'leak', 'target': 'S2', 'magnitude': 20}).json()
        c.post(f"/api/faults/{f['id']}/clear")
        self.assertEqual(self.state()['valves']['V-A'], 'CLOSED')
        c.post(f"/api/faults/{other['id']}/clear")
        self.assertEqual(self.state()['valves']['V-A'], 'OPEN')

    def test_expired_fault_restores_auto_closed_valve(self):
        self.client.post('/api/inject', json={'type': 'burst', 'target': 'ZA', 'duration_min': 20})
        for _ in range(4): self.tick()
        self.assertEqual(self.state()['valves']['V-A'], 'CLOSED')
        self.tick()
        self.assertFalse(self.state()['faults'])
        self.assertEqual(self.state()['valves']['V-A'], 'OPEN')

    def test_paused_manual_pump_refreshes_without_advancing_tanks(self):
        before_time = self.A.twin.sim.t
        levels = dict(self.A.twin.sim.level)
        self.client.post('/api/pump', json={'on': False})
        self.assertEqual(self.state()['pump'], 'OFF')
        self.assertEqual(self.state()['physical_readings']['M0'], 0)
        self.client.post('/api/pump', json={'on': True})
        self.assertEqual(self.state()['pump'], 'ON')
        self.assertGreater(self.state()['physical_readings']['M0'], 0)
        self.assertEqual(self.A.twin.sim.t, before_time)
        self.assertEqual(self.A.twin.sim.level, levels)

    def test_idle_tank_can_request_early_refill_without_teleporting_water(self):
        sim = self.A.twin.sim
        b = next(b for b in N.BUILDINGS if b['id'] == '6')
        sim.level['6'] = .9 * b['tank_l']; sim.float_open['6'] = False
        self.A.twin.refresh_physics()
        self.assertEqual(self.state()['inlets']['6'], 'tank_supply')
        self.assertEqual(self.state()['physical_readings']['B6'], 0)
        before, timestamp = sim.level['6'], sim.t
        self.assertEqual(self.client.post('/api/buildings/6/refill').status_code, 200)
        self.assertEqual(self.state()['inlets']['6'], 'refilling')
        self.assertGreater(self.state()['physical_readings']['B6'], 0)
        self.assertEqual(sim.level['6'], before)
        self.assertEqual(sim.t, timestamp)
        self.tick()
        self.assertGreater(sim.level['6'], before)
        sim.level['6'] = .95 * b['tank_l']
        self.assertEqual(self.client.post('/api/buildings/6/refill').status_code, 409)
        sim.level['6'] = .9 * b['tank_l']; sim.set_valve('V-6', 'CLOSED')
        self.assertEqual(self.client.post('/api/buildings/6/refill').status_code, 409)
        self.assertEqual(self.client.post('/api/buildings/unknown/refill').status_code, 404)

    def test_mark_fixed_repairs_source_and_reopens(self):
        self.client.post('/api/inject', json={'type': 'burst', 'target': 'ZA'})
        for _ in range(4): self.tick()
        alert = next(a for a in self.state()['open_alerts'] if a['type'] == 'burst' and a['location'] == 'ZA')
        self.assertEqual(self.client.post(f"/api/alerts/{alert['id']}/resolve").status_code, 200)
        self.assertFalse(self.state()['faults'])
        self.assertEqual(self.state()['valves']['V-A'], 'OPEN')


if __name__ == '__main__': unittest.main()
