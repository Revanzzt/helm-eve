// HELM (Heathen EVE Logistics & Markets) — Ore seller's Mineral markets tab: where refined ore sells best.
// For each mineral, moon material or ice product: the top buy order at every hub station, and the best buy orders
// anywhere in the hub regions with their station, jumps from home and range. Materials come from CCP's static data
// (what the ores in that group actually refine into).
const MM = { tok: 0, rows: [] };
const MMS = Object.assign({ set: 'ore', sys: '', route: 'secure' }, store.get('mmSet', {}));
const MM_BAND = 0.95; // depth: buy orders within 5% of the top price

// What ores refine into, by CCP's own material groups: the eight classic minerals, the newer minerals from recent
// ores (Kangite, Moissanite and the like; CCP groups them as minerals too), moon materials and ice products.
const MM_CLASSIC = [34, 35, 36, 37, 38, 39, 40, 11399]; // Tritanium … Megacyte, Morphite
function mmMaterials(kind) {
  const out = new Set();
  for (const id in SD.m) {
    const c = sdCat(id);
    if (!c || c.cat !== 25) continue;
    SD.m[id].forEach(([m]) => {
      const g = (sdCat(m) || {}).group || '',
        k =
          g === 'Ice Product'
            ? 'ice'
            : g === 'Moon Materials'
              ? 'moon'
              : g === 'Mineral'
                ? MM_CLASSIC.includes(m)
                  ? 'ore'
                  : 'new'
                : null;
      if (k === kind) out.add(m);
    });
  }
  return [...out].sort((a, b) =>
    kind === 'ore' ? MM_CLASSIC.indexOf(a) - MM_CLASSIC.indexOf(b) : sdName(a).localeCompare(sdName(b))
  );
}

async function mmRun() {
  const my = ++MM.tok,
    btn = $('#mmGo'),
    bar = $('#mmProg').firstElementChild,
    msg = $('#mmMsg'),
    hubs = HUBS.filter(h => h.s && h.r);
  btn.disabled = true;
  $('#mmProgRow').hidden = false;
  bar.style.width = '3%';
  msg.textContent = 'Loading materials…';
  err('');
  try {
    await sdeReady();
    const M = await brMap(),
      name = $('#mmSys').value.trim(),
      home = M.byName.get(name.toLowerCase()) || null,
      flag = $('#mmRoute').value;
    Object.assign(MMS, { set: $('#mmSet').value, sys: home ? M.sys[home][0] : name, route: flag });
    store.set('mmSet', MMS);
    const mats = mmMaterials(MMS.set),
      regions = [...new Set(hubs.map(h => h.r))];
    MM.rows = [];
    MM.home = home;
    MM.hubs = hubs;
    let done = 0;
    await pool(mats, 3, async id => {
      if (my !== MM.tok) return;
      const row = { id, n: sdName(id), hub: {}, any: [] };
      try {
        // one request per region covers every hub in it and every other station there
        const books = await Promise.all(regions.map(r => getOrders(r, id).catch(() => [])));
        const all = books.flat();
        hubs.forEach(h => {
          const b = best(all, h, true),
            top = b.buy;
          row.hub[h.k] =
            top == null
              ? null
              : {
                  p: top,
                  depth: b.b.filter(o => o.price >= top * MM_BAND).reduce((a, o) => a + o.volume_remain, 0),
                };
        });
        const seen = new Set();
        row.any = all
          .filter(o => o.is_buy_order && !seen.has(o.order_id) && seen.add(o.order_id))
          .sort((a, b) => b.price - a.price)
          .slice(0, 3)
          .map(o => ({
            p: o.price,
            loc: o.location_id,
            sys: o.system_id,
            q: o.volume_remain,
            min: o.min_volume,
            range: o.range,
          }));
        if (home) for (const o of row.any) o.j = o.sys ? await routeLen(home, o.sys, flag).catch(() => null) : null;
        const ps = Object.values(row.hub)
          .filter(Boolean)
          .map(x => x.p);
        row.bestHub = ps.length ? Math.max(...ps) : null;
      } catch (e) {
        row.err = e.message;
      }
      MM.rows.push(row);
      done++;
      if (my === MM.tok) {
        bar.style.width = 3 + (97 * done) / mats.length + '%';
        msg.textContent = `Checked ${done} of ${mats.length} materials…`;
      }
    });
    if (my !== MM.tok) return;
    const order = new Map(mats.map((m, i) => [m, i]));
    MM.rows.sort((a, b) => order.get(a.id) - order.get(b.id));
    msg.textContent = `${MM.rows.length} materials checked across ${hubs.length} hubs and their regions.${name && !home ? ` No system called “${name}”, so no jumps.` : ''}`;
    renderMM();
    resolveLocs(MM.rows.flatMap(r => r.any.map(o => o.loc)));
  } catch (e) {
    err(e.message);
    msg.textContent = '';
  }
  btn.disabled = false;
}

