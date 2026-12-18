# Wokwi sensor-node simulation

The ESP32 box from the hardware view, running as real firmware in the [Wokwi](https://wokwi.com) simulator, fed with
numbers from the AquaTwin twin. Wokwi's browser version runs on Wokwi's servers, so it reaches us through a tunnel.

## Run it (live)
1. Start the twin as usual (`uvicorn app:app --port 8000` in `backend/`).
2. Start the read-only feed (a separate port so the chaos / reset buttons are never exposed):
   `cd backend && python signals.py`. It prints a key. To keep a fixed key, set `SIGNAL_KEY` in `.env`.
3. Open the tunnel to the feed port only: `ngrok http 8001`. Copy the `https://….ngrok-free.app` address.
4. On wokwi.com start a new **ESP32** project. Replace its files with the ones in this folder
   (`sketch.ino`, `diagram.json`, `libraries.txt`, `playback.h`).
5. In `sketch.ino` set `FEED` (the ngrok address), `KEY`, and `NODE` (`B1`..`B6`, `Z1`, `Z2`, `M0`). Press play.
6. Fire a fault from the Chaos panel, for example Burst Zone A. The OLED, the Serial monitor and the relay LED follow.

Stop `ngrok` after the demo. Anyone with the address and key can read the feed until then (it is read-only).

## Fallback (no internet / tunnel down)
- After 3 failed fetches the firmware replays `playback.h` and shows `PLAYBACK` on the OLED. It goes back to live by itself.
- The blue button forces playback on and off.
- Regenerate the recording: `cd backend && python make_playback.py B3 --burst` (the burst version ends in a burst
  and the valve closing). Drop `--burst` for plain recorded data.

## What is real and what is emulated
Wokwi has no YF-S201 or pressure sensor, and its HC-SR04 distance can only be moved by hand. So the sketch makes the
signals those sensors would make and wires them back into the pins it reads:
- **Flow:** pulses on pin 33 (7.5 Hz per L/min) looped to pin 27 and counted by an interrupt. Tested: 30 L/min in, 30.0 L/min measured.
- **Pressure:** a 100 Hz PWM signal on pin 25 (duty 10-90% = 0-5 bar) looped to pin 34 and timed with `pulseIn`. Tested: 3.0, 2.4
  and 1.2 bar in, the same out. Wokwi cannot drive an analog voltage from code (a DAC into the ADC read noise), so a real box
  would use the transducer's analog output and an ADC read instead.
- **Valve and display:** the relay and OLED follow the feed.
- The HC-SR04 is wired and read, but its value only reaches the Serial monitor; the tank level comes from the feed.

## Status
Compiled and run in Wokwi (playback mode, with the replayed burst: flow, pressure, tank, valve and OLED all follow).
Not tested yet: the live feed through the tunnel. Wokwi's free compile takes about a minute, and the simulation runs slowly
(a few % of real speed in a background browser tab), so give it a moment after pressing play.

## Show it inside the app (Circuit button)
The hardware view has a **Circuit** button that opens this simulation in a window over the app.
1. Sign in at wokwi.com, paste the four files into an ESP32 project, and **Save**. Copy the project link (`https://wokwi.com/projects/<id>`).
2. Create `frontend/.env.local` containing `VITE_WOKWI_URL=<that link>` and restart `npm run dev`.
Embedding Wokwi in another page is not officially documented by Wokwi, so check it works before the demo.
