// ---------- Corp buyback ----------
// Members paste items and get a payout quote; the corp's rates come from buyback.json in the repository
// (so every member sees the same numbers), with local edits and shareable settings links for whoever runs it.
// A quote link carries the items, time and quoted total so the corp can re-check it before accepting a contract.
const BB_CATS = [
  'Ore',
  'Moon ore',
  'Ice',
  'Minerals',
  'Moon materials',
  'Ice products',
  'Reaction materials',
  'Planetary',
  'Salvage',
  'Ships',
  'Modules',
  'Ammo & charges',
  'Drones',
  'Other',
];
const BB_DEF = {
  v: 1,
  corp: "Heathen's Inc",
  to: '',
  hub: 'jita',
  basis: 'buy',
  oreMode: 'refined',
  oreYield: 90.6,
  validH: 24,
  rates: {
    Ore: 90,
    'Moon ore': 90,
    Ice: 90,
    Minerals: 92,
    'Moon materials': 90,
    'Ice products': 90,
    'Reaction materials': 85,
    Planetary: 85,
    Salvage: 80,
    Ships: 80,
    Modules: 80,
    'Ammo & charges': 75,
    Drones: 75,
    Other: 0,
  },
  exclude: ['PLEX', 'Large Skill Injector', 'Skill Extractor'],
  note: '',
  draft: true,
};
const BB = { corp: null, cfg: null, local: false, res: null, tab: 'sell' };
const b64e = s => {
  let b = '';
  new TextEncoder().encode(s).forEach(x => (b += String.fromCharCode(x)));
  return btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64d = s =>
  new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
const fnv = s => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).toUpperCase().padStart(7, '0').slice(-7);
};
const bbNorm = c => {
  const o = Object.assign({}, BB_DEF, c || {});
  o.rates = Object.assign({}, BB_DEF.rates, (c && c.rates) || {});
  o.exclude = Array.isArray(o.exclude) ? o.exclude : [];
  return o;
};
const cfgHash = c => fnv(JSON.stringify([c.hub, c.basis, c.oreMode, c.oreYield, c.rates, c.exclude]));

// The corp's settings. Not published yet (404) means the defaults apply; any other failure is an error (cfgErr),
// so quotes and checks stop rather than quietly using the wrong rates.
async function bbLoadCfg() {
  if (!BB.corp) {
    BB.cfgErr = null;
    try {
      const r = await fetch('buyback.json', { cache: 'no-cache' });
      if (r.ok) BB.corp = bbNorm(await r.json());
      else if (r.status === 404) BB.corp = null;
      else throw new Error(`the server answered ${r.status}`);
    } catch (e) {
      BB.corp = null;
      BB.cfgErr = e.message;
    }
  }
  const loc = store.get('bbLocal', null);
  BB.local = !!loc;
  BB.cfg = bbNorm(loc || BB.corp || BB_DEF);
}
// what kind of item is this, for the rate table
function bbCat(id) {
  const S = IND.S,
    t = S && S.t[id];
  if (!t) return 'Other';
  const g = S.g[t[1]],
    gn = g ? g[0] : '',
    cn = g ? S.c[g[1]] || '' : '';
  if (cn === 'Asteroid') return /\bice\b/i.test(gn) ? 'Ice' : /moon/i.test(gn) ? 'Moon ore' : 'Ore';
  if (gn === 'Mineral') return 'Minerals';
  if (gn === 'Moon Materials') return 'Moon materials';
  if (gn === 'Ice Product') return 'Ice products';
  if (/Intermediate Materials|Composite|Hybrid Polymers|Biochemical Material|Molecular-Forged/i.test(gn))
    return 'Reaction materials';
  if (/^Planetary/.test(cn)) return 'Planetary';
  if (gn === 'Salvaged Materials') return 'Salvage';
  return { Ship: 'Ships', Module: 'Modules', Charge: 'Ammo & charges', Drone: 'Drones' }[cn] || 'Other';
}
// Price per unit for amt units. The buy side walks down the buy orders (a big stack doesn't all sell at the top
// price; anything beyond what fills is valued at the lowest price reached). The sell side is the lowest sell order.
const bbPick = (b, basis, amt) => {
  let buy = b.buy;
  if (buy != null && amt > 0 && b.b) {
    const w = walkBook(b.b, amt);
    buy = w.units ? (w.gross + (amt - w.units) * w.last) / amt : null;
  }
  return basis === 'sell'
    ? b.sell
    : basis === 'split'
      ? buy != null && b.sell != null
        ? (buy + b.sell) / 2
        : (buy ?? null)
      : buy;
};

