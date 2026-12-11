/* global Sim, View */
// Reporting consumes the trace and the evaluation results. It never calls a policy.
const Reports = (() => {
  const $ = (id) => document.getElementById(id);
  const { two, clock, modes } = View;
  const label = { waiting: 'Waiting', assigned: 'Assigned', false: 'False alarm', confirmed: 'Confirmed' };
  const unit = (id) => 'R' + two(id);
  const number = (value) => value.toLocaleString('en-US', { maximumFractionDigits: 1 });
  const rows = [
    ['confirmed', 'Verified / genuine', (m) => m.confirmed + ' / ' + m.real],
    ['coverage', 'Coverage', '%'],
    ['verifiedSevere', 'Severity 3 verified', (m) => m.verifiedSevere + ' / ' + m.severe],
    ['weightedCoverage', 'Severity-weighted coverage', '%'],
    ['unresolvedReal', 'Unresolved genuine'],
    ['falseAlarms', 'False alarms inspected'],
    ['open', 'Open alerts'],
    ['stranded', 'Robots stranded'],
    ['mean', 'Mean verification', 's'],
    ['median', 'Median verification', 's'],
    ['p95', 'P95 verification', 's'],
    ['energy', 'Energy used', ' pts'],
    ['energyPerConfirmed', 'Energy / verified', ' pts'],
    ['utilization', 'Mission utilization', '%'],
    ['travel', 'Travel to alert', 's'],
    ['inspect', 'Inspection', 's'],
    ['return', 'Return to dock', 's'],
    ['charge', 'Charging', 's'],
    ['idle', 'Idle', 's'],
    ['strandedTime', 'Stranded time', (m) => number(m.seconds.stranded) + 's']
  ];
  function table(columns) {
    const header = columns.map((c) => `<th>${c.title}</th>`).join('');
    const body = rows.map(([key, name, format]) => {
      const values = columns.map(({ metrics: m }) => {
        const value = Object.hasOwn(m, key) ? m[key] : m.seconds[key];
        const text =
          typeof format === 'function' ? format(m) : value === null ? '—' : number(value) + (format || '');
        return `<td class="${key === 'stranded' && value ? 'danger' : ''}">${text}</td>`;
      });
      return `<tr data-metric="${key}" class="${['mean', 'energy', 'travel'].includes(key) ? 'group' : ''}"><th scope="row">${name}</th>${values.join('')}</tr>`;
    });
    $('results').scrollTop = 0;
    $('results').innerHTML =
      `<table><thead><tr><th>Simulation evaluation</th>${header}</tr></thead><tbody>${body.join('')}</tbody></table>`;
    $('definitions').textContent =
      'Coverage uses simulated ground truth for every arrived incident. Verification runs from report to confirmation and excludes unresolved incidents. Open includes active work. Utilization counts outbound travel and inspection over all robot-seconds. Times by activity are fleet totals. A dash means no observations.';
  }
  function benchmark(config, onFailure) {
    const result = Sim.compare(config);
    $('reportTitle').textContent = 'Compare policies';
    $('reportContext').classList.remove('warning');
    $('scope').hidden = false;
    function show(seed) {
      const all = seed === null;
      $('scope').replaceChildren();
      for (const value of [...Sim.seeds, null]) {
        const button = document.createElement('button');
        button.textContent = value === null ? 'All seeds' : 'Seed ' + value;
        button.setAttribute('aria-pressed', seed === value);
        button.onclick = () => show(value);
        $('scope').append(button);
      }
      $('reportContext').textContent =
        `${all ? '3 runs per policy · pooled' : 'Same inputs per policy'} · ${config.fleet} robots · ${config.duration} min · ${config.rate} alerts/min · ${config.falseRate}% false · ${config.drain} pts/cell · ${config.reserve}% reserve`;
      table(
        Object.entries(result).map(([policy, r]) => ({
          title: Sim.policies[policy],
          metrics: all ? r.total : r.runs.find((run) => run.seed === seed).metrics
        }))
      );
      const failure = result.nearest.runs.find((run) => run.seed === seed)?.firstFailure;
      $('failure').hidden = !failure;
      if (failure) {
        $('failure').innerHTML =
          `<span>Nearest stranded ${unit(failure.robot)} at ${clock(failure.end)}.</span>
         <button>View assignment at ${clock(failure.start)}</button>`;
        $('failure').querySelector('button').onclick = () => onFailure(failure);
      }
    }
    show(config.seed);
  }
  function saved(records) {
    $('scope').hidden = $('failure').hidden = true;
    $('reportTitle').textContent = 'Compare saved runs';
    const [a, b] = records;
    const paired = JSON.stringify(a.scenario) === JSON.stringify(b.scenario);
    $('reportContext').textContent = paired
      ? 'Both runs used identical inputs.'
      : 'Inputs differ. These results cannot isolate the effect of policy.';
    $('reportContext').classList.toggle('warning', !paired);
    table(
      records.map((item) => {
        const c = item.config;
        const title = `${Sim.policies[c.policy]} v${item.policyVersion} · Seed ${c.seed}
      <small>${c.fleet} robots · ${c.duration} min · ${c.rate}/min · ${c.falseRate}% false<br>${c.drain} pts/cell · ${c.reserve}% reserve · ${item.id.slice(0, 6)}</small>`;
        return { title, metrics: item.metrics };
      })
    );
  }

  function verdict(d, job, robot, trip, policy) {
    if (robot.mode !== 'idle') return modes[robot.mode];
    if (robot.battery <= Sim.lowCharge) return 'Below dispatch threshold';
    if (policy !== 'nearest' && !trip.feasible) return 'Declined · reserve';
    const notes = [];
    for (const round of d.rounds) {
      const award = round.winners.find((w) => w.robot === robot.id);
      const offer = round.offers.find((o) => o.robot === robot.id);
      if (offer) {
        const target = ' on #' + offer.alert;
        const outcome = award ? ' · won' : ' · lost';
        notes.push(`Round ${round.round} · ${offer.bid.toFixed(5)}${target}${outcome}`);
      } else if (award) {
        notes.push(award.alert === job.id ? 'Assigned' : 'Assigned #' + award.alert);
      }
      if (award || round.winners.some((w) => w.alert === job.id)) break;
    }
    return notes.join('<br>') || 'Eligible · unassigned';
  }
  function why(d, job, policy) {
    const round = d.rounds.find((r) => r.winners.some((w) => w.alert === job.id));
    if (!round) return 'No award at this decision. The report stays in the queue.';
    const w = round.winners.find((pair) => pair.alert === job.id);
    const winner = unit(w.robot);
    if (policy === 'auction') {
      const offers = round.offers.filter((o) => o.alert === job.id);
      const best = offers.find((o) => o.robot === w.robot);
      const tied = offers.some((o) => o.robot !== w.robot && o.bid === best.bid);
      const reason = tied
        ? 'equal bids, lower robot ID'
        : offers.length === 1
          ? 'only bid'
          : 'highest of ' + offers.length + ' bids';
      return `${winner} won round ${round.round} with ${best.bid.toFixed(5)} · ${reason}.`;
    }
    const reason =
      policy === 'priority'
        ? 'highest remaining priority score of ' + w.score.toFixed(4)
        : policy === 'nearest'
          ? 'shortest available route, ignoring reserve'
          : 'shortest remaining route within budget';
    return winner + ' assigned · ' + reason + '.';
  }
  function decision(d, job, config) {
    const body = d.units.map((r) => {
      const trip = Sim.quote(r, job, config);
      const available = r.mode === 'idle' && r.battery > Sim.lowCharge;
      const won = d.rounds.some((round) =>
        round.winners.some((w) => w.robot === r.id && w.alert === job.id)
      );
      return `<tr class="${won ? 'winner' : ''}"><td>${unit(r.id)}</td><td>${r.battery}%</td>
      <td>${available ? trip.steps + ' + ' + trip.back : '—'}</td><td>${available ? trip.remaining + '%' : '—'}</td>
      <td>${verdict(d, job, r, trip, config.policy)}</td></tr>`;
    });
    $('bids').innerHTML = `<h3>${why(d, job, config.policy)}</h3>
    <div class="scroll"><table><thead><tr><th>Robot</th><th>Charge</th><th>Out + back</th><th>Projected at dock</th><th>${config.policy === 'auction' ? 'Submitted bids' : 'Decision'}</th></tr></thead>
    <tbody>${body.join('')}</tbody></table></div>
    <p>Dock estimate includes the scan and both legs for #${job.id}. ${config.policy === 'nearest' ? 'Nearest ignores this check.' : 'Required reserve is ' + config.reserve + '%.'}</p>`;
  }
  function inspect(state, id) {
    const job = state.alerts[id - 1];
    const choices = state.decisions.filter((d) => d.waiting.includes(id)).reverse();
    const decisionTime = choices.length === 1 ? ' · Decision ' + clock(choices[0].time) : '';
    $('alertInfo').textContent =
      `${Sim.policies[state.config.policy]} · Reported ${clock(job.time)}${decisionTime} · Cell (${Sim.x(job.cell)}, ${Sim.y(job.cell)}) · Severity ${job.severity}/3 · Sensor score ${job.confidence}%`;
    $('decisionPicker').hidden = choices.length < 2;
    $('decisionChoice').replaceChildren(...choices.map((d, i) => new Option(clock(d.time), i)));
    $('decisionChoice').onchange = () =>
      decision(choices[Number($('decisionChoice').value)], job, state.config);
    if (choices.length) decision(choices[0], job, state.config);
    else $('bids').textContent = 'Waiting for an available robot. No robot has evaluated this report yet.';
    const events = state.events
      .filter((e) => e.alert === id || e.relatedAlert === id)
      .map(
        (e) =>
          `<div class="event ${e.kind}"><time>${clock(e.time)}</time><b>${unit(e.id)}</b><span>${e.text}${e.relatedAlert ? ' · return failed' : e.kind === 'fault' ? ' · requeued' : ''}</span></div>`
      );
    $('outcome').innerHTML =
      events.join('') || `<p>Waiting for ${state.time - job.time}s · no assignment</p>`;
  }
  function alerts(state, id) {
    const select = $('alertChoice');
    select.replaceChildren(
      ...state.alerts.map((a) => new Option(`#${a.id} · ${a.type} · ${label[a.status]}`, a.id))
    );
    select.value = id;
    select.onchange = () => inspect(state, Number(select.value));
    inspect(state, id);
  }
  return { benchmark, saved, alerts };
})();
