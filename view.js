/* global Sim, Floor */
const View = (() => {
  const $ = (id) => document.getElementById(id);
  const two = (n) => String(n).padStart(2, '0');
  const clock = (t) => two(Math.floor(t / 60)) + ':' + two(t % 60);
  const icons = {
    history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
    save: 'M5 3h14v18l-7-5-7 5z',
    info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v5M12 7v.3',
    chart: 'M3 19h18M6 15V9M12 15V4M18 15v-3',
    sliders: 'M3 7h9m4 0h5M3 17h4m4 0h10M12 4v6M8 14v6',
    reset: 'M3 4v6h6M3.4 10a9 9 0 1 1 1.4 8',
    pause: 'M7 5h3v14H7zM15 5h3v14h-3z',
    play: 'M6 4l13 8-13 8z',
    step: 'M5 5l10 7-10 7zM19 5v14',
    bolt: 'M13 2L4 14h7l-1 8 10-13h-8z',
    expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
    shrink: 'M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4',
    close: 'M6 6l12 12M6 18L18 6',
    confirmed: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7.5 12l3 3 6-6',
    falseAlarms: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M5 19L19 5',
    open: 'M12 2L2 20h20zM12 9v4M12 16v.3',
    stranded: 'M8 2h8l6 6v8l-6 6H8l-6-6V8zM8 12h8',
    energy: 'M4 6h15v12H4zM22 10v4M8 10v4M12 10v4'
  };
  function icon(name) {
    const solid = ['pause', 'play', 'bolt'].includes(name);
    return `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="${solid ? 'currentColor' : 'none'}"><path d="${icons[name]}"/></svg>`;
  }
  document.querySelectorAll('[data-icon]').forEach((i) => (i.outerHTML = icon(i.dataset.icon)));

  const modes = {
    idle: 'Idle',
    travel: 'En route',
    inspect: 'Inspecting',
    return: 'To charger',
    charge: 'Charging',
    stranded: 'Stranded'
  };
  const stats = [
    ['confirmed', 'Confirmed', 'var(--lime)'],
    ['falseAlarms', 'False alarms', 'var(--muted)'],
    ['open', 'Open alerts', 'var(--gold)'],
    ['stranded', 'Stranded', 'var(--red)'],
    ['energy', 'Energy used', 'var(--mint)']
  ];
  function renderFleet(state, selected) {
    const robots = state.robots;
    const active = robots.filter((r) => r.task !== null).length;
    $('count').textContent = active + ' / ' + robots.length + ' assigned';
    if ($('rows').children.length !== robots.length) {
      $('rows').innerHTML = robots.map((r) => `<button class="robot" data-id="${r.id}"></button>`).join('');
    }
    for (const r of robots) {
      const row = $('rows').children[r.id - 1];
      const color = r.battery <= 25 ? 'var(--red)' : r.battery < 45 ? 'var(--gold)' : 'var(--lime)';
      const bars = Array.from(
        { length: 5 },
        (_, i) => `<i class="${r.battery > i * 20 ? 'filled' : ''}"></i>`
      ).join('');
      row.setAttribute('aria-pressed', selected === r.id);
      row.innerHTML = `<strong>R${two(r.id)}</strong>
      <span>${modes[r.mode]}${r.task ? '<em>#' + r.task + '</em>' : ''}</span>
      <small><b class="meter" style="--level:${color}">${bars}</b>${Math.floor(r.battery)}%</small>`;
    }
  }

  function describe(state, r) {
    const job = state.alerts[r.task - 1];
    if (job) {
      const trip = r.trip;
      const budget =
        trip.remaining < 0
          ? 'Short by ' + -trip.remaining + ' points'
          : trip.remaining + '% projected at dock';
      return `<strong><button class="textLink" data-alert="${job.id}">${job.type} #${job.id}</button> · ${state.time === state.end ? 'unfinished' : r.path.length + r.left + 's left'}</strong>
      ${
        trip.bid === undefined
          ? 'Severity ' + job.severity + '/3 · ' + job.confidence + '% sensor score'
          : 'Bid ' + trip.bid.toFixed(2) + ' · ' + trip.competingBids + ' competing · round ' + trip.round
      }<br>
      ${trip.steps} out + ${trip.back} back · ${trip.cost} pts incl. scan<br>
      <span class="${trip.feasible ? '' : 'warning'}">${budget}</span> · ${state.config.policy === 'nearest' ? 'no return check' : state.config.reserve + '% reserve'}`;
    }
    if (r.mode === 'charge') return Math.ceil((100 - r.battery) / Sim.chargeRate) + 's to full charge.';
    if (r.mode === 'return') {
      const left = r.battery - r.path.length * state.config.drain;
      return (
        r.path.length +
        ' cells to the charger · ' +
        (left >= 0
          ? left + '% projected on arrival'
          : '<span class="warning">short by ' + -left + ' points</span>')
      );
    }
    if (r.mode === 'stranded')
      return 'Insufficient energy for the next action. Unfinished work goes back in the queue.';
    if (state.time === state.end) return 'Run ended before another assignment.';
    return state.alerts.some((a) => a.status === 'waiting')
      ? 'No waiting trip fits this robot’s charge budget.'
      : 'Available for the next alert.';
  }

  function renderLog(state, selected, activity, playing) {
    const robot = state.robots.find((r) => r.id === selected);
    $('logTitle').textContent = robot
      ? 'R' + two(robot.id) + ' · ' + modes[robot.mode]
      : activity
        ? 'Activity'
        : 'Run summary';
    $('toggleLog').hidden = Boolean(robot);
    $('toggleLog').textContent = activity ? 'Summary' : 'Activity';
    $('stats').hidden = Boolean(robot) || activity;
    $('log').hidden = !$('stats').hidden;
    $('detail').hidden = $('clear').hidden = !robot;
    if ($('log').hidden) return;
    if (robot) {
      const motion = (robot.seconds.travel + robot.seconds.return) * state.config.drain;
      const scan = robot.seconds.inspect * Sim.scanDrain;
      $('detail').innerHTML =
        describe(state, robot) + `<div class="cost">Used · ${motion} travel + ${scan} scan pts</div>`;
    }
    const events = robot ? state.events.filter((e) => e.id === selected) : state.events;
    const log = $('log');
    if (playing && log.scrollTop > 0) return;
    log.innerHTML =
      events
        .slice(-60)
        .reverse()
        .map(
          (e) => `<div class="event ${e.kind}">
    <time>${clock(e.time)}</time><b>R${two(e.id)}</b><span>${e.alert ? `<button class="textLink" data-alert="${e.alert}">${e.text}</button>` : e.text}</span></div>`
        )
        .join('') || '<p class="empty">No activity yet.</p>';
  }

  function setRange(el) {
    el.style.setProperty('--pos', ((el.value - el.min) / (el.max - el.min || 1)) * 100 + '%');
  }
  function render(state, selected, activity, playing, fraction) {
    const totals = Sim.metrics(state);
    $('inspectAlerts').disabled = state.alerts.length === 0;
    $('tip').hidden = true;
    $('stats').innerHTML = stats
      .map(
        ([key, label, color]) => `<div class="stat" style="--accent:${color}">
    <span>${icon(key)}${label}</span><b>${totals[key].toLocaleString('en-US')}</b></div>`
      )
      .join('');
    $('clock').textContent = clock(state.time);
    $('seek').value = state.time;
    setRange($('seek'));
    renderFleet(state, selected);
    renderLog(state, selected, activity, playing);
    Floor.drawAlerts(state);
    Floor.drawRobots(state, selected);
    Floor.move(state, fraction);
  }

  return { render, icon, modes, clock, two, setRange };
})();
