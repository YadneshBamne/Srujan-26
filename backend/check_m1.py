"""M1 done checks (PRD §18). Usage: python check_m1.py  -> prints PASS/FAIL per check, exits 1 on any failure."""
import os
import sys
import tempfile
from datetime import timedelta
from statistics import mean

os.environ["DATABASE_URL"] = ""                       # checks always use a throwaway SQLite file
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "check.db")

import db  # noqa: E402
import network as N  # noqa: E402
from seed import seed  # noqa: E402
from simulator import Simulator  # noqa: E402

failed = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")
    if not ok:
        failed.append(name)


# 1. seed speed + size
n, secs = seed(db.connect())
check("seed 30 days < 60 s", secs < 60 and n == N.HISTORY_TICKS * len(N.SENSORS), f"{n:,} rows in {secs:.1f}s")

# clean 30-day run, keeping readings and hidden truth
sim, R, T, TS = Simulator(), [], [], []
for _ in range(N.HISTORY_TICKS):
    ts, r = sim.step()
    TS.append(ts), R.append(r), T.append(sim.truth)


def avg(sid, pred):
    return mean(r[sid] for ts, r in zip(TS, R) if pred(ts))


# 2. realistic curves
wd = lambda ts: ts.weekday() < 5  # noqa: E731
morning = avg("C1", lambda t: wd(t) and 7 <= t.hour < 9)
afternoon = avg("C1", lambda t: wd(t) and 13 <= t.hour < 15)
night = avg("C1", lambda t: 2 <= t.hour < 4)
day = avg("C1", lambda t: 6 <= t.hour < 22)
check("hostel morning peak > 1.5x afternoon", morning > 1.5 * afternoon, f"{morning:.1f} vs {afternoon:.1f} L/min")
check("hostel night use low but non-zero", 0 < night < 0.3 * day, f"night {night:.1f}, day {day:.1f} L/min")
acad_wd = avg("C4", wd)
acad_we = avg("C4", lambda t: not wd(t))
check("academic weekends quieter (< 0.5x)", acad_we < 0.5 * acad_wd, f"{acad_we:.1f} vs {acad_wd:.1f} L/min")

# 3. tanks behave
check("no tank above 100%, no spill in clean data",
      all(v <= 100 for t in T for k, v in t["true"].items() if k.startswith("L"))
      and all(s == 0 for t in T for s in t["spill"].values()))
bad = [(ts, b["id"]) for ts, r in zip(TS, R) for b in N.BUILDINGS if r["L" + b["id"]] >= 98 and r["B" + b["id"]] > 0.5]
check("never level >= 98% with inlet flowing (no false overflow)", not bad, f"{len(bad)} ticks")
check("taps never run dry in clean data",
      all(abs(t["true"]["C" + i] - t["want"][i]) < 1e-9 for t in T for i in t["want"]))

# 4. water balance holds within 1% (meter noise only)
dt = N.DT_MIN
m0 = sum(r["M0"] for r in R)
zz = sum(r["Z1"] + r["Z2"] for r in R)
check("trunk balance M0 vs Z1+Z2 < 1%", abs(m0 - zz) / m0 < 0.01, f"{100 * (m0 - zz) / m0:+.3f}%")
for k, z in N.ZONES.items():
    zin = sum(r[z["meter"]] for r in R)
    bout = sum(r["B" + b["id"]] for r in R for b in N.BUILDINGS if b["zone"] == k)
    check(f"zone {k} balance < 1%", abs(zin - bout) / zin < 0.01, f"{100 * (zin - bout) / zin:+.3f}%")
for b in N.BUILDINGS:
    i = b["id"]
    vin = sum(r["B" + i] for r in R) * dt
    vout = sum(r["C" + i] for r in R) * dt
    dv = (R[-1]["L" + i] - R[0]["L" + i]) / 100 * b["tank_l"]
    check(f"building {i} balance B-C-dV < 1%", abs(vin - vout - dv) / vin < 0.01, f"{100 * (vin - vout - dv) / vin:+.3f}%")


