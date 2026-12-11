# Warehouse dispatch

A one-second, grid-based simulator for testing dispatch decisions under uncertain sensor reports. Four policies see the same arrivals, starting fleet, racks, chargers and battery costs. The primary question is how many genuine incidents the fleet can verify without losing robots.

## Run

Open `index.html` directly or serve the project on a stable local origin for saved runs.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Visit [127.0.0.1:8000](http://127.0.0.1:8000). No build, API key or runtime package is required.

- **Simulate** by selecting a robot, clicking a report on the map or opening **Alerts** for every report, including completed ones. The timeline supports Home, End and one-second arrow steps. Playback speed applies immediately.
- **Parameters** edits a draft. Apply starts a new run. Choosing a seed resets the clock. Switching policy runs the same inputs from the start to the current second, preserving the selected robot.
- **Compare policies** runs every policy to the cutoff. Pick one seed or **All seeds**. Selecting a failed assignment opens that point in a new live run.
- **Run history** lists the latest 50 saves for this browser origin. Runs save on completion. **Save run** captures a checkpoint. Open a recording to inspect, step or replay up to its saved second. **Return to live run** restores the prior state paused. Check two completed runs for a paired comparison.

See the [five-minute walkthrough](WALKTHROUGH.md) and [engineering review](REVIEW.md) for the failure case, decision traces, measured results and model limitations.

## Run headlessly

Node 20 or later is sufficient for the simulation and its full unit and integration suite.

```sh
node --test
node -e "const S = require('./sim.js'); console.log(JSON.stringify(S.compare()))"
```

The optional browser suite needs Python Playwright and Chromium. Set `CHROMIUM` to use an existing Chromium executable. Omit the URL argument to test the local HTML file.

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
python3 browser_test.py http://127.0.0.1:8000
```

## Code map

| File | Responsibility |
| --- | --- |
| `scenario.js` | Frozen workload, geometry, breadth-first routing, shared physical constants and energy quotes |
| `sim.js` | Robot transitions, alert ownership, one-second clock, recordings, replay and paired experiments |
| `dispatch.js` | Public observations, policy registry, three greedy allocators and robot bidding |
| `metrics.js` | Evaluation and pooling across runs |
| `history.js` | Atomic IndexedDB writes, version checks and tab-only fallback |
| `app.js` | Playback clock, controls, modal lifetime and switching between live and recorded state |
| `floor.js`, `view.js`, `reports.js` | Map, robot inspector, alert evidence and comparison tables |

Use `Sim.create(config)` to start, `Sim.step(state)` for one second, and `Sim.seek(state, t)` to get the state at an integer timestamp. Always use the returned value of `seek` since rewinding recreates the live state. Use `Sim.compare(config, seeds)` for paired estimates. `Sim.replay(record, t)` reads a saved trace.

Register another allocator in `dispatch.js` with a name and a version. Return one pair per won job with its route quote, and report the actual submissions and winners. Add a small case that would distinguish it from the existing policies. Bump the policy version for allocation changes and the model version for changes to geometry, workload, timing or physics. Version the recording format independently.
