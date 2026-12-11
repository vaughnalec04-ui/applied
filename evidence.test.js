const test = require('node:test');
const assert = require('node:assert/strict');
const Sim = require('./sim.js');

// Infer actions from consecutive observations. The frame at t contains the next
// assignment, so the task at t - 1 determines which kind of trip just happened.
function fleetActivity({ frames, events, scenario }) {
  const faults = events.filter((e) => e.kind === 'fault');
  const failedAt = new Map(faults.map((e) => [e.id, e.time]));
  assert.equal(failedAt.size, faults.length);
  const seconds = { idle: 0, travel: 0, inspect: 0, return: 0, charge: 0, stranded: 0 };
  let energy = 0;
  for (let t = 1; t < frames.length; t++) {
    for (const [index, after] of frames[t].robots.entries()) {
      const before = frames[t - 1].robots[index];
      const spent = before.battery - after.battery;
      if (before.cell !== after.cell) {
        assert.equal(spent, scenario.config.drain);
        seconds[before.task === null ? 'return' : 'travel']++;
      } else if (spent > 0) {
        assert.equal(spent, scenario.physics.scanDrain);
        assert.equal(before.cell, scenario.jobs[before.task - 1].cell);
        seconds.inspect++;
      } else if (spent < 0) {
        assert.ok(scenario.geometry.docks.includes(before.cell));
        seconds.charge++;
      } else if (failedAt.has(after.id) && failedAt.get(after.id) <= t) {
        seconds.stranded++;
      } else {
        seconds.idle++;
      }
      energy += Math.max(0, spent);
    }
  }
  const robotSeconds = Object.values(seconds).reduce((sum, n) => sum + n, 0);
  const working = seconds.travel + seconds.inspect;
  const utilization = robotSeconds ? (100 * working) / robotSeconds : null;
  return { seconds, energy, robotSeconds, utilization, stranded: faults.length };
}

function fromEvidence(record) {
  const { events, scenario, time } = record;
  const arrivals = scenario.jobs.filter((job) => job.time <= time);
  const genuine = arrivals.filter((job) => job.real);
  const completions = events.filter((e) => e.kind === 'confirmed' || e.kind === 'false');
  const finished = new Map(completions.map((e) => [e.alert, e.time]));
  assert.equal(finished.size, completions.length);
  const verified = genuine.filter((job) => finished.has(job.id));
  const times = verified.map((job) => finished.get(job.id) - job.time).sort((a, b) => a - b);
  const n = times.length;
  const severity = (jobs) => jobs.reduce((sum, job) => sum + job.severity, 0);
  const realSeverity = severity(genuine);
  const confirmedSeverity = severity(verified);
  const fleet = fleetActivity(record);
  return {
    ...fleet,
    energyPerConfirmed: n ? fleet.energy / n : null,
    real: genuine.length,
    severe: genuine.filter((a) => a.severity === 3).length,
    verifiedSevere: verified.filter((a) => a.severity === 3).length,
    confirmed: n,
    unresolvedReal: genuine.length - n,
    open: arrivals.length - finished.size,
    falseAlarms: finished.size - n,
    coverage: genuine.length ? (100 * n) / genuine.length : null,
    realSeverity,
    confirmedSeverity,
    weightedCoverage: genuine.length ? (100 * confirmedSeverity) / realSeverity : null,
    verificationTimes: times,
    mean: n ? times.reduce((sum, value) => sum + value, 0) / n : null,
    median: n ? (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2 : null,
    p95: n ? times[n - 1 - Math.floor(n / 20)] : null
  };
}

for (const policy of Object.keys(Sim.policies)) {
  test(`${policy} live, replay and benchmark metrics match recorded observations`, () => {
    for (const config of [
      { duration: 3 },
      { duration: 1, rate: 0 },
      { duration: 1, falseRate: 100, fleet: 1 },
      { duration: 1, seed: 17, fleet: 3, rate: 23, falseRate: 0, drain: 4, reserve: 30 }
    ]) {
      const state = Sim.create({ ...config, policy });
      for (const time of [0, 8, state.end]) {
        const record = Sim.record(Sim.seek(state, time));
        const expected = fromEvidence(record);
        assert.deepEqual(record.metrics, expected);
        assert.deepEqual(Sim.metrics(Sim.replay(record)), expected);
        if (time === state.end) {
          const result = Sim.compare(config, [state.config.seed], [policy])[policy];
          assert.deepEqual(result.runs[0].metrics, expected);
          assert.deepEqual(result.total, expected);
        }
      }
    }
  });
}

test('under load, priority trades overall coverage for more severity-three confirmations', () => {
  const input = Sim.scenario({ seed: 17, fleet: 3, rate: 23, duration: 5 });
  const battery = Sim.fromScenario(input, 'battery');
  const priority = Sim.fromScenario(input, 'priority');
  const runs = [battery, priority];
  const robots = runs.map((run) => Sim.seek(run, 9).robots[2]);
  assert.deepEqual(
    robots.map((r) => [r.cell, r.battery, r.task, r.mode]),
    [
      [118, 92.5, 6, 'inspect'],
      [118, 92.5, 4, 'travel']
    ]
  );
  const results = runs.map((run) => Sim.metrics(Sim.seek(run, 300)));
  assert.deepEqual(
    runs.map((run) => run.alerts[3].finished),
    [28, 22]
  );
  const severe = (run) => run.alerts.filter((a) => a.severity === 3 && a.status === 'confirmed').length;
  assert.deepEqual(runs.map(severe), [13, 18]);
  assert.deepEqual(
    results.map((m) => [m.confirmed, m.real, m.confirmedSeverity, m.realSeverity]),
    [
      [46, 72, 86, 146],
      [41, 72, 89, 146]
    ]
  );
});
