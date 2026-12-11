const test = require('node:test');
const assert = require('node:assert/strict');
const Sim = require('./sim.js');
const store = require('./history.js');

// Node lacks IndexedDB, so these tests exercise the same storage API in tab-only mode.
test('saving a checkpoint freezes the scenario and events before the next tick', async () => {
  const state = Sim.create({ policy: 'auction', seed: 17, duration: 2 });
  Sim.seek(state, 27);
  const before = structuredClone(Sim.record(state));
  const saving = store.save(state);
  Sim.seek(state, state.end);
  const summary = await saving;
  assert.equal(summary.time, 27);
  assert.ok(store.compatible(summary));
  const loaded = await store.load(summary.id);
  assert.deepEqual(loaded.events, before.events);
  assert.deepEqual(loaded.scenario, before.scenario);
  assert.deepEqual(loaded.decisions, before.decisions);
  assert.deepEqual(loaded.frames, before.frames);
  assert.equal(summary.scenarioId, loaded.scenarioId);
  assert.deepEqual(loaded.metrics, before.metrics);
  loaded.events.length = 0;
  summary.config.seed = 1000;
  const pristine = await store.load(summary.id);
  assert.equal(pristine.config.seed, 17);
  assert.deepEqual(pristine.events, before.events);
});

test('the history list contains independent summaries, not heavy replay payloads', async () => {
  const state = Sim.create({ duration: 1 });
  Sim.seek(state, state.end);
  const [a, b] = await Promise.all([store.save(state), store.save(state)]);
  assert.notEqual(a.id, b.id);
  const rows = (await store.list()).filter((row) => [a.id, b.id].includes(row.id));
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.format, 2);
    assert.ok(Number.isSafeInteger(row.createdAt));
    assert.equal(row.time, state.end);
    assert.equal(row.end, state.end);
    assert.equal(row.events, undefined);
    assert.equal(row.scenario, undefined);
    assert.equal(row.frames, undefined);
    assert.equal(row.decisions, undefined);
    assert.equal(row.metrics.verificationTimes, undefined);
    assert.equal(row.metrics.confirmed, Sim.metrics(state).confirmed);
  }
});

test('legacy results remain read-only, and invalid references cannot start a replay', async () => {
  const item = await store.save(Sim.create());
  const legacy = { ...item, modelVersion: '1.0', policyVersion: '1.0' };
  delete legacy.format;
  assert.equal(store.compatible(legacy), false);
  assert.equal(store.compatible({ ...item, format: 999 }), false);
  assert.equal(store.compatible({ ...item, config: null }), false);
  assert.equal(store.compatible(null), false);
  assert.equal(await store.load('missing-run'), null);
  assert.equal(await store.load(null), null);
});

test('a saved completed run replays earlier robot states after live parameters change', async () => {
  const state = Sim.create({ seed: 42, policy: 'nearest', duration: 2 });
  const frames = [0, 37, 83, 106, state.end].map((time) => {
    Sim.seek(state, time);
    return { time, robots: structuredClone(state.robots), metrics: Sim.metrics(state) };
  });
  const saved = await store.save(state);
  Sim.seek(Sim.create({ seed: 83, policy: 'auction', fleet: 1 }), 90);
  const record = await store.load(saved.id);
  for (const frame of frames) {
    const replay = Sim.replay(record, frame.time);
    assert.equal(replay.time, frame.time);
    assert.deepEqual(replay.robots, frame.robots);
    assert.deepEqual(Sim.metrics(replay), frame.metrics);
  }
});
