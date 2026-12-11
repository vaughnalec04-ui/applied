const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const Sim = require('./sim.js');
const Dispatch = require('./dispatch.js');
const Experiments = require('./experiments.js');
const Statistics = require('./statistics.js');
const store = require('./history.js');

test('seeds are reproducible, unique and inside the generator space', () => {
  const { seeds } = Experiments;
  assert.deepEqual(seeds({ list: ' 83,\n 0  4294967295, 42 ' }), [83, 0, 4294967295, 42]);
  assert.deepEqual(seeds({ first: 101, count: 3 }), [101, 102, 103]);
  const options = { first: 101, count: 250, dispersed: true };
  const dispersed = seeds(options);
  assert.deepEqual(dispersed, seeds(options));
  assert.equal(new Set(dispersed).size, 250);
  assert.ok(dispersed.every((n) => n === n >>> 0));
  assert.notEqual(dispersed[0], options.first);
  for (const list of ['', '12,,34', '1,', '12.5', '-1', '1 01', '4294967296'])
    assert.throws(() => seeds({ list }));
  for (const [first, count] of [
    [0, 0],
    [0, 251],
    [1, 1.5],
    [4294967295, 2]
  ])
    assert.throws(() => seeds({ first, count }));
});

test('batch execution validates the plan and can cancel before the next scenario', async () => {
  for (const ids of [[], ['no-such-policy'], ['toString']])
    assert.throws(() => Experiments.plan({}, [42], ids));
  assert.throws(() => Experiments.plan({ fleet: 9 }, [42], ['nearest']));
  const spec = Experiments.plan({}, [17, 42, 83], ['nearest', 'battery'], 'battery');
  const cancel = new AbortController();
  const progress = [];
  await assert.rejects(
    Experiments.compute(
      spec,
      (n) => {
        progress.push(n);
        cancel.abort();
      },
      cancel.signal
    ),
    { name: 'AbortError' }
  );
  assert.deepEqual(progress, [1]);
});

test('100 high-demand scenarios reproduce the independently measured benchmark', async () => {
  const config = { fleet: 3, duration: 5, rate: 23, falseRate: 35, drain: 1.5, reserve: 10 };
  const seeds = Experiments.seeds({ first: 101, count: 100 });
  const spec = Experiments.plan(config, seeds, ['priority', 'battery'], 'battery');
  const progress = [];
  const { priority, battery } = await Experiments.compute(spec, (n) => progress.push(n));
  assert.deepEqual(
    progress,
    seeds.map((_, i) => i + 1)
  );
  assert.deepEqual(
    priority.runs.map((r) => r.scenarioId),
    battery.runs.map((r) => r.scenarioId)
  );
  function measurements({ total: m }) {
    return [m.real, m.severe, m.confirmed, m.verifiedSevere, m.coverage.toFixed(1), m.mean.toFixed(1)];
  }
  assert.deepEqual(measurements(battery), [7693, 2589, 4124, 1404, '53.6', '57.3']);
  assert.deepEqual(measurements(priority), [7693, 2589, 3478, 1337, '45.2', '82.7']);
  const { wins, ties, losses, mean } = Statistics.paired(priority, battery, 'verifiedSevere');
  assert.deepEqual([wins, ties, losses, mean], [33, 20, 47, -0.67]);
});

test('cumulative latency includes the threshold and excludes unresolved reports', () => {
  const metrics = { confirmed: 4, verificationTimes: [6, 10, 30, 31], unresolvedReal: 2 };
  assert.equal(Statistics.verifiedBy(metrics, 5), 0);
  assert.equal(Statistics.verifiedBy(metrics, 30), 75);
  assert.equal(Statistics.verifiedBy(metrics, 31), 100);
  assert.equal(Statistics.verifiedBy({ confirmed: 0, verificationTimes: [] }, 60), null);
});

test('saved experiments retain every input and measurement without creating replay traces', async () => {
  const spec = Experiments.plan({ duration: 1 }, [17, 78], ['priorityAuction', 'priority'], 'priority');
  const results = Sim.compare(spec.config, spec.seeds, spec.policies);
  const json = await Experiments.runToJSON(spec, () => {}, new AbortController().signal);
  const item = await store.saveExperiment(spec, json);
  assert.deepEqual(item.results, results);
  const copy = await store.loadExperiment(item.id);
  assert.deepEqual(copy, item);
  assert.deepEqual(copy.versions, { priorityAuction: '1.0', priority: '1.0' });
  assert.equal(copy.modelVersion, Sim.modelVersion);
  assert.equal(copy.baseline, 'priority');
  assert.equal((await store.experiments())[0].id, item.id);
  assert.equal(await store.load(item.id), null);
  copy.versions.priority = '0.9';
  assert.equal(Experiments.current(copy), false);
  await assert.rejects(Experiments.compute(copy), /version changed/);
  assert.deepEqual(await store.loadExperiment(item.id), item);
});

test('a compatible trace replays under a newer policy revision with dispatch disabled', async () => {
  const run = Sim.seek(Sim.create({ policy: 'auction', duration: 2 }), 120);
  const saved = await store.save(run);
  const record = await store.load(saved.id);
  const newer = runInNewContext(readFileSync(require.resolve('./sim.js'), 'utf8') + '\nSim', {
    Dispatch: {
      ...Dispatch,
      policyVersions: { ...Dispatch.policyVersions, auction: '9.0' },
      assign() {
        throw Error('unexpected dispatch');
      }
    },
    Warehouse: require('./scenario.js'),
    Metrics: require('./metrics.js')
  });
  assert.ok(newer.validateRecord(record));
  assert.equal(newer.supports({ ...record, format: record.format + 1 }), false);
  assert.equal(newer.supports({ ...record, modelVersion: '9.0' }), false);
  assert.equal(newer.supports({ ...record, policyVersion: '' }), false);
  assert.equal(newer.validateRecord({ ...record, frames: record.frames.slice(0, 3) }), false);
  for (const time of [0, 83, 120]) {
    const original = Sim.seek(Sim.create(run.config), time);
    assert.deepEqual(structuredClone(newer.replay(record, time)), original);
  }
});