// price a list of [id, qty] under a config; used for quotes and for re-checking them
async function bbPrice(items, cfg, prog) {
  const S = await mfStatic();
  await sdeAll();
  const h = HUBS.find(x => x.k === cfg.hub) || HUBS[0],
    ex = new Set(cfg.exclude.map(x => x.trim().toLowerCase()).filter(Boolean));
  const P = new Map(),
    pr = async id => {
      if (!P.has(id))
        P.set(
          id,
          (async () => {
            try {
              return best(await getOrders(h.r, id), h, true);
            } catch (e) {
              return {};
            }
          })()
        );
      return P.get(id);
    };
  const rows = [];
  let done = 0;
  await pool(items, 6, async ([id, qty]) => {
    const n = (S.t[id] && S.t[id][0]) || nameOf(id),
      cat = bbCat(id),
      rate = +cfg.rates[cat] || 0,
      r = { id, n, qty, cat, rate, vol: (S.t[id] ? S.t[id][5] : 0) * qty };
    if (ex.has(n.toLowerCase())) {
      r.why = 'Not accepted (excluded item)';
    } else if (!rate) {
      r.why = `Not accepted (${cat})`;
    } else if (['Ore', 'Moon ore', 'Ice'].includes(cat) && cfg.oreMode === 'refined' && SD.m[id]) {
      const port = (S.t[id] && S.t[id][6]) || 1,
        y = Math.max(0, Math.min(100, +cfg.oreYield || 0)) / 100;
      let v = 0,
        miss = 0;
      for (const [m, q] of SD.m[id]) {
        const p = bbPick(await pr(m), cfg.basis, (qty * q * y) / port);
        if (p == null) miss++;
        else v += q * y * p;
      }
      if (miss === SD.m[id].length) r.why = 'No price';
      else {
        r.each = v / port;
        r.how = `refined at ${(y * 100).toFixed(1)}%`;
      }
    } else {
      const p = bbPick(await pr(id), cfg.basis, qty);
      if (p == null) r.why = `No ${cfg.basis === 'sell' ? 'sell' : 'buy'} orders at ${h.n}`;
      else r.each = p;
    }
    if (r.each != null) {
      r.value = r.each * qty;
      r.pay = Math.floor((r.value * rate) / 100);
    }
    rows.push(r);
    if (prog) prog(++done, items.length);
  });
  rows.sort((a, b) => (b.pay || 0) - (a.pay || 0));
  const ok = rows.filter(r => r.pay != null);
  return {
    rows,
    ok,
    bad: rows.filter(r => r.pay == null),
    total: ok.reduce((a, r) => a + r.pay, 0),
    value: ok.reduce((a, r) => a + r.value, 0),
    vol: ok.reduce((a, r) => a + r.vol, 0),
    h,
    at: Date.now(),
  };
}

