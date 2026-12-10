// ---------- Home: command center for logged-in pilots ----------
// One screen with what needs doing across every logged-in character. It reuses what the other tabs already load:
// industry jobs (JB, manufacture.js), PI colonies (PCOL, pi.js), outbid orders (obSeen, pilot.js), hold timers
// (MN, mining.js), and the last scans (SCH, MNX). Only wallets are fetched here.
const DASH = { wallets: new Map(), busy: false, at: 0 };
const WALLET_SCOPE = 'esi-wallet.read_character_wallet.v1';
const PORTRAIT = id => `https://images.evetech.net/characters/${id}/portrait?size=64`;
const dashChars = () => Object.values(chars()).filter(c => c && c.id);
const ago2 = ms => mnDur(ms / 60e3);

async function dashLoad(force) {
  const cs = dashChars();
  if (!cs.length || DASH.busy) return;
  if (!force && Date.now() - DASH.at < 120e3) return;
  DASH.busy = true;
  $('#dashMsg').textContent = 'Updating…';
  let ok = false;
  try {
    // each loader is started inside try, so one that throws straight away can't leave the dashboard stuck
    const start = f => {
      try {
        return Promise.resolve(f()).catch(() => null);
      } catch (e) {
        return null;
      }
    };
    const waits = [];
    if (typeof loadJobs === 'function') waits.push(start(() => loadJobs(true)));
    if (typeof loadColonies === 'function') waits.push(start(() => loadColonies(true)));
    if (typeof checkOutbid === 'function') waits.push(start(() => checkOutbid()));
    await pool(cs, 3, async c => {
      if (c.bad || !hasScope(c, WALLET_SCOPE)) return;
      try {
        const r = await authEsi(c, `/characters/${c.id}/wallet/`, 120e3);
        if (r) DASH.wallets.set(c.id, +r.data);
      } catch (e) {}
    });
    await Promise.all(waits);
    // the jobs or colonies may still be loading from start-up; wait for them (up to half a minute)
    for (
      let i = 0;
      i < 60 && ((typeof JB !== 'undefined' && JB.busy) || (typeof PCOL !== 'undefined' && PCOL.busy));
      i++
    )
      await sleep(500);
    ok = true;
  } catch (e) {
    // reported in the status line below; the dashboard shows what it has
  } finally {
    // always clear the busy flag, or a single failure would stop the dashboard refreshing until a reload
    DASH.at = Date.now();
    DASH.busy = false;
    $('#dashMsg').textContent = ok ? 'Updated just now.' : 'Couldn’t update everything — press Refresh to try again.';
    renderHome();
  }
}
$('#dashRef').onclick = () => dashLoad(true);

