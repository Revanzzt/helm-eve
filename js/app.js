// HELM (Heathen EVE Logistics & Markets) — App: order helper, price alerts, backup, watchlist, routing and start-up. Loaded last.
// Files load in the order index.html lists them (core, market, appraisal … app) and share one global scope.

// ---------- order helper ----------
const tick = p => Math.max(0.01, 10 ** (Math.floor(Math.log10(Math.max(p, 0.01))) - 3));
const r2 = v => Math.round(v * 100) / 100;
function under(c) {
  const t = tick(c * (1 - 1e-9));
  let v = Math.floor((c - 1e-9) / t) * t;
  if (c - v < 1e-9) v -= t;
  return r2(Math.max(0.01, v));
}
function over(c) {
  const t = tick(c);
  return r2(Math.floor(c / t + 1e-9) * t + t);
}
const relistFee = (oldP, newP, qty) => {
  const f = fees(),
    rd = Math.min(1, 0.5 + 0.06 * FS.abr);
  return qty * (f.bf * (1 - rd) * newP + f.bf * Math.max(newP - oldP, 0));
};
const myOrders = () => store.get('myorders', {});
function loadHelper() {
  const o = myOrders()[state.hub + ':' + state.type] || {};
  $('#ohSide').value = o.side || 'sell';
  $('#ohPrice').value = o.price || '';
  $('#ohQty').value = o.qty || '';
  $('#ohCost').value = o.cost || '';
  $('#ohCostL').hidden = $('#ohSide').value === 'buy';
}
function saveHelper() {
  const m = myOrders(),
    k = state.hub + ':' + state.type,
    price = +$('#ohPrice').value;
  if (price > 0)
    m[k] = {
      side: $('#ohSide').value,
      price,
      qty: +$('#ohQty').value || 0,
      cost: +$('#ohCost').value || 0,
      n: state.info?.name || nameOf(state.type),
    };
  else delete m[k];
  store.set('myorders', m);
  $('#ohCostL').hidden = $('#ohSide').value === 'buy';
  renderHelper();
  renderWatch(false);
}
['ohSide', 'ohPrice', 'ohQty', 'ohCost'].forEach(id => $('#' + id).addEventListener('input', saveHelper));
$('#ohClear').onclick = () => {
  $('#ohPrice').value = '';
  $('#ohQty').value = '';
  $('#ohCost').value = '';
  saveHelper();
};
function renderHelper() {
  const out = $('#ohOut');
  if (!state.type || !state.orders) {
    out.innerHTML = '';
    return;
  }
  const h = hub(),
    side = $('#ohSide').value,
    my = +$('#ohPrice').value,
    qty = Math.max(1, +$('#ohQty').value || 1),
    cost = +$('#ohCost').value || 0,
    f = fees();
  const b = best(state.orders, h, true);
  if (!(my > 0)) {
    out.innerHTML = `<div class="stat" style="grid-column:1/-1"><span>No order entered</span><b>—</b><i class="mute">Type your order's price from the game's Market → My Orders tab.</i></div>`;
    return;
  }
  const list = side === 'sell' ? b.s : b.b,
    eps = 1e-6;
  const ahead = list.filter(o => (side === 'sell' ? o.price < my - eps : o.price > my + eps));
  const tied = list.filter(o => Math.abs(o.price - my) < eps).length;
  const cell = (cls, l, v, sub, t) =>
    `<div class="stat ${cls}"><span>${l}</span><b title="${t || ''}">${v}</b>${sub ? `<i class="mute">${sub}</i>` : ''}</div>`;
  let pos, target, beatSub;
  if (!ahead.length) {
    const behind = list.find(o => (side === 'sell' ? o.price > my + eps : o.price < my - eps));
    pos = cell(
      'pos',
      `Position at ${esc(h.n)}`,
      tied > 1 ? 'Tied for best' : 'Best price',
      behind
        ? `Next order ${isk(behind.price)} · ${short(Math.abs(behind.price - my))} behind you`
        : 'No competing orders'
    );
    target = my;
    beatSub = 'You are already on top — no update needed.';
  } else {
    const c = ahead[0];
    target = side === 'sell' ? under(c.price) : over(c.price);
    pos = cell(
      'neg',
      `Position at ${esc(h.n)}`,
      `Outbid by ${ahead.length}`,
      `Best competing ${side} ${isk(c.price)} · ${int(ahead.reduce((a, o) => a + o.volume_remain, 0))} units ahead of you`
    );
  }
  const fee = target !== my ? relistFee(my, target, qty) : 0;
  let per = null,
    perLab = '';
  if (side === 'sell' && cost > 0) {
    per = target * (1 - f.st) - cost;
    perLab = `${isk(target)} × (1 − ${(f.st * 100).toFixed(2)}% tax) − your cost`;
  }
  if (side === 'buy') {
    per = b.sell != null ? b.sell * (1 - f.bf - f.st) - target : null;
    perLab =
      b.sell != null
        ? `If filled at ${short(target)} and relisted at today's best sell ${short(b.sell)}, after fees`
        : 'No sell orders to compare against';
  }
  const tot = per == null ? null : per * qty - fee;
  out.innerHTML =
    pos +
    cell(
      '',
      ahead.length ? 'Price to beat' : 'Your price',
      isk(target),
      ahead.length ? `${side === 'sell' ? 'Undercut' : 'Outbid'} by one valid tick (${isk(tick(target))})` : beatSub,
      isk(target) + ' ISK'
    ) +
    cell(
      '',
      'Update fee',
      ahead.length ? short(fee) + ' ISK' : '—',
      ahead.length
        ? `${int(qty)} units · ${(f.bf * 100).toFixed(2)}% broker, ${Math.round((0.5 + 0.06 * FS.abr) * 100)}% relist discount`
        : '',
      isk(fee)
    ) +
    cell(
      tot == null ? '' : tot > 0 ? 'pos' : 'neg',
      side === 'sell' ? 'Profit if it all sells' : 'Margin if filled',
      tot == null ? '—' : (tot > 0 ? '+' : '') + short(tot) + ' ISK',
      per == null
        ? side === 'sell'
          ? 'Enter your cost per unit to see profit'
          : perLab
        : `${short(per)} per unit${fee ? ' minus update fee' : ''}`,
      perLab
    );
}
function otag(h, id, b) {
  const o = myOrders()[h.k + ':' + id];
  if (!o || !b) return '';
  const out = o.side === 'sell' ? b.sell != null && b.sell < o.price - 1e-6 : b.buy != null && b.buy > o.price + 1e-6;
  return out
    ? '<span class="tag s" title="Your ' + o.side + ' order has been outbid">outbid</span>'
    : '<span class="tag b" title="Your ' + o.side + ' order is the best price">best</span>';
}

