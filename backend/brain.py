"""Brain (PRD §8.2–8.3): detectors D1–D7, alerts with litres/₹ lost, automatic response R1–R5.

Feed it one tick at a time: `new_alerts, new_actions = brain.observe(ts, readings)`.
It only sees meter readings (never the simulator's hidden truth). `control` is whatever can move valves:
the simulator now, a real gateway later.
"""
import re
from collections import defaultdict, deque
from statistics import mean, median

import network as N

TARIFF_PER_KL = 25.0        # ₹ per kL. Placeholder: check the real tariff (PRD A4)
MANUAL_RESPONSE_MIN = 240   # assumption: a person takes ~4 h to notice and isolate a fault (for "litres saved")
DT = N.DT_MIN
BLD = {b["id"]: b for b in N.BUILDINGS}
QUIET_TICKS = 6             # a condition must stay clear this long before its alert resolves
SEVERITY = dict(burst="critical", leak="high", overflow="high", tank_low="high",
                night_flow="medium", waste="low", sensor_fault="info")


def _segments():
    """Pipe segments for water balance: what goes in at `up` must come out at `down` (+ tank change)."""
    segs = {"T1": dict(name="Trunk main", up="M0", down=["Z1", "Z2"], pr="PR_M0", valve=None, tank=None)}
    for k, z in N.ZONES.items():
        segs[z["pipe"]] = dict(name=f"Zone {k} pipe", up=z["meter"], pr="PR_" + z["meter"], valve=z["valve"], tank=None,
                               down=["B" + b["id"] for b in N.BUILDINGS if b["zone"] == k])
    for b in N.BUILDINGS:
        segs[b["pipe"]] = dict(name=f"{b['name']} service pipe", up="B" + b["id"], down=["C" + b["id"]],
                               pr="PR_B" + b["id"], valve=b["valve"], tank=b["id"])
    for s in segs.values():
        s["sensors"] = [s["up"], *s["down"], s["pr"]] + (["L" + s["tank"]] if s["tank"] else [])
    return segs


SEGMENTS = _segments()


def place_name(loc):
    if loc in SEGMENTS:
        return SEGMENTS[loc]["name"]
    if loc in BLD:
        return BLD[loc]["name"]
    return N.SENSOR_BY_ID[loc]["node"] + f" ({loc})"


