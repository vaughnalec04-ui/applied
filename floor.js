/* global Sim */
// All drawing positions come from simulation cells. Interpolation, halo sizes
// and offsets for co-located vehicles are purely visual.
const Floor = (() => {
  const el = (id) => document.getElementById(id);
  const X = (n) => 15 + 30 * Sim.x(n),
    Y = (n) => 15 + 30 * Sim.y(n);
  const color = { return: '#177667', charge: '#177667', stranded: '#ac4423', idle: '#697460' };
  const two = (n) => String(n).padStart(2, '0');

  function drawFloor() {
    const shapes = [
      '<rect width="1050" height="510" fill="#f6f7f2"/>',
      '<rect width="1050" height="510" fill="url(#grid)" stroke="#adb6a6" stroke-width="2"/>',
      '<path d="M-6 19V-6H19 M1031 -6H1056V19 M-6 491V516H19 M1031 516H1056V491" stroke="#7f8c73" stroke-width="3" fill="none"/>',
      '<path d="M80 255H970" stroke="#9ba88c" stroke-dasharray="18 14" stroke-width="2" opacity=".38"/>'
    ];
    for (const { col, row } of Sim.racks) {
      const name = String.fromCharCode(65 + (col - 4) / 6) + (row === 2 ? '1' : '2');
      shapes.push(`<g transform="translate(${col * 30},${row * 30})">
        <rect x="-4" y="-4" width="98" height="158" rx="3" fill="#eaf0e0" stroke="#b6bfaa"/>
        <rect width="90" height="150" rx="2" fill="#d5dccb" stroke="#a1ad91"/>
        <path d="M0 0h90v6H0zM0 144h90v6H0z" fill="url(#stripe)"/>`);
      for (let j = 0; j < 5; j++) {
        for (let i = 0; i < 2; i++) {
          const shade = ['#bdc7ad', '#c4ccb6', '#b2bfa3', '#ccd4bf'][(col + row + i + j * 3) % 4];
          shapes.push(`<g transform="translate(${4 + 43 * i},${8 + j * 27.5})">
            <rect width="39" height="24" rx="1" fill="${shade}"/>
            <path d="M1 23V1H38" stroke="#e2e8d8" fill="none" opacity=".5"/>
            <path d="M1 23H38V1" stroke="#a1ab93" fill="none"/>
            <path d="M19 1v22" stroke="#e2e8d8" stroke-width="3" opacity=".35"/>
          </g>`);
        }
      }
      shapes.push(`<rect x="22" y="61" width="46" height="28" rx="3" fill="#f1f4eb" stroke="#a9b39d"/>
        <text x="45" y="80.5" fill="#475339" font-size="16" text-anchor="middle">${name}</text></g>`);
    }

    for (const n of Sim.docks) {
      shapes.push(`<g transform="translate(${X(n)},${Y(n)})">
        <rect x="-29" y="-42" width="58" height="84" rx="4" fill="#d4e9e2" stroke="#82b2a5" stroke-width="2" stroke-dasharray="7 4"/>
        <rect x="-18" y="-20" width="36" height="40" rx="5" fill="#187261" stroke="#177667" stroke-width="2"/>
        <path d="M2 -14L-10 3H-2L-4 14 10 -4H1Z" fill="#ffffff"/>
        <path d="M-18 -30h36M-18 30h36" stroke="#177667" opacity=".6" stroke-width="3"/></g>`);
    }
    el('structure').innerHTML = shapes.join('');
  }

  function drawAlerts(s) {
    const marks = new Map();
    for (const a of s.alerts) {
      if (a.finished !== undefined && s.time - a.finished >= 4) continue;
      const group = marks.get(a.cell) || [];
      group.push(a);
      marks.set(a.cell, group);
    }
    el('alerts').innerHTML = [...marks]
      .map(([n, jobs]) => {
        const active = jobs.filter((j) => !j.finished);
        const a = active.find((j) => j.status === 'assigned') || active[0] || jobs.at(-1);
        const waiting = a.status === 'waiting';
        const fill = waiting ? '#b94e20' : '#ed9b38';
        const resolved = a.status === 'confirmed' ? '#45632f' : '#657061';
        const marker = active.length
          ? `
        <circle r="20" fill="${fill}" fill-opacity=".11"/>
        <rect x="-10.8" y="-10.8" width="21.6" height="21.6" rx="3" transform="rotate(45)" fill="${waiting ? '#fffaf1' : fill}" stroke="${waiting ? fill : '#fffaf2'}" stroke-width="2"/>
        <text text-anchor="middle" y="6" fill="${waiting ? fill : '#3b2502'}" font-weight="bold" font-size="17">${active.length > 1 ? active.length : '!'}</text>`
          : `<circle r="13" fill="#fff" stroke="${resolved}" stroke-width="2"/>
         <path d="${a.status === 'confirmed' ? 'M-7 0l5 5 9-10' : 'M-5 -5l10 10M5 -5l-10 10'}" fill="none" stroke="${resolved}" stroke-width="3"/>`;
        return `<g data-alert="${a.id}" transform="translate(${X(n)},${Y(n)})">${marker}</g>`;
      })
      .join('');
  }

  function drawRobots(s, selected) {
    const robots = [...s.robots].sort((a, b) => Number(a.id === selected) - Number(b.id === selected));
    const paths = [],
      units = [];
    for (const r of robots) {
      const focus = selected === r.id,
        tint = color[r.mode] || '#405c2c';
      if (r.path.length) {
        const route = [r.cell, ...r.path].map((n) => X(n) + ',' + Y(n)).join(' ');
        paths.push(`<polyline points="${route}" fill="none" stroke="${tint}"
          stroke-width="${focus ? 4 : 3}" opacity="${selected && !focus ? 0.22 : 0.94}"
          stroke-dasharray="7 7" stroke-linecap="round" stroke-linejoin="round"/>`);
      }
      const progress =
        r.mode === 'inspect' ? 1 - r.left / Sim.scanTime : r.mode === 'charge' ? r.battery / 100 : null;
      const result = s.alerts.find(
        (a) => a.finishedBy === r.id && a.cell === r.cell && a.finished && s.time - a.finished < 4
      );
      const badge =
        result && !r.path.length
          ? `<g transform="translate(16,-15)"><circle r="10" fill="#fff" stroke="${tint}"/>
        <path d="${result.status === 'confirmed' ? 'M-5 0l4 4 6-8' : 'M-4 -4l8 8M4 -4l-8 8'}" fill="none" stroke="${tint}" stroke-width="2"/></g>`
          : '';
      units.push(`<g id="unit${r.id}" data-id="${r.id}">
        ${focus ? '<circle r="27" fill="#405c2c1a" stroke="#4d702d" stroke-width="2"/>' : ''}
        ${
          progress !== null
            ? `<circle r="21" fill="none" stroke="#e0e6d8" stroke-width="6"/>
          <circle r="21" fill="none" stroke="${r.mode === 'charge' ? tint : '#ed9b38'}" stroke-width="4" pathLength="100"
            stroke-dasharray="${progress * 100} 100" transform="rotate(-90)"/>`
            : ''
        }
        <rect x="-18" y="-14" width="36" height="28" rx="4" fill="#293921"/>
        <rect class="body" x="-15.5" y="-15.5" width="31" height="31" rx="6" fill="${tint}" stroke="#ffffff" stroke-width="2"/>
        <text text-anchor="middle" y="5.4" fill="#ffffff" font-size="15" font-weight="bold">${two(r.id)}</text>${badge}
      </g>`);
    }
    el('routes').innerHTML = paths.join('');
    el('robots').innerHTML = units.join('');
  }

  function move(s, fraction) {
    for (const r of s.robots) {
      const next = r.path[0] ?? r.cell;
      const t = r.battery >= s.config.drain ? fraction : 0;
      let x = X(r.cell) + (X(next) - X(r.cell)) * t;
      let y = Y(r.cell) + (Y(next) - Y(r.cell)) * t;
      const group = s.robots.filter((other) => other.cell === r.cell);
      if (group.length > 1) {
        const angle = (group.indexOf(r) / group.length) * 2 * Math.PI;
        const offset = (group.length > 3 ? 23 : 15) * (next === r.cell ? 1 : 1 - t);
        x += Math.cos(angle) * offset;
        y += Math.sin(angle) * offset;
      }
      const scale = group.length > 1 ? 0.78 : 1;
      el('unit' + r.id).setAttribute('transform', `translate(${x},${y}) scale(${scale})`);
    }
  }

  drawFloor();
  return { drawAlerts, drawRobots, move };
})();
