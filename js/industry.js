// ---------- Industry: blueprint library + missing Tech 1 BPOs ----------
// Blueprints come from ESI (esi-characters.read_blueprints.v1, one optional permission per character);
// what each blueprint makes, and which are Tech 1 BPOs sold on the market, from CCP's static data (data/*.json).
const IND = {
  rows: null,
  loaded: [],
  skipped: [],
  errs: [],
  busy: false,
  at: 0,
  tab: store.get('indTab', 'lib'),
  prices: null,
  f: { q: '', kind: '', cat: '', loc: '', ch: '' },
  m: { q: '', cat: '' },
};
const BPIMG = (id, copy) => `https://images.evetech.net/types/${id}/${copy ? 'bpc' : 'bp'}?size=64`;
const isStation = id => id >= 60000000 && id < 64000000;

async function indStatic() {
  const [t, g, c, b] = await Promise.all(['types', 'groups', 'categories', 'blueprints'].map(sde));
  const catOf = id => {
    const x = t[id],
      gr = x && g[x[1]];
    return gr ? c[gr[1]] || 'Other' : 'Other';
  };
  const grpOf = id => {
    const x = t[id],
      gr = x && g[x[1]];
    return gr ? gr[0] : '';
  };
  return { t, g, c, b, catOf, grpOf, name: id => (t[id] && t[id][0]) || nameOf(id) };
}
// Tech 1 blueprints NPCs sell on the market: the blueprint has a market group, it isn't a reaction,
// and its product is Tech 1 (meta group none/Tech I/Structure Tech I).
function t1Bpos(S) {
  const out = [];
  for (const id in S.b) {
    const bp = S.b[id],
      bt = S.t[id],
      p = bp.p && S.t[bp.p];
    if (!bt || !bt[2] || bp.rx || !p) continue;
    if (![0, 1, 54].includes(p[3] || 0) || ![0, 1].includes(p[4] || 0)) continue;
    out.push({ id: +id, n: bt[0], prod: bp.p, pn: p[0], cat: S.catOf(bp.p), grp: S.grpOf(bp.p) });
  }
  return out;
}

async function loadBlueprints() {
  if (IND.busy) return;
  const all = Object.values(chars()).filter(c => !c.bad);
  IND.busy = true;
  IND.errs = [];
  renderIndustry();
  try {
    const S = await indStatic();
    IND.S = S;
    const use = all.filter(c => hasScope(c, BP_SCOPE));
    IND.skipped = all.filter(c => !hasScope(c, BP_SCOPE));
    const rows = [],
      loaded = [];
    await pool(use, 2, async c => {
      try {
        const bps = await authPages(c, `/characters/${c.id}/blueprints/`, 3600e3);
        let byId = null;
        if (hasScope(c, ASSET_SCOPE)) {
          try {
            const a = await authPages(c, `/characters/${c.id}/assets/`, 600e3);
            byId = new Map(a.map(x => [x.item_id, x]));
          } catch (e) {}
        }
        for (const b of bps) {
          let loc = b.location_id,
            inside = '',
            known = true,
            guard = 0;
          if (byId) {
            while (byId.has(loc) && guard++ < 10) {
              const x = byId.get(loc);
              if (!inside) inside = S.name(x.type_id);
              loc = x.location_id;
            }
          } else if (!isStation(loc) && b.location_flag !== 'Hangar') {
            known = false;
            inside = 'Container or ship';
          }
          const bp = S.b[b.type_id];
          rows.push({
            ch: c.name,
            chId: c.id,
            id: b.type_id,
            n: S.name(b.type_id),
            prod: bp && bp.p,
            cat: bp && bp.p ? S.catOf(bp.p) : S.catOf(b.type_id),
            copy: b.quantity === -2,
            qty: b.quantity > 0 ? b.quantity : 1,
            me: b.material_efficiency,
            te: b.time_efficiency,
            runs: b.runs,
            loc,
            known,
            inside,
          });
        }
        loaded.push({ name: c.name, n: bps.length, assets: !!byId });
      } catch (e) {
        IND.errs.push(`${c.name}: ${e.message}`);
      }
    });
    // location names: stations and systems in one call, structures one by one (needs docking access)
    const ids = [...new Set(rows.filter(r => r.known).map(r => r.loc))];
    await resolveLocs(ids.filter(i => i < 1e9));
    await pool(
      ids.filter(i => i >= 1e9 && !locNames.get(i)),
      4,
      async i => {
        try {
          const n = await structName(i);
          if (n) locNames.set(i, n);
        } catch (e) {}
      }
    );
    rows.forEach(r => {
      r.ln = !r.known
        ? 'Location needs hangar access'
        : r.loc >= 1e9
          ? locNames.get(r.loc) || 'Player structure (no docking access)'
          : locNames.get(r.loc) || 'Location ' + r.loc;
    });
    rows.forEach((r, i) => (r.i = i));
    IND.rows = rows;
    IND.loaded = loaded;
    IND.at = Date.now();
  } catch (e) {
    IND.errs.push(e.message);
  }
  IND.busy = false;
  renderIndustry();
}
async function indPrices() {
  if (IND.prices) return IND.prices;
  try {
    const r = await esi('/markets/prices/', { ttl: 3600e3 });
    IND.prices = new Map((r.data || []).map(x => [x.type_id, x.average_price || x.adjusted_price || null]));
  } catch (e) {
    IND.prices = new Map();
  }
  return IND.prices;
}