// what's waiting on each character
function dashFor(c) {
  const now = Date.now(),
    jobs = (typeof JB !== 'undefined' && JB.list ? JB.list : []).filter(j => j.ch === c.name),
    cols = (typeof PCOL !== 'undefined' && PCOL.list ? PCOL.list : []).filter(p => p.chId === c.id),
    ext = cols.flatMap(p => p.ext.filter(e => e.end).map(e => ({ p, e }))),
    outbid = Object.keys(store.get('obSeen', {})).filter(k => k.startsWith(c.id + ':')).length,
    miner = (MN.miners || []).find(m => m.n.trim().toLowerCase() === c.name.toLowerCase());
  return {
    c,
    wallet: DASH.wallets.get(c.id),
    jobs,
    ready: jobs.filter(j => j.end <= now),
    running: jobs.filter(j => j.end > now),
    cols,
    stopped: ext.filter(x => x.e.end <= now),
    next: ext.filter(x => x.e.end > now).sort((a, b) => a.e.end - b.e.end)[0] || null,
    outbid,
    miner,
    scopes: {
      wallet: hasScope(c, WALLET_SCOPE),
      jobs: typeof JOB_SCOPE !== 'undefined' && hasScope(c, JOB_SCOPE),
      pi: typeof PI_SCOPE !== 'undefined' && hasScope(c, PI_SCOPE),
      orders: hasScope(c, 'esi-markets.read_character_orders.v1'),
    },
  };
}
function renderHome() {
  const cs = dashChars();
  $('#dash').hidden = !cs.length;
  if (!cs.length) return;
  const now = Date.now(),
    D = cs.map(dashFor);
  // totals
  const sum = (f, ok) => D.filter(ok || (() => true)).reduce((a, d) => a + (f(d) || 0), 0),
    anyWallet = D.some(d => d.wallet != null);
  $('#dashStats').innerHTML = [
    [anyWallet ? short(sum(d => d.wallet)) : '—', 'ISK in wallets'],
    [int(sum(d => d.ready.length)), 'jobs ready to deliver'],
    [int(sum(d => d.running.length)), 'jobs running'],
    [int(sum(d => d.outbid)), 'orders outbid'],
    [int(sum(d => d.stopped.length)), 'extractors stopped'],
  ]
    .map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`)
    .join('');
  // action center, most urgent first
  const act = [];
  D.forEach(d => {
    const n = esc(d.c.name);
    if (d.c.bad) act.push([0, `<b>${n}</b>'s login has expired — log in again under My pilot.`, '#pilot']);
    d.stopped.forEach(x =>
      act.push([1, `<b>${n}</b>: extractor on ${esc(x.p.name)} stopped ${ago2(now - x.e.end)} ago`, '#pi'])
    );
    if (d.ready.length)
      act.push([
        2,
        `<b>${n}</b>: ${int(d.ready.length)} industry job${d.ready.length > 1 ? 's' : ''} ready to deliver`,
        '#industry',
      ]);
    if (d.outbid)
      act.push([3, `<b>${n}</b>: ${int(d.outbid)} market order${d.outbid > 1 ? 's' : ''} outbid`, '#pilot']);
    if (d.miner && d.miner.end)
      act.push(
        d.miner.end <= now
          ? [1, `<b>${n}</b>: ore hold full`, '#mine']
          : [5, `<b>${n}</b>: ore hold full in ${ago2(d.miner.end - now)}`, '#mine']
      );
    if (d.next && d.next.e.end - now < 2 * 3600e3)
      act.push([4, `<b>${n}</b>: extractor on ${esc(d.next.p.name)} stops in ${ago2(d.next.e.end - now)}`, '#pi']);
  });
  // ore hold timers for miners that aren't logged-in characters
  (MN.miners || [])
    .filter(m => m.end && !cs.some(c => c.name.toLowerCase() === m.n.trim().toLowerCase()))
    .forEach(m =>
      act.push(
        m.end <= now
          ? [1, `<b>${esc(m.n)}</b>: ore hold full`, '#mine']
          : [5, `<b>${esc(m.n)}</b>: ore hold full in ${ago2(m.end - now)}`, '#mine']
      )
    );
  act.sort((a, b) => a[0] - b[0]);
  $('#dashAct').innerHTML = act.length
    ? act.map(([p, t, h]) => `<li class="${p <= 1 ? 'urgent' : ''}"><a class="il" href="${h}">${t}</a></li>`).join('')
    : `<li class="mute">${DASH.at ? 'All clear — nothing needs you right now.' : 'Checking your characters…'}</li>`;
  // characters
  $('#dashChars').innerHTML = D.map(d => {
    const line = (label, v) => `<div><span class="mute">${label}</span> ${v}</div>`;
    const miss = '<span class="mute">no permission</span>';
    return `<div class="dchar"><img src="${PORTRAIT(d.c.id)}" alt="" width="48" height="48"><div><b>${esc(d.c.name)}</b>${
      d.c.id === (activeChar() || {}).id ? ' <span class="mute">· active</span>' : ''
    }
      ${line('Wallet', !d.scopes.wallet ? miss : d.wallet == null ? '…' : short(d.wallet) + ' ISK')}
      ${line('Jobs', !d.scopes.jobs ? miss : `${int(d.running.length)} running${d.ready.length ? `, <b class="up">${int(d.ready.length)} ready</b>` : ''}`)}
      ${line('PI', !d.scopes.pi ? miss : !d.cols.length ? 'no colonies' : `${int(d.cols.length)} colon${d.cols.length > 1 ? 'ies' : 'y'}${d.stopped.length ? `, <b class="dn">${int(d.stopped.length)} stopped</b>` : d.next ? `, next stop in ${ago2(d.next.e.end - now)}` : ''}`)}
      ${line('Orders', !d.scopes.orders ? miss : d.outbid ? `<b class="dn">${int(d.outbid)} outbid</b>` : 'none outbid')}
      ${d.miner && d.miner.end ? line('Ore hold', d.miner.end <= now ? '<b class="up">full</b>' : 'full in ' + ago2(d.miner.end - now)) : ''}
    </div></div>`;
  }).join('');
  // best results from this session's scans
  const ore = MNX.rows && MNX.rows.length ? MNX.rows.reduce((a, r) => (r.best > a.best ? r : a)) : null,
    trade =
      typeof SCH !== 'undefined' && SCH.rows.length ? SCH.rows.reduce((a, r) => (r.profit > a.profit ? r : a)) : null;
  $('#dashBest').innerHTML = [
    ore
      ? `<a class="chip t" href="#mine">Best ore: <b>${esc(ore.n)}</b> · ${int(ore.best)} ISK/m³ ${esc(ore.via.toLowerCase())} at ${esc(MNX.hub ? MNX.hub.n : '')}</a>`
      : '<a class="chip t" href="#mine">Find the best ore to mine →</a>',
    trade
      ? `<a class="chip t" href="#scan">Best trade: <b>${esc(trade.n)}</b> · ${esc(trade.from)} → ${esc(trade.to)} · +${short(trade.profit)}${trade.risk ? ` · ${esc(trade.risk.txt)}` : ''}</a>`
      : '<a class="chip t" href="#scan">Find a trade between hubs →</a>',
  ].join('');
}
// keep countdowns and "ago" times fresh while the home page is open
setInterval(() => {
  if (!document.hidden && state.view === 'home' && dashChars().length) renderHome();
}, 15e3);
function openHome() {
  renderHome();
  dashLoad(false);
}
