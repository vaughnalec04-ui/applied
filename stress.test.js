const test = require('node:test');
const assert = require('node:assert/strict');
const Sim = require('./sim.js');

// Keep the test generator independent of the simulation's alert stream.
function scenarios(count) {
  let seed = 0x217a354e;
  function sample(size) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % size;
  }
  return Array.from({ length: count }, () => ({
    seed: sample(2 ** 31),
    duration: 1 + sample(5),
    fleet: 1 + sample(8),
    rate: sample(31),
    falseRate: sample(21) * 5,
    drain: (1 + sample(8)) / 2,
    reserve: sample(7) * 5
  }));
}

function checkFleet(run) {
  const owners = new Map();
  for (const r of run.robots) {
    assert.ok(r.battery >= 0 && r.battery <= Sim.capacity);
    assert.ok(!Sim.blocked.has(r.cell) && r.cell >= 0 && r.cell < Sim.width * Sim.height);
    assert.equal(
      Object.values(r.seconds).reduce((sum, n) => sum + n, 0),
      run.time
    );
    assert.equal(r.task !== null, r.mode === 'travel' || r.mode === 'inspect');
    assert.equal(r.trip === null, r.task === null);
    assert.equal(r.path.length > 0, r.mode === 'travel' || r.mode === 'return');
    if (r.mode === 'charge') assert.ok(Sim.docks.includes(r.cell));
    if (r.mode === 'return') assert.ok(Sim.docks.includes(r.path.at(-1)));
    if (r.task !== null) {
      assert.ok(!owners.has(r.task));
      owners.set(r.task, r.id);
      assert.equal(r.trip.alert, r.task);
      assert.equal(r.path.at(-1) ?? r.cell, run.alerts[r.task - 1].cell);
      assert.ok(r.left > 0 && r.left <= Sim.scanTime);
    }
    if (run.config.policy === 'nearest') continue;
    assert.notEqual(r.mode, 'stranded');
    if (!r.path.length && r.task === null) continue;
    const goal = r.path.at(-1) ?? r.cell;
    const cells = r.path.length + Math.min(...Sim.docks.map((d) => Sim.distance(goal, d)));
    const scan = r.task === null ? 0 : r.left * Sim.scanDrain;
    assert.ok(r.battery >= cells * run.config.drain + scan + run.config.reserve);
  }

  for (const a of run.alerts) {
    assert.ok(a.time <= run.time);
    assert.equal(a.owner, owners.get(a.id) ?? null);
    assert.equal(a.status === 'assigned', owners.has(a.id));
    if (a.status === 'assigned' || a.status === 'waiting') {
      assert.equal(a.finished, undefined);
      continue;
    }
    assert.equal(a.status, a.real ? 'confirmed' : 'false');
    assert.ok(a.finished >= a.time + Sim.scanTime && a.finished <= run.time);
  }
}

function checkAction(before, after, run) {
  const moving = before.mode === 'travel' || before.mode === 'return';
  const scanning = before.mode === 'inspect';
  const cost = moving ? run.config.drain : scanning ? Sim.scanDrain : 0;
  const failed = cost > before.battery;
  assert.equal(after.mode === 'stranded', before.mode === 'stranded' || failed);
  const action = failed ? 'stranded' : before.mode;
  for (const mode in before.seconds) {
    assert.equal(after.seconds[mode], before.seconds[mode] + Number(mode === action));
  }

  const dx = Math.abs(Sim.x(after.cell) - Sim.x(before.cell));
  const dy = Math.abs(Sim.y(after.cell) - Sim.y(before.cell));
  assert.equal(dx + dy, Number(moving && !failed));
  const used = failed ? 0 : cost;
  const charge = before.mode === 'charge' ? Sim.chargeRate : 0;
  assert.equal(after.battery, Math.min(Sim.capacity, before.battery + charge - used));
  if (before.task !== null) {
    const report = run.alerts[before.task - 1];
    if (failed) {
      // A different robot may claim it within the same dispatch step.
      assert.notEqual(report.owner, after.id);
      assert.ok(report.status === 'waiting' || report.status === 'assigned');
    } else if (scanning && before.left === 1) {
      assert.equal(report.finished, run.time);
    } else {
      assert.equal(after.task, before.task);
      assert.equal(after.left, scanning ? before.left - 1 : Sim.scanTime);
    }
  }
  return used;
}

test('seeded sweep checks ownership, movement, time accounting and energy on every tick', (t) => {
  let runs = 0,
    ticks = 0,
    robotTicks = 0;
  for (const config of scenarios(64)) {
    for (const policy of Object.keys(Sim.policies)) {
      const run = Sim.create({ ...config, policy });
      let energy = 0;
      try {
        checkFleet(run);
        for (let time = 1; time <= run.end; time++) {
          const before = run.robots.map((r) => ({ ...r, seconds: { ...r.seconds } }));
          Sim.step(run);
          assert.equal(run.time, time);
          checkFleet(run);
          for (const [index, robot] of run.robots.entries()) {
            energy += checkAction(before[index], robot, run);
            robotTicks++;
          }
          assert.equal(run.energy, energy);
          ticks++;
        }
        assert.equal(Sim.step(run), false);
        assert.equal(run.alerts.length, run.jobs.length);
        runs++;
      } catch (err) {
        t.diagnostic(JSON.stringify({ ...config, policy, time: run.time }));
        throw err;
      }
    }
  }
  t.diagnostic(`${runs} runs, ${ticks} simulation ticks, ${robotTicks} robot-seconds`);
});
