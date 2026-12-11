# Warehouse dispatch

A browser-based simulator for comparing dispatch policies on a warehouse floor. Each policy sees the same starting fleet and sensor reports. The simulator tracks verified incidents, response times, energy use and stranded robots.

The [engineering review](REVIEW.md) covers the model assumptions, allocation algorithms, benchmark results and limitations.

## Run

Open `index.html` in Chrome. No build or package installation is required.

For a consistent browser origin across sessions, run the following command from the project directory and open [127.0.0.1:8000](http://127.0.0.1:8000).

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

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
python3 experiment_browser_test.py http://127.0.0.1:8000
```

## Code map

| File | Responsibility |
| --- | --- |
| `scenario.js` | Frozen workload, geometry, breadth-first routing, shared physical constants and energy quotes |
| `sim.js` | Robot transitions, alert ownership, one-second clock, recordings, replay and paired experiments |
| `dispatch.js` | Public observations, policy registry, shared scores, greedy matching and robot bidding |
| `metrics.js`, `statistics.js` | Pooled metrics, scenario dispersion and matched differences |
| `experiments.js`, `experiment-worker.js` | Batch plans, bounded execution and cancellation |
| `investigation.js` | Alert attempts, energy use, exclusions and linked failures from traces |
| `experiment-view.js` | Compare form, saved results and seed selection |
| `history.js` | Atomic IndexedDB writes, version checks and tab-only fallback |
| `app.js` | Playback clock, controls, modal lifetime and switching between live and recorded state |
| `floor.js`, `view.js`, `reports.js` | Map, robot inspector, alert evidence and comparison tables |

Dispatch policies combine a scoring function with an allocation mechanism. The recording format, simulation model and individual policies are versioned separately. Replay reads saved frames and decisions directly.
