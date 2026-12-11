/* global Sim */
// Read the recorded journal and battery frames, regardless of policy revision.
const Investigation = (() => {
  const engine = typeof module === 'undefined' ? Sim : require('./sim.js');
  const frame = (run, time, robot) => run.frames[time].robots[robot - 1];

  function attemptsFor(run, id) {
    const attempts = [];
    for (const event of run.events) {
      if (event.alert !== id && event.relatedAlert !== id) continue;
      const { time, kind, id: robot } = event;
      if (kind === 'assigned') {
        const { battery, trip } = frame(run, time, robot);
        attempts.push({
          robot,
          assignedAt: time,
          battery,
          projectedCost: trip.cost,
          remaining: trip.remaining,
          inspectionAt: null,
          finishedAt: null,
          outcome: null,
          failure: null
        });
        continue;
      }
      const attempt = attempts.at(-1);
      if (kind === 'scan') attempt.inspectionAt = time;
      if (kind === 'confirmed' || kind === 'false') {
        attempt.outcome = kind;
        attempt.finishedAt = time;
      }
      if (kind === 'fault') {
        attempt.failure = { robot, time, phase: frame(run, time - 1, robot).mode };
      }
    }
    // No recharge is possible during outbound travel or inspection. Stop debiting
    // at completion even if the subsequent return to a charger fails.
    for (const a of attempts) {
      const stop = a.finishedAt ?? a.failure?.time ?? run.time;
      a.energy = Number((a.battery - frame(run, stop, a.robot).battery).toFixed(9));
    }
    return attempts;
  }

  function decisionFor(run, report, decision, unit) {
    const { id: robot, battery, mode } = unit;
    const { time, rounds } = decision;
    const row = {
      time,
      robot,
      battery,
      mode,
      reason: 'unassigned',
      remaining: null,
      otherAlert: null,
      offers: []
    };
    if (mode !== 'idle') return { ...row, reason: 'busy' };
    if (battery <= run.scenario.physics.lowCharge) return { ...row, reason: 'low' };

    for (const { round, winners, offers } of rounds) {
      const win = winners.find((w) => w.robot === robot);
      const offer = offers.find((o) => o.robot === robot);
      if (offer) row.offers.push({ round, alert: offer.alert, bid: offer.bid, won: Boolean(win) });
      if (win?.alert === report.id) {
        row.remaining = frame(run, time, robot).trip.remaining;
        row.reason = 'assigned';
        return row;
      }
      if (win) row.otherAlert = win.alert;
    }

    // Earlier traces contain unit positions and charge, but only winning quotes.
    // Derive a physical budget only when the recorded map and cost model match.
    const trip =
      !run.modelVersion || run.modelVersion === engine.modelVersion
        ? engine.quote(unit, report, run.config)
        : null;
    row.remaining = Number.isFinite(trip?.remaining) ? trip.remaining : null;
    if (row.offers.some((o) => o.alert === report.id)) row.reason = 'outbid';
    else if (trip && !Number.isFinite(trip.steps)) row.reason = 'unreachable';
    else if (trip && !trip.feasible && run.config.policy !== 'nearest' && !engine.policyChanged(run))
      row.reason = 'reserve';
    else if (row.otherAlert) row.reason = 'other';
    return row;
  }

  function summarize(run, id) {
    const job = run.scenario.jobs[id - 1];
    if (!job || job.id !== id || job.time > run.time) return null;
    const { cell, time, type, severity, confidence } = job;
    const report = { id, cell, time, type, severity, confidence };
    const attempts = attemptsFor(run, id);
    const last = attempts.at(-1);
    const status = last?.outcome ?? (last && !last.failure ? 'assigned' : 'waiting');
    const decisions = [];
    for (const d of run.decisions) {
      if (!d.waiting.includes(id)) continue;
      for (const u of d.units) decisions.push(decisionFor(run, report, d, u));
    }
    const rejections = decisions.filter((d) => ['reserve', 'unreachable', 'low'].includes(d.reason));
    for (const d of rejections) {
      // Attribute only a return that started at this decision, never a later trip.
      let t = d.time;
      while (t < run.time && frame(run, t, d.robot).mode === 'return') t++;
      const r = frame(run, t, d.robot);
      d.dockedAt = r.mode === 'charge' ? t : null;
      d.dockBattery = r.mode === 'charge' ? r.battery : null;
    }
    return { policy: run.config.policy, report, status, attempts, decisions, rejections };
  }
  return { summarize };
})();
if (typeof module !== 'undefined') module.exports = Investigation;