// ---------- member view ----------
const BASIS_TXT = { buy: 'buy price', split: 'split price (between buy and sell)', sell: 'sell price' };
function bbPolicy() {
  const c = BB.cfg,
    h = HUBS.find(x => x.k === c.hub) || HUBS[0];
  $('#bbTitle').textContent = `${c.corp || 'Corp'} buyback${c.draft ? ' (draft)' : ''}`;
  $('#bbDraft').hidden = !c.draft;
  $('#bbDraft').innerHTML =
    `<b>Draft — not official.</b> This buyback is a work in progress and not an official ${esc(c.corp || 'corp')} program. Rates and quotes are for testing only; the corp isn't committed to paying them.`;
  $('#bbPolicy').innerHTML =
    `Pays a share of the ${esc(h.n)} ${BASIS_TXT[c.basis] || 'buy price'}${c.oreMode === 'refined' ? `; ore, moon ore and ice are valued at their refined minerals at ${(+c.oreYield).toFixed(1)}% yield` : ''}. ${c.note ? esc(c.note) + ' ' : ''}${BB.local ? '<span style="color:var(--warn)">Using settings edited in this browser, not the corp\'s published ones.</span>' : BB.cfgErr ? `<span style="color:var(--sell)">Couldn't load the corp's rates (${esc(BB.cfgErr)}); quotes are paused.</span>` : BB.corp ? '' : '<span class="mute">Using default rates — the corp hasn\'t published buyback.json yet.</span>'}`;
  $('#bbRates').innerHTML = BB_CATS.map(
    k =>
      `<span class="chip t" style="min-height:32px;padding:3px 12px;font-size:13px">${esc(k)} <b style="margin-left:6px;color:${+c.rates[k] ? 'var(--acc)' : 'var(--mute)'}">${+c.rates[k] ? c.rates[k] + '%' : 'no'}</b></span>`
  ).join('');
}
$('#bbIn').value = store.get('bbIn', '');
$('#bbIn').addEventListener('input', () => store.set('bbIn', $('#bbIn').value));
$('#bbGo').onclick = async () => {
  const list = parseList($('#bbIn').value);
  if (!list.length) {
    $('#bbMsg').textContent = 'Paste some items first.';
    return;
  }
  const btn = $('#bbGo');
  btn.disabled = true;
  $('#bbMsg').textContent = 'Matching names…';
  err('');
  try {
    await bbLoadCfg();
    if (BB.cfgErr && !BB.local) {
      bbPolicy();
      throw new Error(
        `Couldn't load the corp's buyback rates (${BB.cfgErr}), so quotes are paused rather than priced at the wrong rates. Try again in a minute.`
      );
    }
    const ids = await resolveNames(list.map(x => x.name)),
      items = new Map(),
      unknown = [];
    list.forEach(x => {
      const t = ids.get(x.name.toLowerCase());
      if (t) items.set(t.id, (items.get(t.id) || 0) + x.qty);
      else unknown.push(x.name);
    });
    const res = await bbPrice(
      [...items.entries()],
      BB.cfg,
      (d, n) => ($('#bbMsg').textContent = `Pricing ${d} of ${n}…`)
    );
    res.unknown = unknown;
    res.items = [...items.entries()];
    BB.res = res;
    renderBB();
    $('#bbMsg').textContent = '';
  } catch (e) {
    err(e.message);
    $('#bbMsg').textContent = '';
  }
  btn.disabled = false;
};
function bbQuote(res) {
  const q = {
    v: 1,
    t: res.at,
    c: BB.cfg.corp,
    k: cfgHash(BB.cfg),
    cfg: BB.local ? BB.cfg : undefined,
    i: res.ok.map(x => [x.id, x.qty]),
    p: res.total,
  };
  const s = b64e(JSON.stringify(q));
  return { code: 'BB-' + fnv(s), link: REDIRECT + '#buyback/q/' + s };
}
function renderBB() {
  const r = BB.res;
  $('#bbOut').hidden = !r;
  if (!r) return;
  const c = BB.cfg;
  const Q = bbQuote(r);
  BB.q = Q;
  $('#bbStats').innerHTML = [
    ['pos', 'Corp pays', int(r.total) + ' ISK', `${r.ok.length} item type${r.ok.length === 1 ? '' : 's'} accepted`],
    ['', 'Market value', short(r.value) + ' ISK', `${esc(r.h.n)} ${c.basis === 'split' ? 'split' : c.basis} prices`],
    ['', 'Effective rate', r.value ? ((100 * r.total) / r.value).toFixed(1) + '%' : '—', 'of market value'],
    ['', 'Volume', int(r.vol) + ' m³', 'packaged, accepted items'],
  ]
    .map(([cl, l, b, s]) => `<div class="stat ${cl}"><span>${l}</span><b>${b}</b><i class="mute">${s}</i></div>`)
    .join('');
  $('#bbT').innerHTML =
    r.ok
      .map(
        x =>
          `<tr><td><a class="il nm" href="#${x.id}"><img src="${IMG(x.id)}" alt=""><span>${esc(x.n)}</span></a></td><td class="mute">${esc(x.cat)}${x.how ? ` · ${x.how}` : ''}</td><td class="num">${int(x.qty)}</td><td class="num">${isk(x.each)}</td><td class="num">${x.rate}%</td><td class="num up">${isk(x.pay)}</td></tr>`
      )
      .join('') || '<tr><td colspan="6" class="empty">Nothing in this list is accepted.</td></tr>';
  const bad = [
    ...r.bad.map(x => `${esc(x.n)} — ${esc(x.why)}`),
    ...r.unknown.map(n => `${esc(n)} — not a known item name`),
  ];
  $('#bbBad').hidden = !bad.length;
  $('#bbBad').innerHTML = `<b>Not included (${bad.length}):</b> ${bad.join('; ')}. Leave these out of the contract.`;
  $('#bbTo').textContent = c.to || c.corp || '—';
  $('#bbAmt').textContent = int(r.total);
  $('#bbCode').textContent = Q.code;
  $('#bbHow').textContent =
    `${c.draft ? "Draft only — don't send a real contract unless the corp has agreed. " : ''}Create an Item Exchange contract to ${c.to || c.corp || 'the corp'} with the ${r.ok.length} accepted item type${r.ok.length === 1 ? '' : 's'} above, asking ${int(r.total)} ISK, with ${Q.code} in the description. Quote valid for ${c.validH} hours.`;
}
document.addEventListener('click', e => {
  const cp = e.target.closest('[data-copy]');
  if (!cp) return;
  const v = {
    to: () => $('#bbTo').textContent,
    amt: () => String(Math.floor(BB.res.total)),
    code: () => BB.q.code,
    link: () => BB.q.link,
    all: () =>
      `${BB.cfg.draft ? '[DRAFT — not an official buyback, for testing only]\n' : ''}${BB.cfg.corp} buyback quote ${BB.q.code}\nContract to: ${$('#bbTo').textContent}\nAsk: ${int(BB.res.total)} ISK\nItems: ${BB.res.ok.map(x => `${x.n} x${int(x.qty)}`).join(', ')}\nCheck: ${BB.q.link}`,
  }[cp.dataset.copy];
  if (!v) return;
  navigator.clipboard.writeText(v()).then(
    () => {
      const t = cp.textContent;
      cp.textContent = 'Copied';
      setTimeout(() => (cp.textContent = t), 1200);
    },
    () => err('Copy failed — your browser blocked clipboard access.')
  );
});

