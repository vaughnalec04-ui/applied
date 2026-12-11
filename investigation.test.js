const test = require('node:test');
const assert = require('node:assert/strict');
const Sim = require('./sim.js');
const { summarize } = require('./investigation.js');

test('same report across policies separates the confirmed inspection from its failed return', () => {
  const input = Sim.scenario({ seed: 42 });
  const nearest = summarize(Sim.seek(Sim.fromScenario(input, 'nearest'), 120), 21);
  const battery = summarize(Sim.record(Sim.seek(Sim.fromScenario(input, 'battery'), 120)), 21);
  assert.deepEqual(nearest.report, battery.report);
  assert.equal(nearest.status, 'confirmed');
  assert.deepEqual(nearest.attempts, [
    {
      robot: 6,
      assignedAt: 83,
      battery: 28,
      projectedCost: 52.5,
      remaining: -24.5,
      inspectionAt: 98,
      finishedAt: 104,
      outcome: 'confirmed',
      energy: 25.5,
      failure: { robot: 6, time: 106, phase: 'return' }
    }
  ]);
  const [decline] = battery.rejections;
  assert.deepEqual(
    [decline.robot, decline.time, decline.reason, decline.remaining, decline.dockedAt, decline.dockBattery],
    [6, 83, 'reserve', -24.5, 92, 14.5]
  );
  const [award] = battery.attempts;
  assert.deepEqual(
    [
      award.robot,
      award.assignedAt,
      award.finishedAt,
      award.outcome,
      award.projectedCost,
      award.energy,
      award.failure
    ],
    [5, 89, 113, 'confirmed', 57, 30, null]
  );
});

test('unseen alerts, unfinished work and later failures stay outside the recorded prefix', () => {
  const state = Sim.create({ policy: 'nearest' });
  assert.equal(summarize(state, 21), null);
  assert.equal(summarize(Sim.seek(state, 79), 21).status, 'waiting');
  const checkpoint = Sim.record(Sim.seek(state, 102));
  const evidence = summarize(checkpoint, 21);
  assert.equal('real' in evidence.report, false);
  assert.equal(evidence.status, 'assigned');
  const [attempt] = evidence.attempts;
  assert.deepEqual(
    [attempt.inspectionAt, attempt.finishedAt, attempt.outcome, attempt.failure, attempt.energy],
    [98, null, null, null, 24.5]
  );
  const complete = Sim.record(Sim.seek(state, 120));
  assert.deepEqual(summarize(Sim.replay(complete, 102), 21), evidence);
  assert.equal(summarize(Sim.replay(complete, 104), 21).attempts[0].failure, null);
  assert.equal(summarize(Sim.replay(complete, 106), 21).attempts[0].failure.time, 106);
  const battery = Sim.seek(Sim.create(), 87);
  assert.equal(summarize(battery, 21).rejections[0].dockedAt, null);
});

test('each attempt owns its own energy and failure after a requeue', () => {
  const input = Sim.scenario({ fleet: 2, duration: 1, drain: 4 });
  const cell = Sim.docks[0];
  const robots = [
    { id: 1, cell, battery: 26 },
    { id: 2, cell, battery: 10 }
  ];
  const jobs = [
    { id: 1, cell: cell + 6, time: 0, type: 'Spill', severity: 2, confidence: 50, real: false }
  ];
  const run = Sim.fromScenario({ ...input, robots, jobs }, 'nearest');
  const evidence = summarize(Sim.seek(run, 60), 1);
  assert.equal(evidence.status, 'false');
  const [first, second] = evidence.attempts;
  assert.deepEqual(first.failure, { robot: 1, time: 11, phase: 'inspect' });
  assert.deepEqual([first.outcome, first.finishedAt, first.energy], [null, null, 26]);
  assert.deepEqual(
    [second.robot, second.assignedAt, second.finishedAt, second.energy, second.outcome],
    [2, 18, 30, 27, 'false']
  );
});

test('an earlier revision retains actual auction losses and rebids even without a compatible quote model', () => {
  const record = Sim.record(Sim.create({ policy: 'auction' }));
  const earlier = { ...record, policyVersion: '0.1', modelVersion: '0.5' };
  const evidence = summarize(earlier, 3);
  const lost = evidence.decisions.find((r) => r.robot === 5);
  const [bid, rebid] = lost.offers;
  assert.equal(lost.reason, 'outbid');
  assert.equal(lost.remaining, null);
  assert.deepEqual([bid.alert, bid.won, rebid.alert, rebid.won], [3, false, 1, true]);
  assert.equal(bid.bid, record.decisions[0].rounds[0].offers.find((o) => o.robot === 5).bid);
  assert.equal(evidence.attempts[0].remaining, 65.5);
});

test('a previous revision retains its awards without attributing current reserve rules', () => {
  const record = Sim.record(Sim.seek(Sim.create({ policy: 'battery' }), 120));
  const archived = summarize({ ...record, policyVersion: '0.9' }, 21);
  const decision = archived.decisions.find((row) => row.time === 83 && row.robot === 6);
  assert.equal(decision.remaining, -24.5);
  assert.equal(decision.reason, 'unassigned');
  assert.equal(archived.attempts[0].robot, 5);
  assert.equal(archived.attempts[0].finishedAt, 113);
});
