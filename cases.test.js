const test = require('node:test');
const assert = require('node:assert/strict');
const Sim = require('./sim.js');

// Positions are offsets along the clear aisle east of the west charger.
const west = Sim.docks[0];
function run(policy, positions, report, drain = 2) {
  const input = Sim.scenario({ fleet: positions.length, duration: 1, drain, reserve: 10 });
  const robots = positions.map(([offset, battery], i) => ({ id: i + 1, cell: west + offset, battery }));
  const jobs = [
    { id: 1, cell: west + 10, type: 'Spill', severity: 2, confidence: 70, time: 0, real: true, ...report }
  ];
  return Sim.fromScenario({ ...input, robots, jobs }, policy);
}

test('a failed return leaves the completed inspection closed', () => {
  // Robot 1 can pay 16 for travel and 3 for inspection, but lacks 20 for the return.
  for (const policy of Object.keys(Sim.policies)) {
    const s = run(policy, [
      [2, 30],
      [0, 100]
    ]);
    const naive = policy === 'nearest';
    assert.equal(s.alerts[0].owner, naive ? 1 : 2);
    Sim.seek(s, s.end);
    assert.equal(s.alerts[0].status, 'confirmed');
    assert.equal(s.alerts[0].finished, naive ? 14 : 16);
    assert.equal(s.events.filter((e) => e.kind === 'assigned').length, 1);
    assert.equal(Sim.metrics(s).stranded, Number(naive));
    if (naive) assert.equal(s.firstFailure.end, 20);
  }
});

test('actual return charge matches the reserve boundary, and a rejected trip waits for recharge', () => {
  // Twenty steps at 2 points each, a 3-point inspection and a 10-point reserve.
  for (const policy of ['battery', 'priority', 'auction']) {
    for (const battery of [52.5, 53, 53.5]) {
      const s = run(policy, [[0, battery]]);
      const robot = s.robots[0];
      if (battery < 53) {
        Sim.seek(s, 9);
        assert.equal(robot.mode, 'charge');
        assert.equal(s.alerts[0].status, 'waiting');
        Sim.step(s);
        assert.equal(s.alerts[0].owner, 1);
        assert.equal(robot.trip.assignedAt, 10);
      } else {
        Sim.seek(s, 26);
        assert.equal(robot.mode, 'charge');
        assert.equal(robot.cell, west);
        assert.equal(robot.battery, battery - 43);
        assert.equal(s.energy, 43);
      }
    }
  }
});

test('an interrupted inspection is requeued until another robot can start it from scratch', () => {
  const s = run(
    'nearest',
    [
      [0, 26],
      [0, 10]
    ],
    { cell: west + 6 },
    4
  );
  const [failed, backup] = s.robots;
  Sim.seek(s, 10);
  assert.equal(failed.mode, 'inspect');
  assert.equal(failed.left, 2);
  Sim.step(s);
  assert.equal(failed.mode, 'stranded');
  assert.equal(failed.task, null);
  assert.equal(s.energy, 26);
  assert.equal(s.alerts[0].owner, null);
  assert.equal(s.alerts[0].status, 'waiting');
  Sim.seek(s, 18);
  assert.equal(s.alerts[0].owner, backup.id);
  assert.equal(backup.left, Sim.scanTime);
  Sim.seek(s, s.end);
  assert.equal(s.alerts[0].finished, 30);
  assert.equal(Sim.metrics(s).confirmed, 1);
  assert.equal(failed.cell, west + 6);
  assert.equal(failed.mode, 'stranded');
});

test('changing only hidden truth changes the inspection result, never the pre-reveal trace', () => {
  for (const policy of Object.keys(Sim.policies)) {
    const [real, falseAlarm] = [true, false].map((truth) =>
      Sim.seek(run(policy, [[0, 100]], { real: truth, cell: west + 2 }), 7)
    );
    assert.deepEqual(real.decisions, falseAlarm.decisions);
    assert.deepEqual(real.frames, falseAlarm.frames);
    assert.deepEqual(real.events, falseAlarm.events);
    assert.equal(real.alerts[0].status, 'assigned');
    Sim.step(real);
    Sim.step(falseAlarm);
    assert.equal(real.alerts[0].status, 'confirmed');
    assert.equal(falseAlarm.alerts[0].status, 'false');
  }
});

test('an impossible alert inside a rack stays open with no fictitious travel or confirmations', () => {
  const [rack] = Sim.blocked;
  for (const policy of Object.keys(Sim.policies)) {
    const s = run(policy, [[0, 100]], { cell: rack });
    const m = Sim.metrics(Sim.seek(s, s.end));
    assert.equal(s.alerts[0].status, 'waiting');
    assert.equal(m.unresolvedReal, 1);
    assert.equal(m.energy, 0);
    assert.equal(m.coverage, 0);
    assert.equal(m.energyPerConfirmed, null);
  }
});

test('the cutoff counts only inspections paid in full, including the very last tick', () => {
  for (const time of [54, 55]) {
    const s = run('battery', [[0, 100]], { cell: west, time });
    const m = Sim.metrics(Sim.seek(s, s.end));
    const done = time === 54;
    assert.equal(m.confirmed, Number(done));
    assert.equal(m.open, Number(!done));
    assert.equal(m.mean, done ? 6 : null);
    assert.equal(m.energy, done ? 3 : 2.5);
    assert.equal(s.robots[0].mode, done ? 'idle' : 'inspect');
    assert.equal(Sim.step(s), false);
  }
});