// ---------- verify a quote (for whoever accepts contracts) ----------
async function bbVerify(s) {
  bbTab('verify');
  const out = $('#bvOut');
  out.innerHTML = '<p class="mute">Re-pricing the quote…</p>';
  let q;
  try {
    q = JSON.parse(b64d(s));
  } catch (e) {
    out.innerHTML = '<p style="color:var(--sell)">That quote link is damaged — ask for it again.</p>';
    return;
  }
  // Everything in the link (items, payout, settings) comes from the seller and could be edited, so the check
  // always prices the items with the corp's published settings, never with settings carried in the link.
  await bbLoadCfg();
  if (BB.cfgErr) {
    out.innerHTML = `<p style="color:var(--sell)">Couldn't load the corp's buyback rates (${esc(BB.cfgErr)}), so this quote can't be checked right now. Try again in a minute.</p>`;
    return;
  }
  const cfg = BB.corp || bbNorm(BB_DEF),
    age = (Date.now() - q.t) / 3600e3,
    code = 'BB-' + fnv(s);
  const items = (Array.isArray(q.i) ? q.i : [])
    .filter(x => Array.isArray(x) && Number.isInteger(+x[0]) && +x[1] > 0)
    .map(x => [+x[0], Math.floor(+x[1])]);
  const res = await bbPrice(items, cfg);
  const qp = +q.p || 0,
    diff = qp ? res.total / qp - 1 : 0,
    same = !q.cfg && cfgHash(cfg) === q.k;
  out.innerHTML = `${cfg.draft ? '<div class="bbdraft"><b>Draft — not official.</b> Quotes from the draft buyback are for testing only.</div>' : ''}<div class="stats">${[
    ['', 'Quote', code, `${esc(q.c || '')} · ${new Date(q.t).toLocaleString()}`],
    [
      age > cfg.validH ? 'neg' : '',
      'Age',
      age < 1 ? Math.round(age * 60) + ' min' : age.toFixed(1) + ' h',
      age > cfg.validH ? `older than the ${cfg.validH} h limit` : `within the ${cfg.validH} h limit`,
    ],
    ['', 'Quoted payout', int(qp) + ' ISK', `the seller's figure · ${items.length} item types`],
    [
      diff < -0.02 ? 'neg' : 'pos',
      'Same items now',
      int(res.total) + ' ISK',
      `at the corp's published rates · ${diff >= 0 ? '+' : ''}${(diff * 100).toFixed(1)}% vs the quote${diff < -0.02 ? ' — the quote asks for more' : ''}`,
    ],
  ]
    .map(([cl, l, b, x]) => `<div class="stat ${cl}"><span>${l}</span><b>${b}</b><i class="mute">${x}</i></div>`)
    .join('')}</div>
    ${q.cfg ? `<p style="color:var(--warn)">This quote was made with settings edited in the seller's browser, not the corp's published rates. The figures here ignore those settings.</p>` : !same ? `<p style="color:var(--warn)">The corp's published rates have changed since this quote was made; "Same items now" uses today's rates.</p>` : ''}
    ${BB.local ? '<p class="note">Your own unpublished settings edits are not used here.</p>' : ''}
    <p class="note">Pay no more than "Same items now", and check the contract holds exactly these items. The quoted payout and code come from the seller's link and can't prove anything on their own.</p>
    <div class="scroll"><table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Payout now</th></tr></thead><tbody>${res.rows.map(x => `<tr><td>${esc(x.n)}</td><td class="num">${int(x.qty)}</td><td class="num">${x.pay == null ? '—' : x.rate + '%'}</td><td class="num">${x.pay == null ? `<span class="mute">${esc(x.why)}</span>` : isk(x.pay)}</td></tr>`).join('')}</tbody></table></div>`;
}
$('#bvGo').onclick = () => {
  const v = $('#bvIn').value.trim(),
    m = v.match(/#buyback\/q\/([\w-]+)/);
  if (m) bbVerify(m[1]);
  else
    $('#bvOut').innerHTML = '<p class="mute">Paste the full quote link the seller sent (it contains #buyback/q/…).</p>';
};

// ---------- settings (for whoever runs the buyback) ----------
function bbForm() {
  const c = BB.cfg;
  $('#bsCorp').value = c.corp;
  $('#bsTo').value = c.to;
  $('#bsHub').innerHTML = HUBS.filter(h => !h.struct)
    .map(h => `<option value="${h.k}">${esc(h.n)}</option>`)
    .join('');
  $('#bsHub').value = c.hub;
  $('#bsBasis').value = c.basis;
  $('#bsOre').value = c.oreMode;
  $('#bsYield').value = c.oreYield;
  $('#bsValid').value = c.validH;
  $('#bsNote').value = c.note || '';
  $('#bsDraft').checked = !!c.draft;
  $('#bsEx').value = c.exclude.join('\n');
  $('#bsRates').innerHTML = BB_CATS.map(
    k =>
      `<label>${esc(k)} %<input class="inp bsRate" data-k="${esc(k)}" type="number" min="0" max="150" step="0.5" value="${+c.rates[k] || 0}" style="width:110px"></label>`
  ).join('');
  $('#bsState').innerHTML = BB.local
    ? '<b style="color:var(--warn)">You have unpublished edits in this browser.</b> Members still see the corp\'s published settings until buyback.json in the repository is updated.'
    : BB.corp
      ? "These are the corp's published settings from buyback.json."
      : 'No buyback.json is published yet, so everyone sees these defaults.';
}
function bbFromForm() {
  const rates = {};
  document.querySelectorAll('.bsRate').forEach(i => (rates[i.dataset.k] = Math.max(0, +i.value || 0)));
  return bbNorm({
    corp: $('#bsCorp').value.trim(),
    to: $('#bsTo').value.trim(),
    hub: $('#bsHub').value,
    basis: $('#bsBasis').value,
    oreMode: $('#bsOre').value,
    oreYield: +$('#bsYield').value || 0,
    validH: Math.max(1, +$('#bsValid').value || 24),
    note: $('#bsNote').value.trim(),
    draft: $('#bsDraft').checked,
    exclude: $('#bsEx')
      .value.split('\n')
      .map(x => x.trim())
      .filter(Boolean),
    rates,
  });
}
$('#bsForm').addEventListener('input', () => {
  BB.cfg = bbFromForm();
  store.set('bbLocal', BB.cfg);
  BB.local = true;
  $('#bsState').innerHTML =
    '<b style="color:var(--warn)">You have unpublished edits in this browser.</b> Download buyback.json and upload it to the repository to publish them.';
  bbPolicy();
  if (BB.res) ((BB.res = null), renderBB());
});
$('#bsDl').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(BB.cfg, null, 1)], { type: 'application/json' }));
  a.download = 'buyback.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#bsLink').onclick = () => {
  navigator.clipboard.writeText(REDIRECT + '#buyback/cfg/' + b64e(JSON.stringify(BB.cfg))).then(
    () => {
      $('#bsLink').textContent = 'Link copied';
      setTimeout(() => ($('#bsLink').textContent = 'Copy settings link'), 1500);
    },
    () => err('Copy failed — your browser blocked clipboard access.')
  );
};
$('#bsReset').onclick = async () => {
  store.set('bbLocal', null);
  await bbLoadCfg();
  bbForm();
  bbPolicy();
  BB.res = null;
  renderBB();
};
function bbImport(s) {
  try {
    const c = bbNorm(JSON.parse(b64d(s)));
    BB.pending = c;
    bbTab('settings');
    $('#bsImport').hidden = false;
    $('#bsImportMsg').textContent =
      `This link carries buyback settings for ${c.corp || 'a corp'} (${Object.entries(c.rates).filter(([, v]) => +v).length} categories accepted).`;
  } catch (e) {
    err('That settings link is damaged.');
  }
}
$('#bsUse').onclick = () => {
  if (!BB.pending) return;
  store.set('bbLocal', BB.pending);
  BB.pending = null;
  $('#bsImport').hidden = true;
  bbLoadCfg().then(() => {
    bbForm();
    bbPolicy();
  });
};
$('#bsSkip').onclick = () => {
  BB.pending = null;
  $('#bsImport').hidden = true;
};

// ---------- tab ----------
function bbTab(t) {
  BB.tab = t;
  document.querySelectorAll('#bbModes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === t));
  $('#bbSell').hidden = t !== 'sell';
  $('#bbSet').hidden = t !== 'settings';
  $('#bbVer').hidden = t !== 'verify';
  if (t === 'settings') bbForm();
}
document.querySelectorAll('#bbModes button').forEach(b => (b.onclick = () => bbTab(b.dataset.m)));
async function openBuyback(sub) {
  await bbLoadCfg();
  bbPolicy();
  try {
    await mfStatic();
  } catch (e) {
    $('#bbMsg').textContent = e.message;
  }
  const m = (sub || '').match(/^(q|cfg)\/([\w-]+)/);
  if (m && m[1] === 'q') bbVerify(m[2]);
  else if (m && m[1] === 'cfg') bbImport(m[2]);
  else bbTab(BB.tab === 'verify' ? 'sell' : BB.tab);
  renderBB();
}
