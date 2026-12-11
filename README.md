# Warehouse dispatch

A browser simulator for comparing how a fleet investigates sensor reports. Every policy gets the same reports for a given seed and configuration.

**Run it.** Open `index.html` in a browser from the extracted project folder. There is no build step. For a stable browser origin across checkouts, run `python3 -m http.server 8000 --bind 127.0.0.1` and visit `http://127.0.0.1:8000`.

**Run the tests.** Use `node --test sim.test.js` with Node 20 or later. No packages are required.

## Reproduce a failure

1. Keep seed **42** and the default parameters. Choose **Compare policies**, then **View assignment at 01:23**.
2. R06 has 28 battery points. Alert 21 requires 15 cells out, a six-second inspection and 18 cells back. That costs 52.5 points. Nearest dispatch sends R06 and it strands at **01:46**.
3. With R06 still selected at **01:23**, switch to **Battery-aware**. The simulator replays the new policy from time zero. At this instant R06 has the same charge and location. It heads nine cells to a charger and arrives with 14.5 points.
4. Reset to **00:00**, select **Robot auction**, then select R04. Its winning bid for alert 3 beat two other proposals. R05 wins alert 1 on the second round.

Drag the timeline to scrub. Use the single-step button to advance one second. **Parameters** applies a fresh configuration. **Save run** captures a checkpoint. **Run history** opens saved runs paused.

## Architecture

| File | Responsibility |
| --- | --- |
| `sim.js` | Generates a seeded workload, computes routes, advances robot state and accounts for outcomes. |
| `dispatch.js` | Matches observable robot and alert data. The only map dependency is a trip cost function. |
| `app.js` | Controls playback, parameter changes, comparisons and checkpoints. |
| `view.js`, `floor.js` | Render the fleet, event log and interpolated map. Drawing never moves a simulated robot. |
| `history.js` | Saves versioned run records in IndexedDB and checks replay compatibility. |

At second zero the dispatcher sees five reports unless the alert rate is zero. Subsequent arrival intervals are exponentially distributed and rounded up to the next tick. Each tick completes robot actions, admits reports and assigns idle robots. At the cutoff, in-flight actions get their final tick and no more jobs start. Hidden outcomes stay outside the policy interface. The sensor score is correlated with ground truth and is uncalibrated.

**Robot model.** All robots run the same finite-state controller. They travel at one cell per second, inspect for six seconds, return to charge and recharge five points per second. A cached breadth-first search supplies both the route and the energy estimate. If a robot cannot pay for its next action it strands. Any unfinished inspection goes back into the queue.

**Policy boundary.** Nearest ranks by path length. Battery-aware filters out trips that cannot cover travel, inspection, return and reserve. Priority keeps that filter and weighs severity, sensor score and wait time against distance. These three use greedy fleet-wide matching. In the auction each robot independently bids for one feasible job using urgency, distance and spare charge. A coordinator awards each job to the highest bidder. Losers can rebid. Fixed tie breaks make the auction replayable. The auction changes the scoring rule as well as coordination, so results compare whole policies.

## Run storage

The browser stores the configuration and seed, model and policy versions, simulated second, result summary and first failed assignment. A matching version reconstructs the run from its seed. Older entries stay readable with replay disabled when versions differ. Bump the model version for changes to layout, timing or workload generation. Bump a policy's version when its decisions change.

The history view shows the latest 50 records for this browser origin. Clearing site data removes local history. If storage is unavailable, the app labels saves as tab-only.

**Shared deployment design.** Keep the same run record behind an authenticated API. Store metadata and metrics in PostgreSQL, indexed by scenario, policy revision and completion time. Pin each run to a generator revision and a hash of the input stream. Store large event traces in object storage keyed by run ID. Preserve the actual decisions for any external or nondeterministic policy. A seed alone cannot reproduce those decisions. This deployment is outside the local demo.

## Scope

Cells and chargers can be shared. Rack geometry is fixed. A blocked-aisle alert does not close the aisle. Idle robots do not reposition, and unreachable work stays open. Energy costs are fixed. Mean response time includes confirmed incidents only, so compare it alongside coverage and stranded robots. Three seeds exercise the system and do not establish performance on a physical fleet.
