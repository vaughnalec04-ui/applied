const test = require('node:test');
const assert = require('node:assert/strict');
const {
  create,
  step,
  seek,
  metrics,
  seeds,
  policies,
  blocked,
  distance,
  dock,
  docks,
  scanDrain,
  defaults,
  quote,
  assign,
  evaluate
} = require('./sim.js');

function finish(seed, policy) {
  const s = create({ seed, policy, duration: 10, rate: 6, fleet: 5 });
  while (s.time < s.end) {
    const before = new Map(s.robots.map((r) => [r.id, r.cell]));
    const t = s.time;
    step(s);
    assert.ok(s.time > t);

    const tasks = [];
    for (const r of s.robots) {
      assert.ok(r.battery >= 0 && r.battery <= 100);
      assert.ok(!blocked.has(r.cell));
      assert.ok(distance(before.get(r.id), r.cell) <= 1);
      if (r.task !== null) tasks.push(r.task);
    }
    const assigned = s.alerts.filter((a) => a.status === 'assigned');
    assert.equal(new Set(tasks).size, tasks.length);
    assert.deepEqual(new Set(tasks), new Set(assigned.map((a) => a.id)));
  }
  assert.equal(s.time, s.end);
  assert.equal(step(s), false);

  const m = metrics(s);
  assert.equal(m.confirmed + m.falseAlarms + m.open, s.alerts.length);
  assert.equal(m.stranded, s.robots.filter((r) => r.mode === 'stranded').length);
  if (policy !== 'nearest') assert.equal(m.stranded, 0);
  return {
    metrics: m,
    inputs: s.alerts.map((a) => [a.id, a.cell, a.time, a.real, a.type, a.confidence, a.severity])
  };
}

for (const seed of seeds) {
  test(`seed ${seed} replays the same workload under every policy`, () => {
    const first = finish(seed, 'battery');
    assert.ok(first.inputs.length > 0);
    assert.ok(first.metrics.energy > 0);
    assert.deepEqual(finish(seed, 'battery'), first);
    for (const policy of Object.keys(policies)) {
      if (policy !== 'battery') assert.deepEqual(finish(seed, policy).inputs, first.inputs);
    }
  });
}

test('no alerts when the arrival rate is zero', () => {
  const s = create({ rate: 0, duration: 1 });
  while (s.time < s.end) step(s);
  assert.equal(s.alerts.length, 0);
  assert.equal(metrics(s).open, 0);
});

test('robots bid on one job at a time and rebid only after losing', () => {
  const config = { ...defaults, policy: 'auction' };
  const robots = [3, 2, 1].map((id) => ({ id, cell: docks[0], battery: id === 1 ? 70 : 100 }));
  const jobs = [1, 2].map((id) => ({
    id,
    cell: docks[0] + id,
    severity: id === 1 ? 3 : 1,
    confidence: 80,
    time: 0
  }));
  const winners = assign(robots, jobs, config, 0);
  // R2 beats R1 on charge and R3 on the ID tie-break. R3 wins the remaining job.
  assert.deepEqual(
    winners.map(({ robot, alert, trip }) => [robot, alert, trip.round, trip.competingBids]),
    [
      [2, 1, 1, 2],
      [3, 2, 2, 1]
    ]
  );
  assert.deepEqual(assign([...robots].reverse(), [...jobs].reverse(), config, 0), winners);
});

test('one half-point below the reserve disqualifies an otherwise identical trip', () => {
  const r = { id: 1, cell: docks[0], battery: 100 };
  const a = { id: 1, cell: r.cell + 10, severity: 1, confidence: 50, time: 0 };
  r.battery -= quote(r, a, defaults).remaining - defaults.reserve;
  for (const policy of ['battery', 'priority', 'auction']) {
    const config = { ...defaults, policy };
    const [proposal] = assign([r], [a], config, 0);
    assert.equal(proposal.trip.remaining, defaults.reserve);
    const low = { ...r, battery: r.battery - 0.5 };
    assert.deepEqual(assign([low], [a], config, 0), []);
    assert.equal(assign([low], [a], { ...config, policy: 'nearest' }, 0).length, 1);
  }
});