# 5. every fault moves the right meters (twin runs: same seed, one with the fault)
def twin(at_hour, ticks, **fault):
    a, b = Simulator(), Simulator()
    when = N.LIVE_START + timedelta(hours=at_hour)
    a.run_until(when), b.run_until(when)
    b.inject(**fault)
    ra, rb, tb = [], [], []
    for _ in range(ticks):
        ra.append(a.step()[1]), rb.append(b.step()[1]), tb.append(b.truth)
    diff = lambda sid: mean((y[sid] or 0) - (x[sid] or 0) for x, y in zip(ra, rb))  # noqa: E731
    return diff, ra, rb, tb


d, _, _, truth = twin(10, 12, type="leak", target="ZA", magnitude=20)
check("leak on ZA: lost water is metered and zone A delivery falls",
      all(abs(t["true"]["Z1"] - sum(t["true"][f"B{i}"] for i in "123") - 20) < 1e-6 for t in truth)
      and all(t["inflow"][b["id"]] <= b["fill_lpm"] * (1 - 20 / sum(x["fill_lpm"] for x in N.BUILDINGS if x["zone"] == "A")) + 1e-6
              for t in truth for b in N.BUILDINGS if b["zone"] == "A")
      and all(abs(d(f"B{i}")) < .5 for i in "456"),
      f"B1-3 {[round(d(f'B{i}'), 2) for i in '123']}")
d, _, _, truth = twin(10, 12, type="leak", target="S2", magnitude=20)
check("leak on S2: meter includes loss, delivery reduced, stored water still serves use",
      all(abs(t["true"]["B2"] - t["inflow"]["2"] - 20) < 1e-6 for t in truth) and abs(d("C2")) < .5,
      f"B2 {d('B2'):+.1f}, C2 {d('C2'):+.2f}")
for pipe, sensor in (("T1", "PR_M0"), ("ZA", "PR_Z1")):
    d, *_ = twin(2, 6, type="burst", target=pipe)
    check(f"burst on {pipe}: {sensor} drops > 0.5 bar (even at night)", d(sensor) < -0.5, f"{d(sensor):+.2f} bar")
d, ra, rb, tb = twin(8, 72, type="overflow", target="3")
spilled = any(t["spill"]["3"] > 0 for t in tb)
flagged = any(r["L3"] >= 98 and r["B3"] > 0 for r in rb)
check("overflow on 3: tank spills and shows level >= 98% with inlet flowing", spilled and flagged)
d, *_ = twin(14, 12, type="tap_left_open", target="1", magnitude=8)
check("tap left open in 1: C1 +8", abs(d("C1") - 8) < 1, f"C1 {d('C1'):+.1f}")
d, ra, rb, _ = twin(8, 12, type="sensor_fault", target="B3", kind="flatline")
check("flatline B3: constant value", len({r["B3"] for r in rb}) == 1)
d, ra, rb, _ = twin(8, 12, type="sensor_fault", target="L2", kind="dropout")
check("dropout L2: value is null", all(r["L2"] is None for r in rb))
d, ra, rb, _ = twin(8, 24, type="sensor_fault", target="C1", kind="spike")
check("spike C1: some readings > 2x true", any(y["C1"] > 2 * x["C1"] > 0 for x, y in zip(ra, rb)))
d, ra, rb, _ = twin(6, 48, type="supply_cut", magnitude=0.9)
m_a, m_b = sum(r["M0"] for r in ra), sum(r["M0"] for r in rb)
check("supply cut 90%: main flow drops > 30%", m_b < 0.7 * m_a, f"{m_b:.0f} vs {m_a:.0f}")
s = Simulator()
s.run_until(N.LIVE_START + timedelta(hours=8))
s.set_valve("V-A", "CLOSED")
r = s.step()[1]
check("closing V-A shuts zone A (flow and pressure 0)",
      r["Z1"] == 0 and r["PR_Z1"] == 0 and all(r[f"B{i}"] == 0 for i in "123") and r["Z2"] > 0)

# 6. deterministic
a, b = Simulator(), Simulator()
check("same seed -> identical data", all(a.step()[1] == b.step()[1] for _ in range(2000)))

print(f"\n{'ALL PASS' if not failed else f'{len(failed)} FAILED: {failed}'}")
sys.exit(1 if failed else 0)