// ---------- alerts ----------
const alerts = () => store.get('alerts', []),
  saveAlerts = a => store.set('alerts', a);
const hubN = k => HUBS.find(h => h.k === k)?.n || k;
$('#alertBtn').onclick = () => {
  const f = $('#alertForm');
  f.hidden = !f.hidden;
  if (!f.hidden) {
    const b = state.orders ? best(state.orders, hub(), true) : null;
    $('#alPrice').value = b && b.sell ? Math.round(b.sell) : '';
    $('#alHub').textContent = `at ${hub().n} station`;
    $('#alPrice').focus();
  }
};
$('#alCancel').onclick = () => ($('#alertForm').hidden = true);
$('#alAdd').onclick = () => {
  const price = +$('#alPrice').value;
  if (!(price > 0)) {
    $('#alPrice').focus();
    return;
  }
  const a = alerts();
  a.push({
    id: Date.now(),
    type: state.type,
    n: state.info?.name || nameOf(state.type),
    hub: state.hub,
    side: $('#alSide').value,
    op: $('#alOp').value,
    price,
    hit: null,
    last: null,
  });
  saveAlerts(a);
  $('#alertForm').hidden = true;
  renderAlerts();
  checkAlerts();
  unlockAudio();
};
function alertRow(x, showName) {
  return `<div class="al ${x.hit ? 'hit' : ''}"><div>${showName ? `<a class="il" href="#${x.type}">${esc(x.n)}</a> ` : ''}<span class="mute">Best ${x.side} at ${esc(hubN(x.hub))} ${x.op === 'below' ? '≤' : '≥'} ${short(x.price)}</span><br><span class="${x.hit ? 'up' : 'mute'}">${x.hit ? `Triggered ${ago(x.hit)} at ${short(x.hitPrice)}` : x.last != null ? `Now ${short(x.last)} — waiting` : 'Waiting for first check'}</span></div><div class="alb">${x.hit ? `<button class="btn sm" data-rearm="${x.id}">Re-arm</button>` : ''}<button class="x" data-del="${x.id}" aria-label="Delete alert">×</button></div></div>`;
}
function renderAlerts() {
  const a = alerts();
  $('#alertList').innerHTML = a.length
    ? a.map(x => alertRow(x, true)).join('')
    : '<div class="empty">No alerts yet. Open an item and press Add alert.</div>';
  $('#itemAlerts').innerHTML = state.type
    ? a
        .filter(x => x.type === state.type)
        .map(x => alertRow(x, false))
        .join('')
    : '';
  const un = a.filter(x => x.hit && !x.seen),
    ob = typeof OB !== 'undefined' ? OB.items : [],
    bar = $('#alertBar');
  bar.hidden = !un.length && !ob.length;
  bar.innerHTML =
    un.length || ob.length
      ? `<div>${un.length ? `<b>Price alert${un.length > 1 ? 's' : ''}:</b> ${un.map(x => `<a class="il" href="#${x.type}">${esc(x.n)}</a> best ${x.side} at ${esc(hubN(x.hub))} is ${short(x.hitPrice)} (target ${x.op === 'below' ? '≤' : '≥'} ${short(x.price)})`).join(' · ')}` : ''}${un.length && ob.length ? '<br>' : ''}${ob.length ? `<b>Outbid:</b> ${ob.map(f => `<a class="il" href="#pilot">${esc(f.n)}</a> ${f.o.is_buy_order ? 'buy' : 'sell'} (${esc(f.c.name)}) — beat it at ${isk(f.st.beat)}`).join(' · ')}` : ''}</div><button class="btn" id="alDismiss">Dismiss</button>`
      : '';
}
document.addEventListener('click', e => {
  const d = e.target.closest('[data-del]'),
    ra = e.target.closest('[data-rearm]');
  if (d) {
    saveAlerts(alerts().filter(x => x.id !== +d.dataset.del));
    renderAlerts();
  } else if (ra) {
    const a = alerts();
    a.forEach(x => {
      if (x.id === +ra.dataset.rearm) {
        x.hit = null;
        x.seen = false;
      }
    });
    saveAlerts(a);
    renderAlerts();
    checkAlerts();
  } else if (e.target.id === 'alDismiss') {
    const a = alerts();
    a.forEach(x => {
      if (x.hit) x.seen = true;
    });
    saveAlerts(a);
    OB.items = [];
    renderAlerts();
  }
});
async function checkAlerts() {
  const groups = [
    ...new Set(
      alerts()
        .filter(x => !x.hit)
        .map(x => x.hub + ':' + x.type)
    ),
  ];
  if (!groups.length) return;
  const fired = [];
  await pool(groups, 4, async g => {
    const [hk, t] = g.split(':'),
      h = HUBS.find(z => z.k === hk);
    if (!h) return;
    try {
      const b = best(await getOrders(h.r, +t), h, true),
        cur = alerts();
      cur.forEach(x => {
        if (x.hub !== hk || x.type !== +t || x.hit) return;
        const v = x.side === 'sell' ? b.sell : b.buy;
        x.last = v;
        if (v != null && (x.op === 'below' ? v <= x.price : v >= x.price)) {
          x.hit = Date.now();
          x.hitPrice = v;
          x.seen = false;
          fired.push(x);
        }
      });
      saveAlerts(cur);
    } catch (e) {}
  });
  renderAlerts();
  if (fired.length) notify(fired);
}
let actx = null;
function unlockAudio() {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch (e) {}
}
document.addEventListener('pointerdown', unlockAudio, { once: true });
function beep() {
  try {
    if (!actx) return;
    [0, 0.22].forEach(d => {
      const o = actx.createOscillator(),
        g = actx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, actx.currentTime + d);
      g.gain.exponentialRampToValueAtTime(0.2, actx.currentTime + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + d + 0.18);
      o.connect(g).connect(actx.destination);
      o.start(actx.currentTime + d);
      o.stop(actx.currentTime + d + 0.2);
    });
  } catch (e) {}
}
function notify(list) {
  attention(
    list.map(x => ({
      title: 'Price alert: ' + x.n,
      body: `Best ${x.side} at ${hubN(x.hub)} is ${isk(x.hitPrice)} ISK (your target ${x.op === 'below' ? '≤' : '≥'} ${short(x.price)})`,
    })),
    'Price alert — ' + list[0].n
  );
}
function notifBtn() {
  const b = $('#notifBtn');
  if (!('Notification' in window)) {
    b.hidden = true;
    return;
  }
  const p = Notification.permission;
  b.textContent =
    p === 'granted' ? 'Notifications on' : p === 'denied' ? 'Notifications blocked' : 'Enable notifications';
  b.disabled = p !== 'default';
}
$('#notifBtn').onclick = async () => {
  unlockAudio();
  try {
    await Notification.requestPermission();
  } catch (e) {}
  notifBtn();
};

