# Engineering review

The experiment asks how well a fleet verifies uncertain reports under a fixed battery budget. Comparisons share a frozen workload. Each policy has separate robots, assignments, clocks and outcomes. All four original policies match the per-seed benchmark results from `9f39ed5` across 400 high-demand runs.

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

Centralized policies greedily match ranked pairs, breaking ties by alert ID then robot ID. A robot breaks preference ties by alert ID, and competing equal bids favor the lower robot ID. These weights are hypotheses suitable for sensitivity tests. The two controls reuse the same scoring functions, thresholds and observations. **Priority bids** applies the Priority score to robot proposals. **Margin greedy** ranks all pairs with the Robot auction score.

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

## High-demand experiment

Seeds 101–200, three robots, five minutes, 23 alerts/min, 35% false probability, 1.5 points/cell, 10 reserve. There are 7,693 genuine reports including 2,589 severity-three incidents. Counts, coverage and latencies below are pooled.

| Policy | Verified | Severe verified | Coverage | Mean / median / P95 (s) |
| --- | ---: | ---: | ---: | ---: |
| Battery-aware | 4,124 | 1,404 | 53.6% | 57.3 / 40 / 165 |
| Priority | 3,478 | 1,337 | 45.2% | 82.7 / 77 / 184 |
| Priority bids | 3,479 | 1,335 | 45.2% | 82.8 / 77 / 184 |
| Margin greedy | 3,561 | 1,388 | 46.3% | 79.4 / 71 / 183 |
| Robot auction | 3,563 | 1,388 | 46.3% | 79.4 / 71 / 183 |

**Scoring and coordination.** Rewarding spare charge added 83 verifications with greedy matching and 84 with bidding. Switching from greedy matching to bidding added one with the Priority score and two with the margin score. For each score, 98 of 100 seeds had identical assignment histories, comparing (second, robot, alert) independently of journal order. Priority differed on 139 and 143. The margin score differed on 139 and 174. These differences are small in aggregate and can still change individual outcomes.

With at most two eligible robots and a common ranking, the best feasible pair wins in both mechanisms. The second robot either gets its preferred report or reconsiders the remaining jobs. Three robots can break that equivalence. At 00:00 on seed 139, R01 beats R03 for report 3. R02 simultaneously wins report 4 with a bid of 0.65308. R03 would score 0.94333 on report 4, but the first round has committed it. Greedy Priority awards report 4 to R03. The 98% agreement applies to this workload only.

**Aggregation.** Every scenario contributes one observation to the scenario mean and sample SD (denominator `n − 1`). A zero denominator yields a missing metric. Exclude missing observations and report the usable count. Severe coverage divides severity-three confirmations by severity-three arrivals. Stranding frequency is the fraction of runs with any stranded robot. The verification distribution gives the cumulative fraction of confirmed genuine incidents at or below each threshold. Unresolved incidents appear separately. Reading latency alone favors policies that leave difficult work unfinished.

**Paired estimates.** Match by seed and scenario ID. For each valid pair subtract baseline from candidate, retaining ties. Lower time, energy, backlog and stranding win. Higher coverage, counts verified and mission utilization win. Percentage differences use percentage points. Priority versus Battery-aware on severe counts gave 33 wins, 20 ties, 47 losses and a mean difference of −0.67 per scenario (sample SD 2.63). The approximate 95% interval for a mean difference is `mean ± 1.96 × SD / √n`. Suppress it below 30 valid pairs, 10 nonzero differences or with zero sample variance. These are reporting heuristics. Intervals assume independent, representative scenarios and apply per comparison.

**Seed sensitivity.** Each seed starts a separate generator. Adjacent values can have correlated early draws. On seeds 101–200 all 100 first reports were false. Treat these estimates and handpicked lists as descriptive. Dispersed mode applies the 32-bit MurmurHash3 finalizer to successive keys before generation. It preserves reproducibility without guaranteeing independence. With key 101 and count 100, 68 first reports were genuine. Battery-aware verified 4,257 of 7,902 (53.9%) and Priority verified 3,675 (46.5%). Priority's paired severe record was 32 wins, 15 ties and 53 losses.

## Execution and recordings

