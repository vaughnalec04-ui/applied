# Engineering review

The core requirement is an interactive simulator where an engineer can vary the fleet and its operating conditions, watch it investigate uncertain alerts and compare energy waste and stranding risk. The four specific policies, paired seeded experiments, bid inspection, persisted traces and shared storage design extend that requirement.

**Assessment.** This model supports repeatable policy comparisons under its assumptions. A hardware rollout would need additional evidence on energy, traffic, charger contention and the real distribution of alerts.

## What changed

The starting revision was `cf13b45`. Its 12 engine tests passed. A browser pass also reproduced its seeded runs and the original battery failure. The highest-risk gaps were in the evidence supporting an experiment.

| Observed at baseline or during review | Correction and regression coverage |
| --- | --- |
| Admitting an alert mutated the source job. Separate seeded runs agreed, but the template could not be safely reused. | Freeze the inputs, copy admitted alerts and allocate independent state. Reverse seed and policy order in `audit.test.js`. |
| Idle robots could retain a previous trip. A failed return was absent from the closed alert’s history. | Clear active work on completion or failure. Link a return failure separately so it cannot reopen the report. |
| Nearest could accept an unreachable fixture. Repeated subtraction of a fractional cell cost could differ from the reserve quote. | Reject unreachable paths, normalize the cost once and use the same precision for quotes and payments. |
| A bidder’s losing offer disappeared. Alert markers offered a pointer cursor without an inspection action. | Store actual submissions by round. Map, activity and fleet links open the same decision history. |
| History regenerated a run from its seed, with no recorded decisions or positions. Opening it replaced live state. | Store initial conditions, events, decisions and robot frames. Replay reads those records with the dispatcher disabled in a regression test. Live state is suspended separately. |
| Aggregate response time hid the incident mix and the unfinished tail. | Use paired runs, pooled verification samples, open work, severity, energy, stranding and time accounting. Check the displayed values against the Node engine. |
| During verification a shared cell could put a completion badge on the wrong robot. The final idle state could imply that every remaining trip was infeasible. | Match the completing robot ID and explain the cutoff explicitly. |

The existing controls for fleet size, arrival rate, false alarms, travel cost, reserve and duration already reached the engine. The browser suite checks each effect on configuration and the end-to-end results. The baseline evidence did not establish a duplicate timer bug. A controlled frame test now checks that only one animation loop is pending.

## Model and information flow

1. Generate one workload per seed **before** dispatch. A 32-bit linear congruential generator supplies the random stream. For positive demand, start with five reports and draw exponential interarrival times, rounded up to the next second. A zero rate produces an empty run. No arrivals occur at or after the cutoff.
2. Sample a floor cell, report type and severity 1–3. A uniform draw `u` determines truth via `u >= falseRate / 100`. The sensor score is `round(100 × (0.55u + 0.45v))` with independent uniform noise `v`. This is an uncalibrated signal. Some scores are highly informative by construction.
3. At second zero, admit the opening reports and dispatch. At each later second, pay for and execute one pending action per robot, finish inspections or requeue failed missions, then admit arrivals and dispatch. At the cutoff, finish the last action without a new allocation. Work still in progress counts as open.
4. The environment owns the scenario and hidden outcomes. Each policy gets an allowlisted view of arrived waiting reports with ID, cell, type, age inputs, severity and score. The robot view contains ID, position and battery. An agent receives only its own view and the shared queue. Truth first affects an alert's operational outcome after its sixth paid inspection tick. Offline evaluation can use the truth of every arrived report, including unfinished reports.

The map is a 35 × 17 four-neighbor grid. A breadth-first distance field per destination supplies both route steps and quoted distance. The ten rack rectangles are impassable. Docks are at (1, 8) and (33, 8), with ties favoring the west dock. Each robot starts at 100 points. It travels one cell per second, scans for six seconds at 0.5 points per second, and gains five points per second at a charger, capped at 100. Neither waiting nor a failed action consumes energy.

Idle robots above 25 points can evaluate work. An award immediately commits a robot to travel or to inspect if already at the target. Evaluation and assignment take zero time. A robot with no feasible job returns for charge if below capacity and work remains. Without waiting jobs, idle robots below 55 points top up. Charge to full before becoming available. A robot that cannot pay for the next action remains stranded. An incomplete alert returns to the queue for a fresh inspection. A verified alert stays closed if the return fails.

A reserve check protects the route back to the nearest dock, even when the controller later takes another feasible job. The model assumes exact costs, static racks, unlimited shared charging, shared cells, instantaneous communications and no recovery. A report of an obstruction does not change navigation. The simulator cannot measure the value of collision avoidance, charger queues or network resilience.

## Policy definitions

Let `d` be outbound cells, `b` be cells from the report to its nearest dock, `c` be travel cost, `B` current battery and `R` required reserve. Projected arrival charge is `B − (d + b)c − 3`. Safe policies require that value to be at least `R`. Feasibility includes the full inspection. A projected negative charge describes a shortfall. Executed battery never goes negative.

- **Nearest** selects the shortest reachable pair and ignores the return budget. The common 25-point availability rule still applies.
- **Battery-aware** chooses the shortest remaining feasible pair.
- **Priority** ranks feasible pairs by `U / (1 + d/8)`, with `U = severity × (0.25 + 0.75 × score/100) + ageSeconds/30`. Zero-score jobs keep a quarter of their severity. Thirty seconds adds one severity point. Eight cells halve the priority. Aging helps long waits, but cannot guarantee service under overload or energy infeasibility.
- **Robot auction** lets each eligible robot select one feasible report maximizing `U × (1 + margin/100) / (1 + d/8)`. Margin is projected dock charge minus reserve. A robot with 20 spare points raises its bid by 20%. With no feasible report it abstains. Each job goes to its highest submitted bid. Winners commit, losers rebid on the remainder. At least one job is removed per successful round. The coordinator never trades an existing winner for a better fleet total.

