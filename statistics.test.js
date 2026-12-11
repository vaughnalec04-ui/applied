const test = require('node:test');
const assert = require('node:assert/strict');
const { value, summary, paired } = require('./statistics.js');

function result(rows) {
  return { runs: rows.map((metrics, seed) => ({ seed, scenarioId: 'scenario-' + seed, metrics })) };
}

test('scenario summaries weight each valid scenario equally and preserve zero observations', () => {
  const data = result([
    { verifiedSevere: 0, severe: 1, stranded: 3 },
    { verifiedSevere: 9, severe: 9, stranded: 0 },
    { verifiedSevere: 0, severe: 0, stranded: 0 }
  ]);
  assert.equal(value({ verifiedSevere: 9, severe: 10 }, 'severeCoverage'), 90);
  assert.deepEqual(summary(data, 'severeCoverage'), { n: 2, mean: 50, sd: Math.sqrt(5000) });
  assert.equal(summary(data, 'anyStranded').mean, 100 / 3);
  assert.equal(value({ stranded: null }, 'anyStranded'), null);
  assert.deepEqual(summary(result([{ mean: null }]), 'mean'), { n: 0, mean: null, sd: null });
});

test('pair by identity, skip undefined latencies on either side, prefer lower latency', () => {
  const a = result([1, 2, 5, null, 14].map((mean) => ({ mean })));
  const b = result([5, 2, 1, 5, null].map((mean) => ({ mean })));
  b.runs.reverse();
  assert.deepEqual(paired(a, b, 'mean'), {
    wins: 1,
    ties: 1,
    losses: 1,
    n: 3,
    mean: 0,
    sd: 4,
    low: null,
    high: null
  });
  const one = result([{ mean: 5 }]);
  const faster = paired(result([{ mean: 3 }]), one, 'mean');
  assert.equal(faster.wins, 1);
  assert.equal(faster.mean, -2);
  assert.equal(faster.sd, null);
});

test('a missing, duplicated or incompatible scenario invalidates the comparison', () => {
  const a = result([{ energy: 1 }, { energy: 2 }]);
  const b = structuredClone(a);
  assert.throws(() => paired(a, result([]), 'energy'), RangeError);
  b.runs[1].scenarioId = 'different';
  assert.throws(() => paired(a, b, 'energy'), RangeError);
  b.runs[1] = b.runs[0];
  assert.throws(() => paired(a, b, 'energy'), RangeError);
  assert.throws(() => paired(b, a, 'energy'), RangeError);
});

test('uncertainty uses within-seed differences, with no interval for constant deltas', () => {
  const a = result(Array.from({ length: 100 }, (_, i) => ({ confirmed: 2 * i + 2 * (i % 2) })));
  const b = result(Array.from({ length: 100 }, (_, i) => ({ confirmed: 2 * i })));
  const delta = paired(a, b, 'confirmed');
  assert.equal(delta.mean, 1);
  assert.equal(delta.sd, Math.sqrt(100 / 99));
  assert.ok(Math.abs(delta.low - (1 - 1.96 / Math.sqrt(99))) < 1e-12);
  assert.ok(Math.abs(delta.high - (1 + 1.96 / Math.sqrt(99))) < 1e-12);
  assert.equal(paired(a, a, 'confirmed').low, null);
  const constant = result(Array(100).fill({ mean: 0.1 }));
  assert.equal(summary(constant, 'mean').sd, 0);
});

test('intervals require 30 valid pairs and at least 10 nonzero differences', () => {
  function compare(n, differences) {
    const a = result(Array.from({ length: n }, (_, i) => ({ stranded: i < differences ? 1 : 0 })));
    const b = result(Array(n).fill({ stranded: 0 }));
    return paired(a, b, 'anyStranded');
  }
  assert.equal(compare(29, 10).low, null);
  assert.equal(compare(100, 9).low, null);
  const threshold = compare(30, 10);
  assert.equal(threshold.losses, 10);
  assert.ok(Number.isFinite(threshold.low));
  assert.ok(Number.isFinite(threshold.high));
});
