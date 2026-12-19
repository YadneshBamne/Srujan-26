"""Campus water network (PRD §7, CONTRACT.md). Change the twin's layout here and only here."""
from datetime import datetime, timedelta

SEED = 42
DT_MIN = 5                                   # one tick = 5 simulated minutes
START = datetime(2026, 11, 18)               # history start
HISTORY_DAYS = 120
LIVE_START = START + timedelta(days=HISTORY_DAYS)
HISTORY_TICKS = HISTORY_DAYS * 24 * 60 // DT_MIN

P_SOURCE = 3.0                               # bar at the pump
K_TRUNK, K_ZONE, K_SERVICE = 2.5e-6, 6e-6, 2e-5   # pressure drop = k * Q^2, bar per (L/min)^2
FILL_FACTOR = 3.0                            # tank inlet rate = 3x the building's mean demand
TANK_HOURS = 12                              # tank holds 12 h of mean demand
FLOAT_CLOSE, FLOAT_OPEN = 95.0, 80.0         # float valve hysteresis, % level

# Hourly demand shape (00:00..23:00). Normalised to mean 1 below, so only the shape matters.
# Night values are low but never zero: hostels and canteens really use water at night.
# A campus never drops to zero: night use is a real baseline (toilets, cooling, a tap left running),
# peaks are broad enough to be a school day rather than a spike, and the evening has its own shoulder.
SHAPES = {
    "residential": [.40, .35, .32, .32, .38, .65, 1.25, 1.75, 1.85, 1.50, 1.10, .95, .90, .85, .80, .85, 1.00, 1.40, 1.90, 2.10, 2.05, 1.70, 1.10, .60],
    "academic":    [.12, .10, .10, .10, .10, .12, .30, .80, 1.50, 1.95, 2.10, 2.10, 2.00, 2.00, 1.90, 1.70, 1.35, .85, .45, .25, .20, .16, .14, .12],
    "canteen":     [.08, .06, .05, .05, .06, .20, .70, 1.60, 1.85, 1.15, .70, 1.15, 2.35, 2.20, 1.25, .75, .70, .95, 1.80, 2.15, 1.70, .90, .35, .15],
    "workshop":    [.10, .08, .08, .08, .08, .10, .25, .65, 1.35, 1.85, 2.10, 2.15, 1.95, 1.30, 1.60, 2.05, 1.90, 1.40, .80, .40, .25, .18, .14, .12],
}
for _k, _v in SHAPES.items():
    _m = sum(_v) / 24
    SHAPES[_k] = [x / _m for x in _v]
WEEKEND = {"residential": 1.1, "academic": 0.25, "canteen": 0.5, "workshop": 0.15}

# lpcd = litres per person per day. pos = (x, z) metres for the 3D world.
BUILDINGS = [
    dict(id="1", name="Hostel A",   type="residential", occupancy=300,  lpcd=135, zone="A", pos=(0, -25)),
    dict(id="2", name="Hostel B",   type="residential", occupancy=250,  lpcd=135, zone="A", pos=(20, -25)),
    dict(id="3", name="Canteen",    type="canteen",     occupancy=1000, lpcd=15,  zone="A", pos=(40, -25)),
    dict(id="4", name="Academic 1", type="academic",    occupancy=800,  lpcd=45,  zone="B", pos=(0, 25)),
    dict(id="5", name="Academic 2", type="academic",    occupancy=600,  lpcd=45,  zone="B", pos=(20, 25)),
    dict(id="6", name="Workshop",   type="workshop",    occupancy=200,  lpcd=50,  zone="B", pos=(40, 25)),
]
for _b in BUILDINGS:
    _b["mean_lpm"] = _b["occupancy"] * _b["lpcd"] / 1440
    _b["fill_lpm"] = FILL_FACTOR * _b["mean_lpm"]
    _b["tank_l"] = _b["mean_lpm"] * 60 * TANK_HOURS
    _b["valve"] = "V-" + _b["id"]
    _b["pipe"] = "S" + _b["id"]

ZONES = {
    "A": dict(valve="V-A", meter="Z1", pipe="ZA", pos=(-15, -25)),
    "B": dict(valve="V-B", meter="Z2", pipe="ZB", pos=(-15, 25)),
}
PUMP = dict(id="P1", pos=(-50, 0))
PUMP_CAP = 1.2 * sum(b["fill_lpm"] for b in BUILDINGS)   # never the bottleneck in clean data
MEAN_DEMAND = sum(b["mean_lpm"] for b in BUILDINGS)        # campus average use, L/min (supply limits are % of this)
# Without fair sharing, water reaches the buildings nearest the pump first (the "tail-end" problem).
SUPPLY_ORDER = sorted((b["id"] for b in BUILDINGS),
                      key=lambda i: (abs(BUILDINGS[int(i) - 1]["pos"][0] - PUMP["pos"][0]), i))

PIPES = {"T1": dict(name="Trunk", upstream="P1")}
PIPES.update({z["pipe"]: dict(name=f"Zone {k}", upstream=z["valve"]) for k, z in ZONES.items()})
PIPES.update({b["pipe"]: dict(name=f"{b['name']} service", upstream=b["valve"]) for b in BUILDINGS})
VALVES = [z["valve"] for z in ZONES.values()] + [b["valve"] for b in BUILDINGS]

SENSORS = [dict(id="M0", type="flow", unit="L/min", node="Main meter", building=None, zone=None),
           dict(id="PR_M0", type="pressure", unit="bar", node="Main meter", building=None, zone=None)]
for _k, _z in ZONES.items():
    SENSORS += [dict(id=_z["meter"], type="flow", unit="L/min", node=f"Zone {_k} meter", building=None, zone=_k),
                dict(id="PR_" + _z["meter"], type="pressure", unit="bar", node=f"Zone {_k} meter", building=None, zone=_k)]
for _b in BUILDINGS:
    _i, _n, _z = _b["id"], _b["name"], _b["zone"]
    SENSORS += [dict(id="B" + _i, type="flow", unit="L/min", node=f"{_n} inlet", building=_i, zone=_z),
                dict(id="C" + _i, type="flow", unit="L/min", node=f"{_n} consumption", building=_i, zone=_z),
                dict(id="L" + _i, type="level", unit="%", node=f"{_n} tank", building=_i, zone=_z),
                dict(id="PR_B" + _i, type="pressure", unit="bar", node=f"{_n} inlet", building=_i, zone=_z)]
SENSOR_BY_ID = {s["id"]: s for s in SENSORS}


def layout():
    """Everything the frontend needs to draw the network (GET /api/network)."""
    return dict(buildings=BUILDINGS, zones=ZONES, pump=PUMP, pipes=PIPES, valves=VALVES,
                sensors=SENSORS, dt_min=DT_MIN, live_start=LIVE_START.isoformat())