Centralized policies greedily match ranked pairs, breaking ties by alert ID then robot ID. A robot breaks preference ties by alert ID, and competing equal bids favor the lower robot ID. These weights are hypotheses suitable for sensitivity tests. The auction changes both scoring and allocation, so a difference measures the whole policy. An experiment isolating decentralization should hold the scoring formula constant.

## Paired benchmark

Six robots, ten minutes, 12 arrivals per minute after the opening burst, 35% false probability, 1.5 points per cell and 10 reserve. Model 2.0, Nearest 1.1, other policies 1.0. Every policy sees the same immutable scenario for each seed. A fresh mutable state holds its own assignments, timers, energy, events and outcomes.

| Genuine verified | Seed 17 | Seed 42 | Seed 83 | Total | Severity 3 | Weighted coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nearest | 48/75 | 27/85 | 54/76 | 129/236 | 50/85 | 55.9% |
| Battery-aware | 72/75 | 84/85 | 75/76 | 231/236 | 83/85 | 97.7% |
| Priority | 73/75 | 82/85 | 76/76 | 231/236 | 84/85 | 98.1% |
| Robot auction | 72/75 | 81/85 | 76/76 | 229/236 | 83/85 | 97.3% |

| Policy | Mean / median / P95 (s) | Genuine unresolved | False inspected | Open | Stranded | Energy | Energy / verified | Utilization |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Nearest | 37.3 / 25 / 102 | 107 | 65 | 152 | 17 | 4,400.5 | 34.1 | 30.3% |
| Battery-aware | 24.5 / 20 / 52 | 5 | 103 | 12 | 0 | 9,421 | 40.8 | 58.7% |
| Priority | 25.7 / 23 / 50 | 5 | 105 | 10 | 0 | 9,808.5 | 42.5 | 61.7% |
| Robot auction | 24.9 / 22 / 51 | 7 | 105 | 12 | 0 | 9,499 | 41.5 | 59.3% |

Use stranding as a constraint, then choose the incident objective. Battery-aware ties Priority on total verified and uses 387.5 fewer points. Priority verifies one extra severity-three incident, with a lower P95 and a higher mean. Nearest looks economical per completion because robots stop working. The auction demonstrates distributed choice without a measured advantage on this sample. Three paired seeds provide examples, with no statistical claim about production.

**Metric definitions.** Coverage divides verified genuine incidents by all genuine arrivals. Weighted coverage uses their summed severity in each term. Backlog counts waiting and assigned alerts, including active inspections. Verification time runs from creation to confirmation for genuine completions. The median averages the middle pair for even counts. P95 uses nearest rank. Pool samples and counts before computing percentiles and ratios. Undefined values display as a dash.

Energy sums actual movement in both directions plus inspections, including partial and false work. Recharge is excluded. Energy per verification divides by genuine confirmations. Utilization divides outbound travel and inspection seconds by fleet size times elapsed seconds. Return, charge, idle and stranded time remain in the denominator. A failed action counts as a stranded second. Total robot-seconds per policy in the table are 10,800.

## Storage and replay

Each save receives an ID and creation timestamp. A single IndexedDB transaction writes a lightweight summary indexed by date and a trace containing the full inputs, engine and policy versions, recorded offers, awards, events, one robot frame per second and final metrics. The UI lists 50 recent summaries. This bounds the list, not disk use. Browser quotas and origin changes matter. A failed transaction falls back to tab memory and the UI says so. Clearing site data removes local history.

Replay restores recorded robot frames and projects alert ownership from the event prefix. Frozen nested data prevents a view from editing a future replay. A local checksum detects accidental changes or truncation on load. It provides no authentication. Legacy or incompatible entries remain summary-only. Saved comparisons check the full scenario, since a short display fingerprint can collide. Cost explanations use the recorded locations and the matching physics version. A benchmark has its own states and creates no saved runs.

For shared history, put an authenticated API in front of the same recording schema. Use PostgreSQL for run identity, creator, immutable build revision, status, scenario digest, versions and metrics. Store immutable compressed scenario and event chunks in object storage. Upload and verify the payload before committing a complete run with its manifest and content hashes. Use idempotent run IDs for retries, access controls per team, and periodic keyframes for seeks. Preserve a reader for each supported schema. Neither that backend nor a deployed service is part of this local build.

## Verification map

| Risk | Checks |
| --- | --- |
| Reproducibility, isolation and timing | `audit.test.js` compares full traces, reverses execution order and disables dispatch on replay. `sim.test.js` checks seeks and 972 reserve configurations. |
| Incorrect assignments and battery logic | `dispatch.test.js` and `cases.test.js` exercise ties, aging, private fields, abstention, threshold equality, recharging, failures, reassignment, unreachable work and the final inspection tick. |
| Misleading metrics | `metrics.test.js` uses hand-computed cases. `evidence.test.js` reconstructs results from arrivals, events, cells and battery deltas independently of counters. |
| Extended runs | `stress.test.js` checks every tick of 64 seeded configurations under four policies, totaling 45,840 ticks and 225,360 robot-seconds. |
| History and interface | `history.test.js` checks recording boundaries and fallbacks. `browser_test.py` checks Chromium controls, report values, comparisons, refresh, different live inputs, checkpoint limits, actual playback and blocked storage. |

The browser tests use Chromium. Other engines and real warehouse data remain unverified.
