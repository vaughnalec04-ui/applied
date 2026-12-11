# Five-minute dispatch walkthrough

Start with seed **42**, six robots, 12 alerts per minute, 35% false probability, 1.5 points per cell, 10% reserve and ten minutes. Open **Parameters** and choose **Reset defaults** followed by **Apply & restart** if necessary. The restart icon pauses at 00:00. Use the timeline’s arrow keys for exact seconds.

## 0:00–0:30 · State the experiment

Show the live floor. A robot can see an alert’s location, type, creation time, severity and sensor score. Only a completed inspection reveals its outcome. Compare policies on the same workload, looking first for stranding, then at genuine coverage, priority and time.

## 0:30–1:40 · A return trip that fails

Open **Compare policies → Seed 42 → Compare alert**. Select report **21** and expand **Inspect recorded decisions**. Pick **Battery-aware · 01:23** to inspect the reserve check. Close the alert dialog, then click **View assignment at 01:23**. R06 has 28 points. Nearest sends it to blocked-aisle report 21.

- The outbound leg costs 15 × 1.5 points. Inspection costs 3. The nearest dock is another 18 cells away. The whole trip costs 52.5 before reserve.
- Switch to **Battery-aware** at 01:23. Same cell, same battery. R06 travels nine cells to the dock, arriving at 01:32 with 14.5 points. R05 takes report 21 at 01:29 and confirms it at 01:53.
- Switch back to **Nearest**. Play through 01:46, pause and open **Alerts**. Choose report 21. R06 confirmed it at 01:44 and stranded on the return at 01:46. The confirmation stands.

At ten minutes Nearest has verified 27 of 85 genuine incidents and stranded all six robots. Battery-aware has verified 84 with no stranding. A locally successful inspection can still cost the fleet a robot.

## 1:40–2:40 · Independent bids

Restart at 00:00 and choose **Robot auction**. Keep seed 42 and all default parameters. Select R04 and open its equipment fault link, or choose report 3 in **Alerts**.

- R02 bids 0.71122, R04 bids 1.46888 and R05 bids 0.83913. R04 wins. It is five cells away and projects 65.5 points at the dock. Robots bidding on other reports have their target IDs listed.
- Choose report 1. In round two, R05 wins with 0.39340 against R02’s 0.33510. The broker compares submitted bids for each job. It cannot move R04 to improve the fleet total.
- Close the dialog and play past 00:20. Report 3 was confirmed at 00:11. Report 1 was dismissed at 00:20. Neither outcome was available at bid time.

The auction verifies 81 of 85 at ten minutes, with no failures. Autonomous choice can be deterministic. Compare **Robot auction** with **Margin greedy** to hold the score fixed while changing who allocates work.

## 2:40–3:50 · Competing objectives under load

Choose **Seed 17** and **Battery-aware**. Set three robots, 23 alerts per minute and five minutes. Keep false probability 35%, drain 1.5 and reserve 10. Apply, press restart, focus the timeline and press Home followed by nine right arrows. Select R03 at 00:09.

Battery-aware inspects report 6 underfoot. It has severity 1 and a 39% sensor score. The inspection clears it as false at 00:15. Switch to **Priority** at 00:09. R03 now travels seven cells to report 4, severity 3 with a 38% score. Its priority score is 1.016 against 0.709 for report 6. It is confirmed at 00:22, six seconds sooner.

Open **Compare policies** on seed 17. At 05:00 both strategies avoid stranding.

| Metric | Battery-aware | Priority |
| --- | ---: | ---: |
| Genuine verified | 46/72 | 41/72 |
| Severity 3 verified | 13/25 | 18/25 |
| Severity-weighted coverage | 58.9% | 61.0% |
| Mean verification | 52.9 s | 80.2 s |
| Open alerts | 39 | 47 |

Ask which outcome the operation values. The severity gain comes with a larger backlog.

## 3:50–5:00 · Compare and replay

Close Compare. Restore **Parameters → Reset defaults → Apply & restart**, select seed 42 and open **Compare policies → All seeds**. Battery-aware and Priority each verify 231 of 236. Battery-aware saves 387.5 energy points and Priority verifies one extra severity-three incident.

Close the dialog. Focus the timeline and press End to finish. Switch to Battery-aware at the same timestamp to save a second completed run. Refresh, open **Run history**, select the two completed runs and compare. **Compare alert** now reads those two recordings. Close the comparison and open a saved run. Scrub or press Replay, inspect its decisions, then **Return to live run**.

The recording contains the original bids and outcomes. Replaying it never calls today's dispatch implementation. A shared deployment could index summaries in PostgreSQL and store the larger immutable traces in object storage.

## Optional experiment · Isolate the allocation mechanism

1. In **Compare policies → Batch experiment**, choose consecutive seeds from 101, count 100. Enter three robots, 23 alerts/min and five minutes. Leave false alarms at 35%, travel cost at 1.5 and reserve at 10%. Select all six strategies and Battery-aware as the baseline.
2. Run the batch. In **Paired differences**, leave the metric at **Severity 3 verified**. Priority wins 33 times, ties 20 and loses 47. Switch the baseline to Priority. Priority bids ties it on 99 seeds for this metric.
3. In **Explore seeds**, filter for 139. Click its **Priority bids** value. At 00:00 open **Alerts** and select report 4. R02 wins while R03 is bidding on report 3. Switch to Priority and inspect report 4 again. R03 wins it with a stronger score.
4. Reopen **Saved experiments** inside the batch dialog. Choose the previous run, then **Edit setup → Dispersed seeds**. Keep key 101 and count 100. Compare the new coverage gap with the consecutive-seed result.

## Questions for a technical review

**Why a one-second tick?** At this scale, one action per robot per second makes boundary cases explicit. No robot can move and complete an inspection in the same tick. Fractional motion is visual interpolation.

**Why use breadth-first search?** Every movement edge has the same cost. One reverse distance field serves every robot headed to the same cell. A changing floor would require invalidating the cache and replanning in-flight trips.

**Can Priority starve an alert?** Aging is unbounded, but continuous high demand or an infeasible return can leave work outstanding. Track unresolved incidents alongside latency. A hard deadline would need an explicit service rule.

**Why avoid choosing a winner from mean latency?** It excludes unfinished reports. A policy can abandon difficult jobs, appear fast on the rest and still have poor coverage. Compare the denominator, unresolved count and failures first.

**What makes this an agent system?** Each robot chooses its preferred feasible report using its own charge and position. A broker settles conflicts, then unsuccessful robots reconsider. Identical observations and tie rules make those decisions reproducible. This design assumes a shared queue and reliable synchronous communications.

**What evidence would change the recommendation?** Replay representative measured arrival streams, calibrate sensor and energy distributions, and model finite chargers and congestion. Run new paired seeds with fixed policy versions, quantify uncertainty across those pairs, then validate against held-out physical traces.