test('a failed trip replays at the same decision point under both policies', () => {
  const result = evaluate({ policy: 'nearest' }, [42]);
  const { start, end, robot, alert } = result.firstFailure;
  const naive = create({ seed: 42, policy: 'nearest' });
  const safe = create({ seed: 42, policy: 'battery' });
  for (const s of [naive, safe]) while (s.time < start) step(s);
  const a = naive.robots[robot - 1],
    b = safe.robots[robot - 1];
  assert.equal(a.task, alert);
  assert.equal(a.cell, b.cell);
  assert.equal(a.battery, b.battery);
  assert.ok(a.trip.remaining < 0);
  assert.equal(b.mode, 'return');
  while (naive.time < end) {
    step(naive);
    step(safe);
  }
  assert.equal(a.mode, 'stranded');
  assert.notEqual(b.mode, 'stranded');
});

test('sensor truth is hidden until inspection and does not steer assignments', () => {
  const runs = [0, 100].map((falseRate) => create({ falseRate, policy: 'priority', duration: 2 }));
  for (const s of runs) while (s.time < s.end) step(s);
  assert.deepEqual(runs[0].robots, runs[1].robots);
  const real = metrics(runs[0]),
    falseOnly = metrics(runs[1]);
  assert.ok(real.confirmed > 0);
  assert.equal(real.confirmed, falseOnly.falseAlarms);
  assert.equal(falseOnly.mean, null);
});

test('policy comparison aggregates exactly the same individual runs', () => {
  const config = { policy: 'battery' };
  const all = evaluate(config);
  const runs = seeds.map((seed) => evaluate(config, [seed]));
  for (const key of ['confirmed', 'falseAlarms', 'open', 'energy', 'stranded', 'real']) {
    assert.equal(
      all[key],
      runs.reduce((sum, run) => sum + run[key], 0)
    );
  }
  assert.equal(all.mean, runs.reduce((sum, run) => sum + run.mean * run.confirmed, 0) / all.confirmed);
});

test('invalid runs fail immediately instead of stalling the clock', () => {
  for (const config of [
    { duration: 0 },
    { fleet: 9 },
    { policy: 'unknown' },
    { rate: Infinity },
    { drain: NaN }
  ]) {
    assert.throws(() => create(config), RangeError);
  }
});

test('seeking backward and forward restores every robot, assignment and event', () => {
  for (const policy of Object.keys(policies)) {
    const start = create({ policy });
    const checkpoint = structuredClone(seek(start, 83));
    const end = seek(start, start.end);
    assert.deepEqual(seek(end, 83), checkpoint);
    const earlier = seek(end, 21);
    assert.deepEqual(seek(earlier, 83), checkpoint);
  }
});

test('reserve invariant across fleet size, demand, travel cost and charge margin', () => {
  function check(config) {
    const run = create({ ...config, duration: 5 });
    while (step(run)) {
      for (const robot of run.robots) {
        const goal = robot.path.at(-1) ?? robot.cell;
        const cells = robot.path.length + distance(goal, dock(goal));
        const scan = robot.task === null ? 0 : robot.left * scanDrain;
        const remaining = robot.battery - scan - cells * config.drain;
        if (robot.mode === 'stranded' || remaining < config.reserve) {
          assert.fail(JSON.stringify({ config, time: run.time, robot, remaining }));
        }
      }
    }
  }

  const axes = {
    seed: seeds,
    policy: ['battery', 'priority', 'auction'],
    fleet: [1, 2, 6, 8],
    rate: [0, 8, 24],
    drain: [0.5, 1.5, 3],
    reserve: [0, 10, 30]
  };
  let scenarios = [{}];
  for (const [key, values] of Object.entries(axes)) {
    scenarios = scenarios.flatMap((scenario) => values.map((value) => ({ ...scenario, [key]: value })));
  }
  for (const scenario of scenarios) check(scenario);
});
