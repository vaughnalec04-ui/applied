const test = require('node:test');
const assert = require('node:assert/strict');
const { measure, pool } = require('./metrics.js');

test('only genuine confirmations contribute latency, while unfinished work counts against coverage', () => {
  const state = {
    time: 100,
    energy: 76,
    alerts: [
      { time: 0, real: true, severity: 2, status: 'confirmed', finished: 20 },
      { time: 12, real: true, severity: 1, status: 'confirmed', finished: 23 },
      { time: 20, real: false, severity: 3, status: 'false', finished: 29 },
      { time: 70, real: true, severity: 3, status: 'waiting' },
      { time: 82, real: true, severity: 2, status: 'assigned' },
      { time: 95, real: false, severity: 1, status: 'waiting' }
    ],
    robots: [
      {
        mode: 'travel',
        seconds: { idle: 30, travel: 18, inspect: 12, return: 20, charge: 20, stranded: 0 }
      },
      {
        mode: 'stranded',
        seconds: { idle: 35, travel: 24, inspect: 6, return: 5, charge: 0, stranded: 30 }
      }
    ]
  };
  const before = structuredClone(state);
  assert.deepEqual(measure(state), {
    real: 4,
    severe: 1,
    verifiedSevere: 0,
    confirmed: 2,
    unresolvedReal: 2,
    falseAlarms: 1,
    open: 3,
    realSeverity: 8,
    confirmedSeverity: 3,
    coverage: 50,
    weightedCoverage: 37.5,
    verificationTimes: [11, 20],
    mean: 15.5,
    median: 15.5,
    p95: 20,
    stranded: 1,
    energy: 76,
    energyPerConfirmed: 38,
    seconds: { idle: 65, travel: 42, inspect: 18, return: 25, charge: 20, stranded: 30 },
    robotSeconds: 200,
    utilization: 30
  });
  assert.deepEqual(state, before);
});

test('undefined rates are distinct from zero coverage or utilization', () => {
  const robot = {
    mode: 'idle',
    seconds: { idle: 0, travel: 0, inspect: 0, return: 0, charge: 0, stranded: 0 }
  };
  const empty = measure({ time: 0, robots: [robot], energy: 0, alerts: [] });
  assert.deepEqual(empty, pool([]));
  assert.equal(empty.utilization, null);
  assert.equal(empty.coverage, null);
  assert.equal(empty.weightedCoverage, null);

  robot.seconds.idle = 12;
  const pending = measure({
    time: 12,
    robots: [robot],
    energy: 0,
    alerts: [{ time: 0, real: true, severity: 3, status: 'waiting' }]
  });
  assert.equal(pending.utilization, 0);
  assert.equal(pending.coverage, 0);
  assert.equal(pending.weightedCoverage, 0);
  assert.equal(pending.unresolvedReal, 1);
  for (const key of ['mean', 'median', 'p95', 'energyPerConfirmed']) assert.equal(pending[key], null);
});

test('pool weights individual incidents and robot seconds, including runs with only false alarms', () => {
  // Nineteen latencies of 10 through 28 seconds, then one outlier in a different run.
  const many = measure({
    time: 200,
    energy: 133,
    robots: [
      { mode: 'idle', seconds: { idle: 100, travel: 40, inspect: 60, return: 0, charge: 0, stranded: 0 } },
      { mode: 'idle', seconds: { idle: 110, travel: 36, inspect: 54, return: 0, charge: 0, stranded: 0 } }
    ],
    alerts: Array.from({ length: 19 }, (_, i) => ({
      time: 9 * i,
      real: true,
      severity: 1,
      status: 'confirmed',
      finished: 10 * i + 10
    }))
  });
  const one = measure({
    time: 90,
    energy: 17,
    robots: [
      { mode: 'idle', seconds: { idle: 70, travel: 14, inspect: 6, return: 0, charge: 0, stranded: 0 } }
    ],
    alerts: [
      { time: 0, real: true, severity: 3, status: 'confirmed', finished: 60 },
      { time: 50, real: true, severity: 1, status: 'waiting' },
      { time: 80, real: true, severity: 1, status: 'waiting' }
    ]
  });
  const none = measure({
    time: 10,
    energy: 7,
    robots: [
      { mode: 'idle', seconds: { idle: 0, travel: 4, inspect: 6, return: 0, charge: 0, stranded: 0 } }
    ],
    alerts: [{ time: 0, real: false, severity: 3, status: 'false', finished: 10 }]
  });
  assert.equal(none.coverage, null);
  assert.equal(none.weightedCoverage, null);
  assert.equal(none.energyPerConfirmed, null);
  assert.equal(many.median, 19);
  assert.equal(one.p95, 60);

  const all = pool([many, one, none]);
  assert.equal(all.mean, 421 / 20);
  assert.equal(all.median, 19.5);
  assert.equal(all.p95, 28);
  assert.equal(all.coverage, 2000 / 22);
  assert.equal(all.weightedCoverage, 2200 / 24);
  assert.equal(all.energyPerConfirmed, 157 / 20);
  assert.equal(all.utilization, 44); // 220 mission seconds across 500 robot seconds
  assert.equal(all.falseAlarms, 1);
  assert.deepEqual(pool([none, pool([one, many])]), all);
});