// ---------- backup ----------
const bkMsg = t => ($('#bkMsg').textContent = t);
function backupText() {
  const data = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        k.startsWith('emt.') &&
        !['emt.index', 'emt.idxMeta', 'emt.vols', 'emt.chars', 'emt.pkce', 'emt.activeChar'].includes(k)
      )
        data[k] = localStorage.getItem(k);
    }
  } catch (e) {}
  return JSON.stringify({ app: 'helm', version: 1, saved: new Date().toISOString(), data });
}
$('#bkDownload').onclick = () => {
  try {
    const blob = new Blob([backupText()], { type: 'application/json' }),
      a = document.createElement('a'),
      d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = `helm-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    bkMsg('Backup downloaded.');
  } catch (e) {
    bkMsg('Download blocked — use Copy backup instead.');
  }
};
$('#bkCopy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(backupText());
    bkMsg('Backup copied — paste it somewhere safe.');
  } catch (e) {
    $('#bkPanel').hidden = false;
    $('#bkText').value = backupText();
    $('#bkText').select();
    bkMsg('Clipboard blocked — the backup is selected below; copy it with Ctrl+C.');
  }
};
$('#bkRestore').onclick = () => {
  $('#bkPanel').hidden = !$('#bkPanel').hidden;
};
$('#bkFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (f) $('#bkText').value = await f.text();
});
$('#bkApply').onclick = () => {
  let j;
  try {
    j = JSON.parse($('#bkText').value);
  } catch (e) {
    bkMsg("That isn't a valid backup.");
    return;
  }
  if (!j || !['helm', 'heathen-eve-market-tracker'].includes(j.app) || typeof j.data !== 'object') {
    bkMsg("That isn't a HELM backup.");
    return;
  }
  // only settings and lists the backup is meant to carry (never logins), and only valid JSON
  const OK =
    /^emt\.(fees|refine|hub|scope|range|mode|cargo|routeF|haulRank|watch|alerts|recent|cmp|myorders|customHubs|depthR|obOn|wantScopes|scSet|scVol|scPct|scCustom|orIn|orSys|orCargo|orComp|orMode|cpSet|cpWhere|cpMin|apIn|indTab|brSys|brHs|brPrem|brRegs|mf|pi|piTab|piAlert|jobAlert|bbLocal|bbIn|snap\.[\w.-]+)$/;
  let n = 0,
    skipped = 0;
  try {
    Object.entries(j.data).forEach(([k, v]) => {
      if (OK.test(k) && typeof v === 'string') {
        try {
          JSON.parse(v);
        } catch (e) {
          skipped++;
          return;
        }
        localStorage.setItem(k, v);
        n++;
      } else skipped++;
    });
  } catch (e) {
    bkMsg('Restore stopped: browser storage is full.');
    return;
  }
  bkMsg(
    `Restored ${n} entries from ${String(j.saved || '').slice(0, 10)}${skipped ? ` (${skipped} unknown entries skipped)` : ''}. Reloading…`
  );
  setTimeout(() => location.reload(), 800);
};

// ---------- watchlist ----------
const wl = () => store.get('watch', []);
function updWatchBtn() {
  const on = wl().some(w => w.id === state.type);
  const b = $('#watchBtn');
  b.textContent = on ? '★ Watching' : '☆ Watch';
  b.classList.toggle('on', on);
}
$('#watchBtn').onclick = () => {
  if (!state.type) return;
  let w = wl();
  if (w.some(x => x.id === state.type)) w = w.filter(x => x.id !== state.type);
  else w.push({ id: state.type, n: state.info?.name || nameOf(state.type) });
  store.set('watch', w);
  updWatchBtn();
  renderWatch(true);
  if (state.mode === 'rec') drawChart();
};
const wlPrices = new Map();
let wlTok = 0;
async function renderWatch(fetchNow) {
  const w = wl(),
    h = hub();
  $('#wlSub').textContent =
    `${state.scope === 'station' ? (h.struct ? h.n : h.n + ' station') : h.rn} prices. Click a row to open it.`;
  if (!w.length) {
    $('#wlT').innerHTML =
      `<tr><td colspan="5" class="empty" style="cursor:default">Nothing watched yet. Open an item and press ☆ Watch.</td></tr>`;
    return;
  }
  const paint = () => {
    $('#wlT').innerHTML = w
      .map(x => {
        const p = wlPrices.get(h.k + ':' + x.id);
        const b = p && p.o ? best(p.o, h) : null;
        const sp = spark(h.k, x.id);
        return `<tr data-id="${x.id}"><td><div class="nm"><img src="${IMG(x.id)}" alt=""><span title="${esc(x.n)}">${esc(x.n)}</span>${otag(h, x.id, b)}</div></td><td class="num dn" title="${b ? isk(b.sell) : ''}">${p ? (p.e ? '!' : short(b.sell)) : '…'}</td><td class="num up" title="${b ? isk(b.buy) : ''}">${p ? (p.e ? '!' : short(b.buy)) : '…'}</td><td class="num" title="${sp.ch == null ? 'Not enough recorded prices yet' : 'Best sell ' + pct(sp.ch) + ' over the last 24h'}">${sp.svg}</td><td class="x"><button data-rm="${x.id}" aria-label="Remove ${esc(x.n)}">×</button></td></tr>`;
      })
      .join('');
  };
  paint();
  if (!fetchNow && w.every(x => wlPrices.has(h.k + ':' + x.id))) return;
  const my = ++wlTok;
  await pool(w, 4, async x => {
    const k = h.k + ':' + x.id;
    try {
      const o = await getOrders(h.r, x.id);
      record(h, x.id, best(o, h, true));
      wlPrices.set(k, { o });
    } catch (e) {
      wlPrices.set(k, { e: 1 });
    }
    if (my === wlTok) paint();
  });
  snapNote();
}
$('#wlT').addEventListener('click', e => {
  const rm = e.target.closest('[data-rm]');
  if (rm) {
    e.stopPropagation();
    store.set(
      'watch',
      wl().filter(x => x.id !== +rm.dataset.rm)
    );
    updWatchBtn();
    renderWatch(false);
    return;
  }
  const tr = e.target.closest('tr[data-id]');
  if (tr) go(+tr.dataset.id);
});
$('#wlRefresh').onclick = () => {
  dropOrders();
  wlPrices.clear();
  renderWatch(true);
};
setInterval(() => {
  dropOrders();
  wlPrices.clear();
  renderWatch(true);
  checkAlerts();
  checkOutbid();
  if (state.type && state.view === 'item' && !document.hidden) loadMarket();
}, 5 * 60e3);

// ---------- routing ----------
function route() {
  const h = location.hash.slice(1),
    id = /^\d+$/.test(h) ? +h : 0;
  if (id) {
    if (id !== state.type) openType(id);
    else view('item');
  } else if (h === 'appraise') {
    view('appraise');
    apHubNote();
  } else if (h === 'scan') view('scan');
  else if (h === 'ore') view('ore');
  else if (h === 'mine') view('mine');
  else if (h === 'intel') view('intel');
  else if (h === 'pilot') view('pilot');
  else if (h === 'industry') view('industry');
  else if (h === 'pi') view('pi');
  else if (h === 'buyback' || h.startsWith('buyback/')) {
    view('buyback');
    openBuyback(h.slice(8));
  } else if (h === 'market' && state.type) view('item');
  else {
    view('home');
    renderLanding();
  }
}
window.addEventListener('hashchange', route);
$('#brand').onclick = () => {
  location.hash = 'home';
};
showFees();
setScope(state.scope);
setMode(state.mode);
orMode(store.get('orMode', 'sell'));
showRS();
renderPilotCard();
(async () => {
  try {
    await handleCallback();
  } catch (e) {
    err(e.message);
  }
  initIndex();
  snapNote();
  renderLanding();
  route();
  renderWatch(true);
  renderAlerts();
  checkAlerts();
  notifBtn();
  renderPilotCard();
  if (activeChar()) syncPilot();
  sdeNote();
})();
async function sdeNote() {
  const el = document.getElementById('sdeNote');
  if (!el) return;
  try {
    const m = await sde('meta'),
      src = m.source || {},
      c = m.counts || {};
    el.textContent = `Static data from CCP: ${src.release && src.release !== 'local' ? 'release ' + src.release : 'SDE'}${src.build || src.buildNumber ? ' (build ' + (src.build || src.buildNumber) + ')' : ''}, rebuilt ${String(m.generated || '').slice(0, 10)} — ${int(c.blueprints || 0)} blueprints, ${int(c.typematerials || 0)} reprocessable items, ${int(c.schematics || 0)} PI schematics.`;
  } catch (e) {
    el.textContent =
      location.protocol === 'file:'
        ? 'Static data (industry, PI, reprocessing) loads on the hosted site only.'
        : 'Static data not built yet — it appears after the weekly update runs on GitHub.';
  }
}