class Brain:
    def __init__(self, control=None):
        self.control = control
        self.hist = defaultdict(lambda: deque(maxlen=24))       # recent readings per sensor
        self.base = defaultdict(lambda: deque(maxlen=4))        # (sensor, weekend, slot) -> last 4 same-type days
        self.nights = defaultdict(lambda: deque(maxlen=7))      # building -> last 7 nights' 02-04 mean use
        self.tonight, self.night_dirty = defaultdict(list), set()
        self.win = {k: deque(maxlen=12) for k, s in SEGMENTS.items() if s["tank"]}   # (in, out) per tick
        self.lvl = {k: deque(maxlen=13) for k, s in SEGMENTS.items() if s["tank"]}
        self.count = defaultdict(int)
        self.open, self.alerts, self.actions = {}, [], []
        self._ids = [1, 1]
        self.prev = self.last_ts = None

    def _forget_recent(self):
        """After a time gap the short windows would mix old and new readings: start them fresh."""
        for d in (*self.lvl.values(), *self.win.values(), *self.hist.values()):
            d.clear()
        self.count.clear()
        self.prev = None

    # ---- helpers ---------------------------------------------------------
    @staticmethod
    def _slot(ts):
        return ts.weekday() >= 5, (ts.hour * 60 + ts.minute) // DT

    def baseline(self, sid, ts):
        v = self.base[(sid, *self._slot(ts))]
        return median(v) if len(v) >= 2 else None

    def night_floor(self, bid):
        n = self.nights[bid]
        return median(n) if len(n) >= 3 else None

    @staticmethod
    def _spiky(w):
        """2+ short jumps (1-2 ticks, >2.5x the usual level) that drop straight back = a faulty sensor.
        Real changes (a tap left open, a float valve opening, a burst) step up and STAY up."""
        if len(w) < 12 or None in w:
            return False
        m = median(w)
        # 'h' clearly high, 'n' clearly normal, '?' in between (noise near the line must not look like a blip)
        lvl = "".join("h" if x > 2.5 * m and x > m + 0.5 else "n" if x <= 1.5 * m + 0.1 else "?" for x in w)
        return len(re.findall(r"(?<=n)h{1,2}(?=n)", lvl)) >= 2

    def _hold(self, key, cond, need):
        """True once `cond` has held for `need` consecutive ticks."""
        self.count[key] = self.count[key] + 1 if cond else 0
        return self.count[key] >= need

    def _isolated(self):
        c = self.control
        return c is not None and (not c.pump_on or "CLOSED" in c.valves.values())

    # ---- one tick ----------------------------------------------------------
    def observe(self, ts, r):
        if self.last_ts is not None and (ts - self.last_ts).total_seconds() > DT * 60:
            self._forget_recent()
        self.last_ts = ts
        found = {}
        for sid, v in r.items():
            self.hist[sid].append(v)

        # D7 sensor health first, so a broken meter can't raise a water alert
        for sid, v in r.items():
            h = list(self.hist[sid])
            if self._hold(("dropout", sid), v is None, 3):
                found[("sensor_fault", sid)] = dict(rate=0, sensors=[sid],
                                                    text=f"{sid} has sent no data for {3 * DT}+ min. Check its power and Wi-Fi.")
            # stuck = same value 6 ticks running; ignore values near 0 / at 100 % where real meters do repeat
            last = h[-6:]
            if self._hold(("flat", sid), len(last) == 6 and None not in last and len(set(last)) == 1
                          and 1 <= abs(last[0]) and last[0] != 100, 1):
                found[("sensor_fault", sid)] = dict(rate=0, sensors=[sid],
                                                    text=f"{sid} keeps reporting exactly {v} while water is moving. Sensor stuck.")
            if self._spiky(h[-12:]):
                found[("sensor_fault", sid)] = dict(rate=0, sensors=[sid],
                                                    text=f"{sid} keeps jumping to impossible values. Sensor faulty.")
        bad = {s for (t, _), f in found.items() if t == "sensor_fault" for s in f["sensors"]}
        bad |= {s for a in self.open.values() if a["type"] == "sensor_fault" for s in a["sensors"]}

        # D1 leak / D2 burst / impossible balance, per pipe segment
        for k, s in SEGMENTS.items():
            ids = [s["up"], *s["down"]] + (["L" + s["tank"]] if s["tank"] else [])
            present = all(r[i] is not None for i in ids)
            ok = present and not bad & set(s["sensors"])
            inst = imb = upflow = 0.0
            if s["tank"]:
                tank, lv, win = BLD[s["tank"]]["tank_l"], self.lvl[k], self.win[k]
                if not present:          # a gap would mix old and new readings in the window
                    lv.clear(), win.clear()
                else:
                    lv.append(r[ids[-1]])
                    win.append((r[s["up"]], r[s["down"][0]]))
            if ok and s["tank"]:
                if len(lv) >= 2:
                    inst = r[s["up"]] - r[s["down"][0]] - (lv[-1] - lv[-2]) / 100 * tank / DT
                if len(lv) == 13:     # 1-hour window smooths out level-sensor noise
                    imb = (sum(a for a, _ in win) - sum(b for _, b in win) - (lv[-1] - lv[0]) / 100 * tank / DT) / 12
                    upflow = mean(a for a, _ in win)
            elif ok:
                inst = imb = r[s["up"]] - sum(r[d] for d in s["down"])
                upflow = r[s["up"]]
            thr = max(0.03 * upflow, 5.0)
            p, pp = r[s["pr"]], (self.prev or {}).get(s["pr"])
            if pp is None:                       # no previous tick (start / after a gap): compare with normal
                pp = self.baseline(s["pr"], ts)
            bkey = ("burst", k)
            burst = ok and inst > 100 and (bkey in self.open or (p is not None and pp is not None and pp - p > 0.3))
            if burst:
                drop = f" and pressure fell {pp - p:.2f} bar" if pp is not None and p is not None and pp > p else ""
                found[bkey] = dict(rate=inst, sensors=s["sensors"],
                                   text=f"{s['name']}: sudden loss of {inst:.0f} L/min{drop}. Pipe burst.")
            overflowing = s["tank"] and ok and r["L" + s["tank"]] >= 98
            # a meter that just repeated its exact reading may be getting stuck: hold leak calls on this pipe until
            # the stuck-sensor rule decides (real readings almost never repeat to 3 decimals)
            repeating = any((h := self.hist[i]) and len(h) >= 2 and h[-1] == h[-2] and h[-1] is not None
                            and abs(h[-1]) >= 1 and h[-1] != 100 for i in ids)
            leak_ok = ok and not burst and bkey not in self.open and not overflowing and not repeating
            if self._hold(("leak", k), leak_ok and imb > thr, 3):
                found[("leak", k)] = dict(rate=imb, sensors=s["sensors"],
                                          text=f"{s['name']}: {imb:.1f} L/min more water goes in than comes out. Likely a leak on this pipe.")
            if self._hold(("neg", k), leak_ok and imb < -2 * thr, 3):
                found[("sensor_fault", k)] = dict(rate=0, sensors=[i for i in ids],
                                                  text=f"{s['name']}: meters disagree, more water comes out than goes in. One of {', '.join(ids)} is wrong.")

        # building-level detectors
        night = 2 <= ts.hour < 4
        for b in N.BUILDINGS:
            i = b["id"]
            L, B, C = r["L" + i], r["B" + i], r["C" + i]
            name = b["name"]
            if self._hold(("overflow", i), None not in (L, B) and L >= 98 and B > 0.5, 2):         # D4
                found[("overflow", i)] = dict(rate=max(0.0, B - (C or 0)), sensors=["B" + i, "C" + i, "L" + i],
                                              text=f"{name} tank is {L:.0f}% full but water still flows in ({B:.0f} L/min). Float valve stuck, tank overflowing.")
            if self._hold(("tank_low", i), L is not None and L <= 10, 2):                            # D5
                shut = [v for v in (N.ZONES[b["zone"]]["valve"], b["valve"])
                        if self.control is not None and self.control.valves[v] == "CLOSED"]
                why = f" because valve {shut[0]} is closed; reopen it once the repair is done" if shut else ""
                found[("tank_low", i)] = dict(rate=0, sensors=["L" + i, "C" + i],   # C too: don't learn 'dry' as normal
                                              text=f"{name} tank is down to {L:.0f}%{why}. Taps may run dry soon.")
            floor = self.night_floor(i)                                                              # D3
            if self._hold(("night", i), night and C is not None and floor is not None
                          and C > floor + max(0.25 * floor, 2.0) and "C" + i not in bad, 6):
                found[("night_flow", i)] = dict(rate=C - floor, sensors=["C" + i],
                                                text=f"{name} uses {C:.1f} L/min between 02:00 and 04:00; normal is {floor:.1f}. Likely a running toilet or leaking tap.")
            base = self.baseline("C" + i, ts)                                                        # D6
            if self._hold(("waste", i), C is not None and base is not None and C - base > max(0.5 * base, 10.0)
                          and "C" + i not in bad, 24):
                found[("waste", i)] = dict(rate=C - base, sensors=["C" + i],
                                           text=f"{name} has used {C - base:.0f} L/min above normal for 2+ hours. Tap left open?")

        new, acts = self._update_alerts(ts, r, found)
        self._learn(ts, r, bad)
        self.prev = r
        return new, acts

    # ---- alert lifecycle + automatic response ----------------------------
    def _update_alerts(self, ts, r, found):
        new = []
        for key, info in found.items():
            a = self.open.get(key)
            if a is None:
                a = dict(id=self._ids[0], type=key[0], severity=SEVERITY[key[0]], location=key[1],
                         location_name=place_name(key[1]), start=ts, end=ts, duration_min=0,
                         litres_lost=0.0, rupees_lost=0.0, sensors=info["sensors"],
                         readings={s: r.get(s) for s in info["sensors"]}, action=None, status="open", quiet=0)
                self._ids[0] += 1
                self.open[key] = a
                self.alerts.append(a)
                new.append(a)
            a.update(quiet=0, rate=info["rate"], explanation=info["text"])
        for key, a in list(self.open.items()):
            if key not in found:
                a["quiet"] += 1
                a["rate"] = 0.0
            a["litres_lost"] += max(0.0, a["rate"]) * DT
            a["rupees_lost"] = round(a["litres_lost"] / 1000 * TARIFF_PER_KL, 2)
            a["end"] = ts
            a["duration_min"] = int((ts - a["start"]).total_seconds() // 60) + DT
            if a["quiet"] >= QUIET_TICKS and a["status"] == "open":
                a["status"] = "resolved"
                del self.open[key]
        acts = [x for a in new for x in [self._respond(ts, a)] if x]
        return new, acts

    def _respond(self, ts, a):
        """R1 burst -> isolate the pipe; R2 overflow -> close the building inlet."""
        if a["type"] == "burst":
            valve = SEGMENTS[a["location"]]["valve"]
        elif a["type"] == "overflow":
            valve = BLD[a["location"]]["valve"]
        else:
            return None
        act = dict(id=self._ids[1], ts=ts, alert_id=a["id"], action="stop_pump" if valve is None else "close_valve",
                   target=valve or N.PUMP["id"], saved_l=round(max(0.0, a["rate"]) * MANUAL_RESPONSE_MIN))
        self._ids[1] += 1
        if self.control is not None:
            self.control.set_pump(False, owner=a["id"]) if valve is None else self.control.set_valve(valve, "CLOSED", owner=a["id"])
        a["status"] = "mitigated"
        a["action"] = f"{'Stopped pump' if valve is None else 'Closed valve'} {act['target']} automatically"
        self.actions.append(act)
        return act

    def resolve(self, alert_id):
        """Operator marks an alert done (e.g. after a repair)."""
        for key, a in list(self.open.items()):
            if a["id"] == alert_id:
                a["status"] = "resolved"
                del self.open[key]
                return a

    # ---- learning normal behaviour --------------------------------------
    def _learn(self, ts, r, bad):
        """Baselines and night floors learn only from normal periods, so a long leak never becomes 'normal'."""
        if self._isolated():
            return
        excluded = set(bad) | {s for a in self.open.values() for s in a["sensors"]}
        slot = self._slot(ts)
        for sid, v in r.items():
            if v is not None and sid not in excluded:
                self.base[(sid, *slot)].append(v)
        for b in N.BUILDINGS:
            i = b["id"]
            if 2 <= ts.hour < 4:
                if "C" + i in excluded or r["C" + i] is None:
                    self.night_dirty.add(i)
                else:
                    self.tonight[i].append(r["C" + i])
            elif ts.hour == 4 and ts.minute == 0:
                if self.tonight[i] and i not in self.night_dirty:
                    self.nights[i].append(mean(self.tonight[i]))
                self.tonight[i] = []
                self.night_dirty.discard(i)


def public(a):
    """Alert as JSON-friendly dict (CONTRACT.md / API)."""
    out = {k: v for k, v in a.items() if k not in ("quiet", "rate")}
    out["start"], out["end"] = a["start"].isoformat(), a["end"].isoformat()
    out["litres_lost"] = round(a["litres_lost"])
    return out
