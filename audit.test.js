const test = require('node:test');
const assert = require('node:assert/strict');
const Sim = require('./sim.js');

test('opening a job creates an independent alert and preserves the source scenario', () => {
  const s = Sim.create();
  assert.notStrictEqual(s.alerts[0], s.jobs[0]);
  const template = structuredClone(s.jobs);
  Sim.seek(s, s.end);
  assert.deepEqual(s.jobs, template);
  assert.ok(Object.isFrozen(s.jobs[0]));
});

test('idle robots have no stale mission or scan time', () => {
  const s = Sim.create();
  while (Sim.step(s)) {
    for (const r of s.robots)
      if (r.mode === 'idle') {
        assert.equal(r.trip ?? null, null);
        assert.equal(r.left ?? 0, 0);
      }
  }
});

test('a stored auction contains the actual losing offers and can replay without dispatch', () => {
  const s = Sim.create({ policy: 'auction' });
  const record = Sim.record(Sim.seek(s, 120));
  const bids = record.decisions[0].rounds[0].offers.filter((b) => b.alert === 3);
  assert.equal(bids.length, 3);
  const rules = require('./dispatch.js');
  const original = rules.assign;
  try {
    rules.assign = () => {
      throw Error('dispatch invoked during replay');
    };
    assert.deepEqual(Sim.replay(record, 120), s);
  } finally {
    rules.assign = original;
  }
});

test('a fractional cell cost is the same in quotes and travel debits', () => {
  const state = Sim.create({ drain: 2 / 3 });
  const r = { id: 1, cell: Sim.docks[0], battery: 29 };
  const trip = Sim.quote(r, { cell: r.cell + 12 }, state.config);
  let charge = 29;
  for (let i = 0; i < 24; i++) charge = Math.round((charge - state.config.drain) * 1e9) / 1e9;
  assert.equal(trip.remaining, charge - Sim.scanTime * Sim.scanDrain);
});

test('one scenario feeds independent runs regardless of benchmark order', () => {
  const order = Object.keys(Sim.policies);
  const forward = Sim.compare({}, Sim.seeds, order);
  const reverse = Sim.compare({}, [...Sim.seeds].reverse(), [...order].reverse());
  for (const policy of order) {
    assert.deepEqual(forward[policy].runs, reverse[policy].runs.reverse());
    assert.deepEqual(forward[policy].total, reverse[policy].total);
    assert.deepEqual(
      forward[policy].runs.map((run) => run.scenarioId),
      forward.nearest.runs.map((run) => run.scenarioId)
    );
  }
  const input = Sim.scenario();
  const a = Sim.fromScenario(input, 'auction'),
    b = Sim.fromScenario(input, 'battery');
  assert.equal(a.scenario, b.scenario);
  const untouched = structuredClone(b);
  Sim.seek(a, a.end);
  assert.deepEqual(b, untouched);
});

test('repeating a run reproduces all frames, assignments, bids, outcomes and metrics', () => {
  for (const policy of Object.keys(Sim.policies)) {
    const build = () => Sim.record(Sim.seek(Sim.create({ policy }), 600));
    const first = build();
    assert.deepEqual(build(), first);
    for (const time of [0, 83, 106, 420, 600]) {
      const live = Sim.seek(Sim.create({ policy }), time);
      assert.deepEqual(Sim.replay(first, time), live);
    }
  }
});

test('a return failure stays linked to the robot’s last closed alert without reopening it', () => {
  const s = Sim.seek(Sim.create({ policy: 'nearest' }), 106);
  const failure = s.events.find((e) => e.id === 6 && e.kind === 'fault');
  assert.equal(failure.relatedAlert, 21);
  assert.equal(s.alerts[20].status, 'confirmed');
  assert.equal(s.alerts[20].finishedBy, 6);
});
test('a historical view cannot alter a subsequent replay', () => {
  const record = Sim.record(Sim.seek(Sim.create({ policy: 'nearest' }), 106));
  const before = structuredClone(record);
  const view = Sim.replay(record, 83);
  assert.ok(Object.isFrozen(view.robots[5].trip));
  assert.ok(Object.isFrozen(view.events[0]));
  assert.ok(Object.isFrozen(view.decisions[0].units[0]));
  view.robots[5].cell = 0;
  assert.deepEqual(record, before);
});

test('overloaded fleet keeps every unfinished report in the backlog', () => {
  const input = Sim.scenario({ seed: 17, rate: 24, fleet: 1, duration: 5 });
  for (const policy of Object.keys(Sim.policies)) {
    const s = Sim.fromScenario(input, policy);
    const initial = Sim.metrics(s).open;
    while (Sim.step(s)) {
      const arrivals = input.jobs.filter((a) => a.time <= s.time).length;
      const m = Sim.metrics(s);
      assert.equal(m.confirmed + m.falseAlarms + m.open, arrivals);
      assert.ok(s.alerts.filter((a) => a.status === 'assigned').length <= 1);
    }
    assert.ok(Sim.metrics(s).open > initial);
    assert.deepEqual(
      s.alerts.map((a) => a.id),
      input.jobs.map((a) => a.id)
    );
  }
});

test('a truncated or inconsistent recording cannot be used for a comparison', () => {
  const state = Sim.create({ duration: 1 });
  const record = Sim.record(Sim.seek(state, 60));
  assert.ok(Sim.validateRecord(record));
  for (const patch of [
    { frames: record.frames.slice(1) },
    { config: { ...record.config, seed: 17 } },
    { events: [] },
    { metrics: { ...record.metrics, open: 10000 } }
  ])
    assert.equal(Sim.validateRecord({ ...record, ...patch }), false);
});