// ---------- rendering ----------
function indTab(t) {
  IND.tab = t;
  store.set('indTab', t);
  document.querySelectorAll('#indModes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === t));
  $('#indLib').hidden = t !== 'lib';
  $('#indMiss').hidden = t !== 'miss';
  $('#indRoute').hidden = t !== 'route';
  $('#indCalc').hidden = t !== 'calc';
  $('#indJobs').hidden = t !== 'jobs';
  renderIndustry();
}
function renderIndustry() {
  if (state.view !== 'industry') return;
  const all = Object.values(chars()),
    act = $('#indActs'),
    c = activeChar();
  if (location.protocol === 'file:') {
    act.innerHTML =
      '<span class="mute">The Industry tab needs the hosted site: <a class="il" href="https://revanzzt.github.io/HeathensEvePrices/#industry">revanzzt.github.io/HeathensEvePrices</a></span>';
    return;
  }
  const anyScope = all.some(x => hasScope(x, BP_SCOPE));
  if (!c)
    act.innerHTML = `<button class="btn pri" id="indLogin">Log in with EVE Online</button><span class="mute" style="font-size:13px">The Missing T1 BPOs list works without logging in — it just won't know what you own.</span>`;
  else
    act.innerHTML = `${anyScope ? `<button class="btn pri" id="indLoad" ${IND.busy ? 'disabled' : ''}>${IND.busy ? 'Loading blueprints…' : IND.rows ? 'Reload blueprints' : 'Load my blueprints'}</button>` : ''}${!hasScope(c, BP_SCOPE) ? `<button class="btn ${anyScope ? '' : 'pri'}" id="indAllow">Allow blueprint access${all.length > 1 ? ' for ' + esc(c.name) : ''}</button>` : ''}`;
  const st = [];
  if (IND.loaded.length)
    st.push(`Loaded ${IND.loaded.map(l => `${esc(l.name)} (${int(l.n)})`).join(', ')} ${ago(IND.at)}.`);
  if (IND.skipped.length && IND.rows)
    st.push(
      `Not included: ${IND.skipped.map(x => esc(x.name)).join(', ')} — switch to ${IND.skipped.length > 1 ? 'each' : 'that character'} in the Pilot panel and press Allow blueprint access.`
    );
  if (IND.loaded.some(l => !l.assets))
    st.push(
      'Allow hangar access too (Ore seller → Load ore from my hangars) to see where blueprints inside containers and ships are.'
    );
  if (IND.errs.length) st.push(`<span style="color:var(--warn)">${esc(IND.errs.join(' · '))}</span>`);
  $('#indMsg').innerHTML = st.join(' ');
  if (c && !anyScope && !IND.rows)
    $('#indMsg').innerHTML =
      `Blueprint access is a separate, read-only permission. If EVE refuses it, add <code>${BP_SCOPE}</code> to the app's scopes on developers.eveonline.com first.`;
  if (IND.tab === 'lib') renderLib();
  else if (IND.tab === 'miss') renderMiss();
  else if (IND.tab === 'route') renderRoute();
  else if (IND.tab === 'calc') renderCalc();
  else {
    renderJobs();
    if (!JB.list && !JB.busy) loadJobs();
  }
}

function libFiltered() {
  const f = IND.f,
    q = f.q.trim().toLowerCase();
  return (IND.rows || []).filter(
    r =>
      (!q || r.n.toLowerCase().includes(q)) &&
      (!f.kind || (f.kind === 'bpo') !== r.copy) &&
      (!f.cat || r.cat === f.cat) &&
      (!f.loc || r.ln === f.loc) &&
      (!f.ch || r.ch === f.ch)
  );
}
function indOpts(sel, vals, label, cur) {
  const el = $(sel);
  el.innerHTML =
    `<option value="">${label}</option>` +
    vals
      .map(([v, n]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v)} (${int(n)})</option>`)
      .join('');
  el.value = cur;
}
const indTally = (rows, k) => {
  const m = new Map();
  rows.forEach(r => m.set(r[k], (m.get(r[k]) || 0) + r.qty));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
function renderLib() {
  const rows = IND.rows;
  if (!rows) {
    $('#indLibStats').hidden = true;
    $('#indLibF').hidden = true;
    $('#indLibT').innerHTML =
      `<tr><td colspan="8" class="empty">${IND.busy ? 'Loading blueprints…' : activeChar() ? 'Load your blueprints to see them here.' : 'Log in to see your blueprints.'}</td></tr>`;
    return;
  }
  $('#indLibF').hidden = false;
  indOpts('#indCat', indTally(rows, 'cat'), 'All categories', IND.f.cat);
  indOpts('#indLoc', indTally(rows, 'ln'), 'All locations', IND.f.loc);
  $('#indChL').hidden = IND.loaded.length < 2;
  if (IND.loaded.length > 1) indOpts('#indCh', indTally(rows, 'ch'), 'All characters', IND.f.ch);
  const v = libFiltered(),
    orig = v.filter(r => !r.copy).reduce((a, r) => a + r.qty, 0),
    cp = v.filter(r => r.copy).length;
  const locs = new Map();
  v.forEach(r => {
    const L = locs.get(r.ln) || [];
    L.push(r);
    locs.set(r.ln, L);
  });
  $('#indLibStats').hidden = false;
  $('#indLibStats').innerHTML = [
    [
      'Blueprints',
      int(orig + cp),
      v.length < rows.length ? `of ${int(rows.reduce((a, r) => a + r.qty, 0))} shown` : 'all characters loaded',
    ],
    ['Originals (BPO)', int(orig), 'unlimited runs'],
    [
      'Copies (BPC)',
      int(cp),
      int(v.filter(r => r.copy).reduce((a, r) => a + (r.runs > 0 ? r.runs : 0), 0)) + ' runs left',
    ],
    ['Locations', int(locs.size), 'stations and structures'],
  ]
    .map(([l, b, s]) => `<div class="stat"><span>${l}</span><b>${b}</b><i class="mute">${s}</i></div>`)
    .join('');
  const LIM = 2000;
  let n = 0,
    html = '';
  for (const [ln, L, cnt] of [...locs.entries()]
    .map(([k, L]) => [k, L, L.reduce((a, r) => a + r.qty, 0)])
    .sort((a, b) => b[2] - a[2])) {
    if (n >= LIM) break;
    html += `<tr class="grp"><td colspan="8"><b>${esc(ln)}</b> <span class="mute">· ${int(cnt)} blueprint${cnt === 1 ? '' : 's'}</span>${L[0].known ? wpBtn([L[0].loc], `${ln} as your destination`) : ''}</td></tr>`;
    for (const r of L.sort((a, b) => a.n.localeCompare(b.n) || a.copy - b.copy || b.me - a.me)) {
      if (n++ >= LIM) break;
      html += `<tr><td><a class="il nm" href="#${r.prod || r.id}" title="${r.prod ? 'Open the market page for what it makes' : ''}"><img src="${BPIMG(r.id, r.copy)}" alt=""><span>${esc(r.n)}</span></a></td>
        <td>${r.copy ? '<span class="mute">Copy</span>' : r.qty > 1 ? `Original ×${int(r.qty)}` : 'Original'}</td><td class="num">${r.me}</td><td class="num">${r.te}</td><td class="num">${r.copy ? int(r.runs) : '∞'}</td>
        <td>${esc(r.inside || 'Hangar')}</td><td>${esc(r.ch)}</td><td>${r.prod ? `<button class="btn sm libBuild" data-i="${r.i}">Build cost</button>` : ''}</td></tr>`;
    }
  }
  $('#indLibT').innerHTML = html || '<tr><td colspan="8" class="empty">No blueprints match these filters.</td></tr>';
  $('#indLibNote').textContent = n >= LIM ? `Showing the first ${int(LIM)} — narrow the filters to see the rest.` : '';
}

let missTok = 0;
async function renderMiss() {
  const my = ++missTok;
  let S;
  try {
    S = IND.S || (IND.S = await indStatic());
  } catch (e) {
    $('#indMissT').innerHTML = `<tr><td colspan="5" class="empty">${esc(e.message)}</td></tr>`;
    return;
  }
  const prices = await indPrices();
  if (my !== missTok) return;
  const t1 = IND.t1 || (IND.t1 = t1Bpos(S));
  const owned = new Set((IND.rows || []).filter(r => !r.copy).map(r => r.id));
  const miss = t1.filter(b => !owned.has(b.id));
  const cats = new Map();
  t1.forEach(b => {
    const x = cats.get(b.cat) || { all: 0, miss: 0 };
    x.all++;
    if (!owned.has(b.id)) x.miss++;
    cats.set(b.cat, x);
  });
  const sel = $('#indMCat');
  sel.innerHTML =
    '<option value="">All categories</option>' +
    [...cats.entries()]
      .sort((a, b) => b[1].all - a[1].all)
      .map(([k, x]) => `<option value="${esc(k)}">${esc(k)} (${int(x.miss)} of ${int(x.all)} missing)</option>`)
      .join('');
  sel.value = IND.m.cat;
  const q = IND.m.q.trim().toLowerCase();
  const v = miss
    .filter(
      b =>
        (!IND.m.cat || b.cat === IND.m.cat) && (!q || b.n.toLowerCase().includes(q) || b.grp.toLowerCase().includes(q))
    )
    .sort((a, b) => a.cat.localeCompare(b.cat) || a.grp.localeCompare(b.grp) || a.n.localeCompare(b.n));
  const cost = v.reduce((a, b) => a + (prices.get(b.id) || 0), 0),
    unpriced = v.filter(b => !prices.get(b.id)).length;
  const scope = IND.m.cat ? t1.filter(b => b.cat === IND.m.cat) : t1,
    ownN = scope.filter(b => owned.has(b.id)).length;
  $('#indMissStats').innerHTML = [
    [
      'Missing',
      int(v.length),
      IND.rows ? "Tech 1 blueprint originals you don't own" : 'log in and load blueprints to subtract yours',
    ],
    [
      'You own',
      IND.rows ? `${int(ownN)} of ${int(scope.length)}` : '—',
      IND.m.cat ? esc(IND.m.cat) + ' T1 BPOs' : 'all T1 BPOs on the market',
    ],
    [
      'Estimated cost',
      short(cost) + ' ISK',
      unpriced ? `${unpriced} without a CCP average price` : "from CCP's average prices",
    ],
  ]
    .map(([l, b, s]) => `<div class="stat"><span>${l}</span><b>${b}</b><i class="mute">${s}</i></div>`)
    .join('');
  const LIM = 2000;
  $('#indMissT').innerHTML =
    v
      .slice(0, LIM)
      .map(
        b =>
          `<tr><td><a class="il nm" href="#${b.prod}" title="Open the market page for ${esc(b.pn)}"><img src="${BPIMG(b.id)}" alt=""><span>${esc(b.n)}</span></a></td><td>${esc(b.cat)}</td><td>${esc(b.grp)}</td><td class="num">${isk(prices.get(b.id) || null)}</td></tr>`
      )
      .join('') ||
    `<tr><td colspan="4" class="empty">${IND.rows ? 'You own every Tech 1 blueprint in this selection.' : 'Nothing matches.'}</td></tr>`;
  $('#indMissNote').textContent =
    (v.length > LIM ? `Showing the first ${int(LIM)} of ${int(v.length)}. ` : '') +
    "Tech 1 blueprint originals that NPCs sell on the market, from CCP's static data. Prices are CCP's average traded price, a guide only — NPC sell prices vary a little by station. Copies you own don't count; only originals do.";
  IND.missView = v;
  $('#indPlan').textContent = `Plan buying route for ${int(v.length)}`;
  $('#indPlan').disabled = !v.length;
}

// ---------- events ----------
document.querySelectorAll('#indModes button').forEach(b => (b.onclick = () => indTab(b.dataset.m)));
document.addEventListener('click', e => {
  const id = e.target.id;
  if (id === 'indLoad') loadBlueprints();
  else if (id === 'indAllow') login([BP_SCOPE]);
  else if (id === 'indLogin') login();
  else if (id === 'indCopy') {
    const v = IND.missView || [];
    if (!v.length) return;
    const txt = v.map(b => `${b.n} 1`).join('\n');
    navigator.clipboard.writeText(txt).then(
      () => {
        $('#indCopy').textContent = `Copied ${v.length}`;
        setTimeout(() => ($('#indCopy').textContent = 'Copy as multibuy'), 1500);
      },
      () => err('Copy failed — your browser blocked clipboard access.')
    );
  }
});
['indQ', 'indKind', 'indCat', 'indLoc', 'indCh'].forEach(id =>
  $('#' + id).addEventListener('input', e => {
    IND.f[{ indQ: 'q', indKind: 'kind', indCat: 'cat', indLoc: 'loc', indCh: 'ch' }[id]] = e.target.value;
    renderLib();
  })
);
$('#indMQ').addEventListener('input', e => {
  IND.m.q = e.target.value;
  renderMiss();
});
$('#indMCat').addEventListener('input', e => {
  IND.m.cat = e.target.value;
  renderMiss();
});
function openIndustry() {
  indTab(IND.tab);
  if (!IND.rows && !IND.busy && Object.values(chars()).some(c => !c.bad && hasScope(c, BP_SCOPE))) loadBlueprints();
}
