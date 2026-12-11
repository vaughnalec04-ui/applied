/* global Sim, View, Investigation */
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
  function benchmark(config, result, onFailure, onAlert) {
    const seeds = result.nearest.runs.map((run) => run.seed);
    $('batchOpen').hidden = false;
    $('reportTitle').textContent = 'Compare policies';
    $('reportContext').classList.remove('warning');
    $('scope').hidden = false;
    function show(seed) {
      const all = seed === null;
      $('compareAlert').hidden = all || !config.rate;
      $('compareAlert').onclick = () => onAlert(seed);
      $('scope').replaceChildren();
      for (const value of [...seeds, null]) {
        const button = document.createElement('button');
        button.textContent = value === null ? 'All seeds' : 'Seed ' + value;
        button.setAttribute('aria-pressed', seed === value);
        button.onclick = () => show(value);
        $('scope').append(button);
      }
      $('reportContext').textContent =
        `${all ? seeds.length + ' runs per policy · pooled' : 'Same inputs per policy'} · ${config.fleet} robots · ${config.duration} min · ${config.rate} alerts/min · ${config.falseRate}% false · ${config.drain} pts/cell · ${config.reserve}% reserve`;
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
  function saved(records, onAlert) {
    $('batchOpen').hidden = true;
    $('scope').hidden = $('failure').hidden = true;
    $('reportTitle').textContent = 'Compare saved runs';
    const [a, b] = records;
    const paired = JSON.stringify(a.scenario) === JSON.stringify(b.scenario);
    $('compareAlert').hidden = !paired || !a.scenario.jobs.length;
    $('compareAlert').onclick = () => onAlert(records);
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

  function verdict(d, job, robot, trip, policy, oldVersion) {
    if (robot.mode !== 'idle') return modes[robot.mode];
    if (robot.battery <= Sim.lowCharge) return 'Below dispatch threshold';
    if (!oldVersion && policy !== 'nearest' && !trip.feasible) return 'Declined · reserve';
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
    return notes.join('<br>') || (oldVersion ? 'No recorded award' : 'Eligible · unassigned');
  }
  function why(d, job, policy, oldVersion) {
    const round = d.rounds.find((r) => r.winners.some((w) => w.alert === job.id));
    if (!round) return 'No award at this decision. The report stays in the queue.';
    const w = round.winners.find((pair) => pair.alert === job.id);
    const winner = unit(w.robot);
    if (oldVersion) return winner + ' assigned in recorded round ' + round.round + '.';
    if (Sim.auctionPolicies.includes(policy)) {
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
    const reason = ['priority', 'marginCentral'].includes(policy)
      ? 'highest remaining score of ' + w.score.toFixed(4)
      : policy === 'nearest'
        ? 'shortest available route, ignoring reserve'
        : 'shortest remaining route within budget';
    return winner + ' assigned · ' + reason + '.';
  }
  function decision(d, job, config, oldVersion, container = $('bids')) {
    const body = d.units.map((r) => {
      const trip = Sim.quote(r, job, config);
      const available = r.mode === 'idle' && r.battery > Sim.lowCharge;
      const won = d.rounds.some((round) =>
        round.winners.some((w) => w.robot === r.id && w.alert === job.id)
      );
      return `<tr class="${won ? 'winner' : ''}"><td>${unit(r.id)}</td><td>${r.battery}%</td>
      <td>${available ? trip.steps + ' + ' + trip.back : '—'}</td><td>${available ? trip.remaining + '%' : '—'}</td>
      <td>${verdict(d, job, r, trip, config.policy, oldVersion)}</td></tr>`;
    });
    container.innerHTML = `<h3>${why(d, job, config.policy, oldVersion)}</h3>
    <div class="scroll"><table><thead><tr><th>Robot</th><th>Charge</th><th>Out + back</th><th>Projected at dock</th><th>${d.rounds.some((r) => r.offers.length) ? 'Submitted bids' : 'Decision'}</th></tr></thead>
    <tbody>${body.join('')}</tbody></table></div>
    <p>Dock estimate includes the scan and both legs for #${job.id}. ${oldVersion ? 'Recorded decision. Estimates use the matching simulation model.' : config.policy === 'nearest' ? 'Nearest ignores this check.' : 'Required reserve is ' + config.reserve + '%.'}</p>`;
  }
  function inspect(state, id, oldVersion) {
    const job = state.alerts[id - 1];
    const choices = state.decisions.filter((d) => d.waiting.includes(id)).reverse();
    const decisionTime = choices.length === 1 ? ' · Decision ' + clock(choices[0].time) : '';
    $('alertInfo').textContent =
      `${Sim.policies[state.config.policy]} · Reported ${clock(job.time)}${decisionTime} · Cell (${Sim.x(job.cell)}, ${Sim.y(job.cell)}) · Severity ${job.severity}/3 · Sensor score ${job.confidence}%`;
    $('decisionPicker').hidden = choices.length < 2;
    $('decisionChoice').replaceChildren(...choices.map((d, i) => new Option(clock(d.time), i)));
    $('decisionChoice').onchange = () =>
      decision(choices[Number($('decisionChoice').value)], job, state.config, oldVersion);
    if (choices.length) decision(choices[0], job, state.config, oldVersion);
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
  function alerts(state, id, oldVersion = false) {
    const select = $('alertChoice');
    select.replaceChildren(
      ...state.alerts.map((a) => new Option(`#${a.id} · ${a.type} · ${label[a.status]}`, a.id))
    );
    select.value = id;
    select.onchange = () => inspect(state, Number(select.value), oldVersion);
    inspect(state, id, oldVersion);
  }
  // This view runs only on explicit request. Historical comparisons consume
  // the selected traces directly, even when a policy revision has changed.
  function across(runs, id) {
    const first = runs[0];
    const choice = $('alertAcross');
    choice.replaceChildren(
      ...first.scenario.jobs
        .filter((job) => runs.every((run) => run.time >= job.time))
        .map((job) => new Option(`${job.id} · ${job.type} · ${clock(job.time)}`, job.id))
    );
    if (!choice.options.length) return;
    choice.value = id || 1;
    const historical = Boolean(first.policyVersion);
    $('traceDetail').open = false;
    $('traceSource').textContent =
      `Seed ${first.config.seed} · ${historical ? 'Saved recordings' : 'Fresh runs to ' + clock(first.end)}`;
    function display() {
      const selected = Number(choice.value);
      const summaries = runs.map((r) => Investigation.summarize(r, selected));
      const report = summaries[0].report;
      $('observed').textContent =
        `At report time · Cell (${Sim.x(report.cell)}, ${Sim.y(report.cell)}) · Severity ${report.severity}/3 · Sensor score ${report.confidence}%`;
      const body = [];
      const details = [];
      const choices = [];
      const budgets = new Map();
      for (const [i, summary] of summaries.entries()) {
        const name = Sim.policies[summary.policy] + (historical ? ' v' + runs[i].policyVersion : '');
        const source = runs[i];
        for (const d of source.decisions) {
          if (d.waiting.includes(selected)) choices.push({ source, d, name });
        }
        if (!summary.attempts.length)
          body.push(`<tr><td>${name}</td><td colspan="6">Unassigned at cutoff</td></tr>`);
        for (const a of summary.attempts) {
          const result = a.outcome ? label[a.outcome] : a.failure ? 'Interrupted' : 'Open';
          body.push(`<tr><td>${name}</td><td>${unit(a.robot)}</td><td>${clock(a.assignedAt)}</td><td>${a.finishedAt === null ? '—' : clock(a.finishedAt)}</td>
           <td>${result}</td><td>${a.energy}</td><td class="${a.remaining < 0 ? 'danger' : ''}">${a.remaining}%</td></tr>`);
          if (a.failure) {
            const failure = a.failure;
            details.push(
              `<p class="warning"><strong>${name}</strong> · ${clock(failure.time)} · ${unit(failure.robot)} stranded during ${failure.phase === 'return' ? 'the return trip' : failure.phase === 'travel' ? 'travel' : 'inspection'}.</p>`
            );
          }
        }
        const reasons = summary.rejections;
        if (reasons.length) {
          const d = reasons.find((r) => r.dockedAt !== null) ?? reasons[0];
          const budget =
            d.reason === 'reserve'
              ? `${d.remaining}% projected at dock, below ${runs[i].config.reserve}% reserve`
              : d.reason === 'low'
                ? 'below dispatch charge threshold'
                : 'unreachable';
          const recovery =
            d.dockedAt !== null ? ` Reached the dock at ${clock(d.dockedAt)} with ${d.dockBattery}%.` : '';
          const others = reasons.length > 1 ? ` (${reasons.length} exclusions)` : '';
          const reason = `${clock(d.time)} · ${unit(d.robot)} at ${d.battery}% · ${budget}.${recovery}${others}`;
          if (!budgets.has(reason)) budgets.set(reason, []);
          budgets.get(reason).push(name);
        }
      }
      $('traceTable').innerHTML =
        `<table><thead><tr><th>Policy</th><th>Robot</th><th>Assigned</th><th>Finished</th><th>Outcome</th><th>Spent</th><th>Dock charge</th></tr></thead><tbody>${body.join('')}</tbody></table>`;
      for (const [reason, names] of budgets)
        details.push(`<p><strong>${names.join(', ')}</strong> · ${reason}</p>`);
      $('traceReasons').innerHTML = details.join('');
      const pick = $('traceChoice');
      $('traceDetail').hidden = !choices.length;
      if (choices.length) {
        pick.replaceChildren(
          ...choices.map(({ name, d }, i) => new Option(name + ' · ' + clock(d.time), i))
        );
        pick.onchange = () => {
          const { source, d } = choices[Number(pick.value)];
          const older = Sim.policyChanged(source);
          decision(d, report, source.config, older, $('traceDecision'));
        };
        pick.onchange();
      }
    }
    choice.onchange = display;
    // Release all six full traces when the investigation closes.
    $('investigate').addEventListener(
      'close',
      () => {
        choice.onchange = $('traceChoice').onchange = null;
      },
      { once: true }
    );
    display();
  }
  return { benchmark, saved, alerts, across };
})();