The original synchronous four-policy sweep occupied Chromium's main thread for 322 ms under high demand and 421 ms at defaults. Served batches use one worker, share one scenario at a time and return measurements as JSON to avoid cloning large sample arrays twice. Direct files use the same engine in short blocks with a 6 ms scheduling budget checked every 32 ticks. Both paths support cancellation. The UI limits a batch to 250 unique unsigned 32-bit seeds.

In a headless Chromium check, 100 high-demand seeds × six strategies took 500 ms through local save and report construction. A standalone file took 695 ms. The longest gaps in an 8 ms page timer were 14 and 21 ms respectively. A 250-seed worker run with eight robots, 15 minutes and 24 alerts/min took 3.76 s, with an 18 ms maximum gap. These are single-machine observations. The UI reports compute and transfer time before saving.

IndexedDB v3 adds a separate experiment store. Experiment format 1 retains the plan, realized seeds, model and policy revisions, scenario IDs, metrics, latency samples and first failures. Reopening reads the recorded measurements. Opening a seed starts a fresh simulation only after checking versions and the scenario fingerprint. Archived results remain readable and exportable after version changes. Use a saved run for a full historical trace.

## Storage and replay

Each save receives an ID and creation timestamp. A single IndexedDB transaction writes a lightweight summary indexed by date and a trace containing the full inputs, engine and policy versions, recorded offers, awards, events, one robot frame per second and final metrics. The UI lists 50 recent summaries. This bounds the list, not disk use. Browser quotas and origin changes matter. A failed transaction falls back to tab memory and the UI says so. Clearing site data removes local history.

Replay restores recorded robot frames and projects alert ownership from the event prefix. Frozen nested data prevents a view from editing a future replay. A local checksum detects accidental changes or truncation on load. It provides no authentication. Trace format 2 requires complete frames, decisions and events. Model 2.0 is required because playback relies on its state transitions, floor and energy model. A registered policy's recorded revision can differ from its installed revision. Playback and matched saved comparisons read the recorded bids and awards. They never run a replacement policy. A missing trace, incompatible schema or incompatible model leaves the summary available. Saved comparisons check the full scenario, since a short display fingerprint can collide. Cost explanations use the recorded locations and the matching physics version. Live alert comparison explicitly runs the workload to cutoff. An inspection's energy is measured from assignment until completion, interruption or cutoff. Dock charge is a projection including the return. For unsuccessful candidates, reconstruct budgets from recorded observations and the matching physical model. Avoid attributing current scoring or reserve decisions to a changed policy. A failed return stays linked to the completed report.

For shared history, put an authenticated API in front of the same recording schema. Use PostgreSQL for run identity, creator, immutable build revision, status, scenario digest, versions and metrics. Store immutable compressed scenario and event chunks in object storage. Upload and verify the payload before committing a complete run with its manifest and content hashes. Use idempotent run IDs for retries, access controls per team, and periodic keyframes for seeks. Preserve a reader for each supported schema. Neither that backend nor a deployed service is part of this local build.

## Verification map

| Risk | Checks |
| --- | --- |
| Reproducibility, isolation and timing | `audit.test.js` compares full traces, reverses execution order and disables dispatch on replay. `sim.test.js` checks seeks and 972 reserve configurations. |
| Incorrect assignments and battery logic | `dispatch.test.js` and `cases.test.js` exercise ties, aging, private fields, abstention, threshold equality, recharging, failures, reassignment, unreachable work and the final inspection tick. |
| Misleading metrics | `metrics.test.js` uses hand-computed cases. `evidence.test.js` reconstructs results from arrivals, events, cells and battery deltas independently of counters. |
| Controlled allocation and statistics | `controlled.test.js` checks shared scores, ties and assignment histories. `statistics.test.js` checks missing values, pairing and intervals. `experiments.test.js` reproduces the independent benchmark and checks persistence, cancellation and replay across revisions. |
| Alert evidence | `investigation.test.js` covers retries, incomplete traces, earlier versions and linked failures. `experiment_browser_test.py` exercises the worker, timer, cancellation, downloads, seed selection, saved results and simulated version changes. |
| Extended runs | `stress.test.js` checks every tick of 64 seeded configurations under six policies, totaling 68,760 ticks and 338,040 robot-seconds. |
| History and interface | `history.test.js` checks recording boundaries and fallbacks. `browser_test.py` checks Chromium controls, report values, comparisons, refresh, different live inputs, checkpoint limits, actual playback and blocked storage. |

The browser tests use Chromium. Other engines and real warehouse data remain unverified.