const mmRange = r =>
  r === 'region' ? 'Region' : r === 'solarsystem' ? 'System' : r === 'station' ? 'Station' : `${r} jumps`;
function renderMM() {
  const hubs = MM.hubs,
    rows = MM.rows;
  // who pays the most for how many materials
  const wins = Object.fromEntries(hubs.map(h => [h.k, 0]));
  rows.forEach(r => {
    if (r.bestHub == null) return;
    hubs.forEach(h => {
      if (r.hub[h.k] && r.hub[h.k].p === r.bestHub) wins[h.k]++;
    });
  });
  const top = hubs.slice().sort((a, b) => wins[b.k] - wins[a.k])[0];
  $('#mmSum').innerHTML =
    rows.length && top && wins[top.k]
      ? `<b class="hl">${esc(top.n)}</b> ${wpBtn([top.s], top.n + ' as your destination')} pays the most for <b>${int(wins[top.k])} of ${int(rows.length)}</b> ${{ ore: 'minerals', new: 'newer minerals', moon: 'moon materials', ice: 'ice products' }[MMS.set]} among the hub stations.`
      : '';
  $('#mmHubH').innerHTML = `<tr><th>Material</th>${hubs.map(h => `<th class="num">${esc(h.n)}</th>`).join('')}</tr>`;
  $('#mmHub').innerHTML = rows.length
    ? rows
        .map(
          r =>
            `<tr><td><a class="il nm" href="#${r.id}"><img src="${IMG(r.id)}" alt=""><span>${esc(r.n)}</span></a></td>${hubs
              .map(h => {
                const x = r.hub[h.k];
                return x
                  ? `<td class="num${x.p === r.bestHub ? ' mmbest' : ''}" title="${int(x.depth)} units wanted within 5% of the top price">${isk(x.p)}</td>`
                  : '<td class="num mute">—</td>';
              })
              .join('')}</tr>`
        )
        .join('') +
      `<tr class="best"><td><b>Pays the most for</b></td>${hubs.map(h => `<td class="num">${int(wins[h.k])} ${wpBtn([h.s], h.n + ' as your destination')}</td>`).join('')}</tr>`
    : `<tr><td colspan="${hubs.length + 1}" class="empty">No materials found.</td></tr>`;
  $('#mmAny').innerHTML = rows.length
    ? rows
        .map(r =>
          r.any.length
            ? r.any
                .map(
                  (o, i) =>
                    `<tr${i === 0 ? ' class="mmfirst"' : ''}><td>${i === 0 ? esc(r.n) : ''}</td><td class="num${i === 0 ? ' up' : ''}">${isk(o.p)}</td><td class="loc"><span data-loc="${o.loc}"></span></td><td class="num">${o.j == null ? '—' : int(o.j)}</td><td class="num">${int(o.q)}${o.min > 1 ? ` <span class="mute" title="Minimum ${int(o.min)} per sale">min ${short(o.min)}</span>` : ''}</td><td class="mute">${mmRange(o.range)}</td><td class="num">${r.bestHub != null && o.p > r.bestHub + 0.004 ? `<span class="up">${pct(o.p / r.bestHub - 1)}</span>` : '<span class="mute">—</span>'}</td><td>${wpBtn([o.loc], "this order's station as your destination")}</td></tr>`
                )
                .join('')
            : `<tr class="mmfirst"><td>${esc(r.n)}</td><td colspan="7" class="mute">No buy orders in the hub regions.</td></tr>`
        )
        .join('')
    : '<tr><td colspan="8" class="empty">—</td></tr>';
}
$('#mmGo').onclick = mmRun;
['mmSet', 'mmRoute'].forEach(id => $('#' + id).addEventListener('change', () => (MM.rows.length ? mmRun() : null)));
// system-name suggestions, as on the Intel tab
$('#mmSys').addEventListener('input', async () => {
  const q = $('#mmSys').value.trim().toLowerCase(),
    box = $('#mmSysL');
  if (q.length < 2) {
    box.innerHTML = '';
    return;
  }
  const M = await brMap(),
    names = Object.values(M.sys).map(x => x[0]),
    start = names.filter(n => n.toLowerCase().startsWith(q)).sort(),
    mid = names.filter(n => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q)).sort();
  box.innerHTML = [...start, ...mid]
    .slice(0, 30)
    .map(n => `<option value="${esc(n)}"></option>`)
    .join('');
});
function openMM() {
  $('#mmSet').value = MMS.set;
  $('#mmRoute').value = MMS.route;
  if (!$('#mmSys').value) $('#mmSys').value = MMS.sys || $('#orSys').value || 'Rens';
}
