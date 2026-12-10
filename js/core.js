// HELM (Heathen EVE Logistics & Markets) — Core: hubs, built-in item list, formatting helpers, storage, and the ESI client (caching, rate limits, retries).
// Files load in the order index.html lists them (core, market, appraisal … app) and share one global scope.

const ESI = 'https://esi.evetech.net/latest';
const IMG = id => `https://images.evetech.net/types/${id}/icon?size=64`;
const HUBS = [
  { k: 'jita', n: 'Jita', rn: 'The Forge', r: 10000002, s: 60003760, sys: 30000142 },
  { k: 'amarr', n: 'Amarr', rn: 'Domain', r: 10000043, s: 60008494, sys: 30002187 },
  { k: 'dodixie', n: 'Dodixie', rn: 'Sinq Laison', r: 10000032, s: 60011866, sys: 30002659 },
  { k: 'rens', n: 'Rens', rn: 'Heimatar', r: 10000030, s: 60004588, sys: 30002510 },
  { k: 'hek', n: 'Hek', rn: 'Metropolis', r: 10000042, s: 60005686, sys: 30002053 },
];
// Quick-search list. Any other item can be opened by its exact in-game name or type ID.
const ITEMS = [];
const add = (cat, s) =>
  s.split(';').forEach(p => {
    const [id, n] = p.split(':');
    ITEMS.push({ id: +id, n, c: cat });
  });
add('Mineral', '34:Tritanium;35:Pyerite;36:Mexallon;37:Isogen;38:Nocxium;39:Zydrine;40:Megacyte;11399:Morphite');
add('Special', '44992:PLEX;40520:Large Skill Injector;45635:Small Skill Injector;40519:Skill Extractor');
add(
  'Ice product',
  '16272:Heavy Water;16273:Liquid Ozone;16274:Helium Isotopes;16275:Strontium Clathrates;17887:Oxygen Isotopes;17888:Nitrogen Isotopes;17889:Hydrogen Isotopes'
);
add('Fuel block', '4051:Caldari Fuel Block;4246:Minmatar Fuel Block;4247:Amarr Fuel Block;4312:Gallente Fuel Block');
add(
  'Moon material',
  '16633:Hydrocarbons;16634:Atmospheric Gases;16635:Evaporite Deposits;16636:Silicates;16637:Tungsten;16638:Titanium;16639:Scandium;16640:Cobalt;16641:Chromium;16642:Vanadium;16643:Cadmium;16644:Platinum;16646:Mercury;16647:Caesium;16648:Hafnium;16649:Technetium;16650:Dysprosium;16651:Neodymium;16652:Promethium;16653:Thulium'
);
add(
  'Ore',
  '1230:Veldspar;1228:Scordite;1224:Pyroxeres;18:Plagioclase;1227:Omber;20:Kernite;1226:Jaspet;1231:Hemorphite;21:Hedbergite;1229:Gneiss;1232:Dark Ochre;19:Spodumain;1225:Crokite;1223:Bistot;22:Arkonor;11396:Mercoxit'
);
add('Planetary', '44:Enriched Uranium;3689:Mechanical Parts;9832:Coolant;9848:Robotics;28668:Nanite Repair Paste');
add(
  'Ship',
  '587:Rifter;603:Merlin;597:Punisher;594:Incursus;583:Condor;589:Executioner;585:Slasher;602:Kestrel;593:Tristan;605:Heron;29248:Magnate;607:Imicus;586:Probe;32880:Venture;16240:Catalyst;16238:Cormorant;16236:Coercer;16242:Thrasher;621:Caracal;627:Thorax;626:Vexor;623:Moa;622:Stabber;629:Rupture;2006:Omen;624:Maller;628:Arbitrator;24698:Drake;24702:Hurricane;24696:Harbinger;24700:Myrmidon;16229:Brutix;16227:Ferox;16233:Prophecy;16231:Cyclone;638:Raven;640:Scorpion;641:Megathron;642:Apocalypse;643:Armageddon;644:Typhoon;645:Dominix;639:Tempest;24688:Rokh;24690:Hyperion;24692:Abaddon;24694:Maelstrom;17738:Machariel;17736:Nightmare;17740:Vindicator;17918:Rattlesnake;17920:Bhaalgorn;17715:Gila;33470:Stratios;33468:Astero;33472:Nestor;12005:Ishtar;11999:Vagabond;11993:Cerberus;22456:Sabre;29984:Tengu;29986:Legion;29988:Proteus;29990:Loki;28659:Paladin;28661:Kronos;28710:Golem;28665:Vargur;17478:Retriever;17480:Procurer;17476:Covetor;22544:Hulk;22548:Mackinaw;22546:Skiff;28606:Orca;28352:Rorqual;2998:Noctis;657:Iteron Mark V;648:Badger;1944:Bestower;655:Epithal;20185:Charon;20187:Obelisk;20189:Fenrir;20183:Providence'
);
add(
  'Module',
  '2048:Damage Control II;3841:Large Shield Extender II;519:Gyrostabilizer II;10190:Magnetic Field Stabilizer II;2364:Heat Sink II;22291:Ballistic Control System II;4405:Drone Damage Amplifier II;22542:Mining Laser Upgrade II;17482:Strip Miner I;17912:Modulated Strip Miner II'
);
add('Drone', '2454:Hobgoblin I;2456:Hobgoblin II;2185:Hammerhead II;2446:Ogre II;2488:Warrior II');
const CATS = [...new Set(ITEMS.map(i => i.c))];
const POPULAR = [44992, 40520, 34, 35, 16274, 4247, 17715, 29984, 22544, 28606];

const $ = s => document.querySelector(s);
// Broken item icons hide themselves (one listener instead of inline onerror handlers, so a strict CSP can apply).
document.addEventListener(
  'error',
  e => {
    if (e.target && e.target.tagName === 'IMG') e.target.style.visibility = 'hidden';
  },
  true
);
document.addEventListener(
  'load',
  e => {
    if (e.target && e.target.tagName === 'IMG') e.target.style.visibility = '';
  },
  true
);
const EMBLEM = document.querySelector('link[rel=icon]').href;
document.querySelectorAll('img[data-emblem]').forEach(i => (i.src = EMBLEM));
const esc = v =>
  String(v ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
// html`<b>${name}</b>` escapes every inserted value; nested html`` results and arrays of them go in as-is,
// and raw(s) marks a trusted HTML string. Use it for new code; tools/check_code.py guards the older templates.
const SAFE = Symbol('html');
const raw = s => ({
  [SAFE]: String(s ?? ''),
  toString() {
    return this[SAFE];
  },
});
const html = (parts, ...vals) => {
  const v = x => (x && x[SAFE] != null ? x[SAFE] : Array.isArray(x) ? x.map(v).join('') : esc(x));
  return raw(parts.reduce((a, p, i) => a + p + (i < vals.length ? v(vals[i]) : ''), ''));
};
const isk = n =>
  n == null || !isFinite(n) ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Sortable table: each <th data-k> gets a real button, so headings work from the keyboard (Tab, Enter/Space) and
// screen readers announce them; aria-sort on the th says which way it's sorted. st holds {sort, dir}; keys in asc
// start ascending (names, places, jumps), everything else descending (biggest first).
function sortable(root, st, render, asc = ['n']) {
  const ths = document.querySelectorAll(root + ' th[data-k]');
  ths.forEach(th => {
    th.innerHTML = `<button type="button" class="thsort">${th.innerHTML}</button>`;
    th.firstElementChild.addEventListener('click', () => {
      const k = th.dataset.k;
      st.dir = st.sort === k ? -st.dir : asc.includes(k) ? 1 : -1;
      st.sort = k;
      ths.forEach(x => x.removeAttribute('aria-sort'));
      th.setAttribute('aria-sort', st.dir > 0 ? 'ascending' : 'descending');
      render();
    });
  });
}
// Anonymous visit counter (GoatCounter, loaded by index.html with its automatic count turned off). HELM switches tabs
// without loading a page, so each tab view is counted here: the tab's name only (all item pages are '/item'), never
// an item, character or anything typed. Waits for the script if it hasn't loaded; does nothing if it's blocked.
let gcLast = '';
function countView(v) {
  const path = '/' + (/^\d+$/.test(v) ? 'item' : v || 'home');
  if (path === gcLast || location.protocol === 'file:') return;
  gcLast = path;
  const send = () => {
    try {
      window.goatcounter.count({ path, title: path.slice(1) });
    } catch (e) {}
  };
  if (window.goatcounter && window.goatcounter.count) return send();
  const s = document.querySelector('script[data-goatcounter]');
  if (s) s.addEventListener('load', () => gcLast === path && send(), { once: true });
}
// Stat tiles: statRow([[value, label], …]) shows the value big with its label under it; statTiles([[label, value,
// note], …]) shows a label, the value and a small note. Values and labels are HTML the caller has already escaped.
const statRow = items => items.map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');
// statTiles also takes [class, label, value, note] to colour a tile (e.g. 'pos' or 'neg').
const statTiles = items =>
  items
    .map(t => {
      const [c, l, b, n] = t.length > 3 ? t : ['', ...t];
      return `<div class="stat${c ? ' ' + c : ''}"><span>${l}</span><b>${b}</b><i class="mute">${n}</i></div>`;
    })
    .join('');
const int = n => (n == null || !isFinite(n) ? '—' : Math.round(n).toLocaleString('en-US'));
const short = n => {
  if (typeof n === 'string') n = +n;
  if (typeof n !== 'number' || !isFinite(n)) return '—';
  const a = Math.abs(n),
    f = (v, s) => (+v.toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 }) + s;
  return a >= 1e12
    ? f(n / 1e12, 't')
    : a >= 1e9
      ? f(n / 1e9, 'b')
      : a >= 1e6
        ? f(n / 1e6, 'm')
        : a >= 1e4
          ? f(n / 1e3, 'k')
          : (+n.toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 });
};
const pct = v => (v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(1) + '%');
let storeWarned = 0;
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem('emt.' + k);
      return v ? JSON.parse(v) : d;
    } catch (e) {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('emt.' + k, JSON.stringify(v));
      return true;
    } catch (e) {
      if (Date.now() - storeWarned > 60e3) {
        storeWarned = Date.now();
        setTimeout(() => {
          const el = document.getElementById('err');
          if (el) {
            el.hidden = false;
            el.textContent =
              "This browser's storage for the site is full, so a setting or recorded price wasn't saved. Clear recorded prices in the Data panel, or remove watchlist items.";
          }
        }, 0);
      }
      return false;
    }
  },
};
// shared UI helpers
const placeTip = (tip, x, width) => {
  tip.hidden = false;
  const tw = tip.offsetWidth;
  tip.style.left = (x + 14 + tw > width ? x - 14 - tw : x + 14) + 'px';
  tip.style.top = '12px';
};
// table sort: nulls last, strings by locale, numbers by value; d = 1 ascending, -1 descending
const byKey = (k, d) => (a, b) => {
  const x = a[k],
    y = b[k];
  if (x == null && y == null) return 0;
  if (x == null) return 1;
  if (y == null) return -1;
  return (typeof x === 'string' ? x.localeCompare(y) : x - y) * d;
};
// Something finished (price alert, outbid, job, extractor): sound, up to 4 desktop notifications, and a flashing
// tab title until the tab gets focus (or 10 minutes).
let flashT = null,
  flashBase = '';
function attention(notes, flash) {
  if (typeof beep === 'function') beep();
  try {
    if ('Notification' in window && Notification.permission === 'granted')
      notes.slice(0, 4).forEach(n => new Notification(n.title, { icon: EMBLEM, body: n.body }));
  } catch (e) {}
  if (!document.hidden && document.hasFocus()) return;
  if (!flashT) flashBase = document.title;
  clearInterval(flashT);
  let on = false,
    n = 0;
  const stop = () => {
    clearInterval(flashT);
    flashT = null;
    document.title = flashBase;
  };
  flashT = setInterval(() => {
    on = !on;
    document.title = on ? '● ' + flash : flashBase;
    if (++n > 600) stop();
  }, 1000);
  window.addEventListener('focus', stop, { once: true });
}
async function pool(list, n, fn) {
  const q = list.slice();
  await Promise.all(
    Array.from({ length: Math.min(n, q.length) }, async () => {
      while (q.length) await fn(q.shift());
    })
  );
}

// ---------- ESI with cache ----------
const cache = new Map();
// ---------- ESI hardening: identify the app, time out stalled requests, respect rate and error limits ----------
// Where HELM lives: the one place the GitHub repo and site address are written (they changed once already).
const REPO = 'Revanzzt/helm-eve';
const SITE = 'https://revanzzt.github.io/helm-eve/';
const SITE_SHORT = SITE.replace(/^https:\/\//, '').replace(/\/$/, '');
const ESI_UA = `HELM/1.2 (+https://github.com/${REPO})`;
const ESI_TIMEOUT = 25000;
// CCP asks apps to send X-Compatibility-Date (the date the code was last checked against ESI). It's sent only on requests
// that already need a CORS preflight (logged-in and POST), so public price lookups don't gain an extra round trip each.
// If a browser rejects it (CORS), requests are retried without it and it's switched off for the session.
const ESI_COMPAT = '2026-12-06';
let compatOn = true;
const NET = {
  pauseUntil: 0,
  why: '',
  rl: {},
  errRemain: null,
  errReset: null,
  stats: { req: 0, retry: 0, r429: 0, r420: 0, timeout: 0, s5xx: 0 },
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
function setPause(sec, why) {
  const until = Date.now() + Math.max(1, Math.min(+sec || 60, 300)) * 1000;
  if (until > NET.pauseUntil) {
    NET.pauseUntil = until;
    NET.why = why;
  }
  renderNetSoon();
}
async function gate() {
  while (Date.now() < NET.pauseUntil) await sleep(Math.min(1000, NET.pauseUntil - Date.now()));
}
function readLimits(h) {
  const g = h.get('x-ratelimit-group');
  if (g) {
    const lim = h.get('x-ratelimit-limit') || '',
      rem = h.get('x-ratelimit-remaining');
    NET.rl[g] = {
      limit: parseInt(lim) || null,
      win: lim.split('/')[1] || '',
      remaining: rem != null ? +rem : null,
      t: Date.now(),
    };
  }
  const er = h.get('x-esi-error-limit-remain');
  if (er != null) {
    NET.errRemain = +er;
    NET.errReset = +h.get('x-esi-error-limit-reset') || null;
    NET.errT = Date.now();
    if (NET.errRemain < 10) setPause(NET.errReset || 60, 'error limit nearly reached');
  }
}
async function esiFetch(url, init) {
  for (let attempt = 0; ; attempt++) {
    await gate();
    const low = Object.values(NET.rl).some(
      g => g.limit && g.remaining != null && g.remaining < g.limit * 0.1 && Date.now() - g.t < 900e3
    );
    if (low) await sleep(400);
    const ac = new AbortController(),
      to = setTimeout(() => ac.abort(), ESI_TIMEOUT);
    let res;
    NET.stats.req++;
    try {
      res = await fetch(url, Object.assign({}, init, { signal: ac.signal }));
    } catch (e) {
      clearTimeout(to);
      const timeout = e && e.name === 'AbortError';
      if (timeout) NET.stats.timeout++;
      renderNetSoon();
      if (attempt < 2) {
        NET.stats.retry++;
        await sleep(1500 * (attempt + 1));
        continue;
      }
      throw new Error(
        timeout
          ? "ESI didn't answer in time (tried 3 times). It may be busy — try again in a minute."
          : "Couldn't reach the ESI API. Check your connection, and open this page in a normal browser tab rather than a sandboxed preview."
      );
    }
    clearTimeout(to);
    readLimits(res.headers);
    if (res.status === 429) {
      NET.stats.r429++;
      setPause(+res.headers.get('retry-after') || 30, 'rate limit');
      if (attempt < 3) {
        NET.stats.retry++;
        continue;
      }
    } else if (res.status === 420) {
      NET.stats.r420++;
      setPause(+res.headers.get('x-esi-error-limit-reset') || 60, 'error limit');
      if (attempt < 2) {
        NET.stats.retry++;
        continue;
      }
    } else if (res.status >= 500 && res.status !== 501) {
      NET.stats.s5xx++;
      if (attempt < 2) {
        NET.stats.retry++;
        await sleep(2000 * (attempt + 1));
        continue;
      }
    }
    renderNetSoon();
    return res;
  }
}
let netT = 0;
function renderNetSoon() {
  if (netT) return;
  netT = setTimeout(() => {
    netT = 0;
    renderNet();
  }, 400);
}
function renderNet() {
  const el = document.getElementById('netNote'),
    toast = document.getElementById('netToast');
  if (!el) return;
  const left = Math.ceil((NET.pauseUntil - Date.now()) / 1000),
    st = NET.stats;
  const groups = Object.entries(NET.rl)
    .filter(([, g]) => g.limit && g.remaining != null)
    .map(
      ([n, g]) => `${n.replace(/-/g, ' ')}: ${int(g.remaining)} of ${int(g.limit)}${g.win ? ' per ' + g.win : ''} left`
    );
  el.innerHTML =
    `ESI this session: ${int(st.req)} requests${st.retry ? ` · ${int(st.retry)} retried` : ''}${st.r429 ? ` · ${st.r429} rate-limited` : ''}${st.r420 ? ` · ${st.r420} error-limited` : ''}${st.timeout ? ` · ${st.timeout} timed out` : ''}${st.s5xx ? ` · ${st.s5xx} server errors` : ''}.` +
    (groups.length ? `<br>Budget: ${esc(groups.join(' · '))}.` : '') +
    (NET.errRemain != null && Date.now() - (NET.errT || 0) < (NET.errReset || 60) * 1000
      ? `<br>Error allowance: ${NET.errRemain} left this minute.`
      : '');
  if (toast) {
    toast.hidden = left <= 0;
    if (left > 0) {
      toast.textContent = `ESI asked us to slow down (${NET.why}) — resuming in ${left}s…`;
      setTimeout(renderNet, 1000);
    }
  }
}
async function esi(path, { ttl = 300e3, method = 'GET', body, token } = {}) {
  const key = method + path + (body ? JSON.stringify(body) : '');
  const c = cache.get(key);
  // fresh until the later of ESI's Expires header and our own lifetime for this kind of data
  if (c && Date.now() < Math.max(c.exp || 0, c.t + ttl)) return c.p;
  const p = (async () => {
    let res;
    const hd = {};
    if (method === 'POST') hd['Content-Type'] = 'application/json';
    if (token) hd.Authorization = 'Bearer ' + token;
    const url = ESI + path + (path.includes('?') ? '&' : '?') + 'user_agent=' + encodeURIComponent(ESI_UA);
    const send = withCompat => {
      const h = Object.assign({}, hd);
      if (withCompat) h['X-Compatibility-Date'] = ESI_COMPAT;
      return esiFetch(url, method === 'POST' ? { method, body: JSON.stringify(body), headers: h } : { headers: h });
    };
    const pre = compatOn && (method === 'POST' || !!token);
    try {
      res = await send(pre);
    } catch (e) {
      if (!pre) throw e;
      res = await send(false);
      compatOn = false;
    }
    if (res.status === 404) return { notFound: true };
    if (res.status === 204) return { data: null, pages: 0 };
    if (res.status === 429 || res.status === 420) {
      const e = new Error(
        `ESI asked us to slow down (${res.status === 429 ? 'rate limit' : 'error limit'}). The page pauses automatically — try again in a minute.`
      );
      e.status = res.status;
      throw e;
    }
    if (!res.ok) {
      let m = '';
      try {
        m = (await res.json()).error || '';
      } catch (e) {}
      const e = new Error(`ESI returned ${res.status}${m ? ': ' + m : ''}`);
      e.status = res.status;
      throw e;
    }
    const ex = Date.parse(res.headers.get('expires') || '');
    const ent = cache.get(key);
    if (ent && ent.p === p && ex) ent.exp = Math.min(ex, Date.now() + 864e5);
    return { data: await res.json(), pages: +res.headers.get('x-pages') || 0 };
  })();
  cache.set(key, { t: Date.now(), p });
  p.catch(() => cache.delete(key));
  return p;
}
// drop cache entries older than a day so a tab left open for days doesn't keep growing
setInterval(() => {
  const old = Date.now() - 864e5;
  cache.forEach((v, k) => {
    if (v.t < old && !(v.exp > Date.now())) cache.delete(k);
  });
}, 10 * 60e3);
const SO = new Map();
const dropOrders = () => {
  [...cache.keys()]
    .filter(k => k.includes('/orders/') || k.includes('/markets/structures/'))
    .forEach(k => cache.delete(k));
  SO.clear();
};
async function structOrders(id, ch) {
  const c0 = SO.get(id);
  if (c0 && Date.now() - c0.t < 300e3) return c0.p;
  const c = ch || activeChar();
  const p = (async () => {
    if (!hasScope(c, STRUCT_SCOPE)) {
      const e = new Error(
        'Structure markets need the structure market permission — use "Allow structure markets" in the Pilot panel.'
      );
      e.status = 401;
      throw e;
    }
    try {
      return await authPages(c, `/markets/structures/${id}/`, 300e3, 200);
    } catch (e) {
      if (e.status === 403) {
        const x = new Error(`${c.name} doesn't have market access at that structure.`);
        x.status = 403;
        throw x;
      }
      throw e;
    }
  })();
  SO.set(id, { t: Date.now(), p });
  p.catch(() => SO.delete(id));
  return p;
}
// PLEX trades on CCP's single Global PLEX Market (region 19000001) since July 2025, not at hubs.
const GLOBAL_REGION = 19000001,
  GLOBAL_TYPES = new Set([44992]);
const isGlobal = t => GLOBAL_TYPES.has(+t);
async function getOrders(region, type) {
  if (isGlobal(type) && region !== GLOBAL_REGION)
    return (await getOrders(GLOBAL_REGION, type)).map(o => Object.assign({}, o, { _g: true }));
  if (typeof region === 'string' && region[0] === 'S')
    return (await structOrders(+region.slice(1))).filter(o => o.type_id === +type);
  const first = await esi(`/markets/${region}/orders/?order_type=all&type_id=${type}`);
  if (first.notFound) return [];
  let all = first.data;
  for (let pg = 2; pg <= (first.pages || 1); pg++) {
    const r = await esi(`/markets/${region}/orders/?order_type=all&type_id=${type}&page=${pg}`);
    if (r.notFound || !r.data.length) break;
    all = all.concat(r.data);
  }
  return all;
}
async function getHistory(region, type) {
  if (isGlobal(type) && region !== GLOBAL_REGION) region = GLOBAL_REGION;
  if (typeof region === 'string' && region[0] === 'S') {
    const h = HUBS.find(x => x.r === region);
    region = h ? h.hr : 10000002;
  }
  const r = await esi(`/markets/${region}/history/?type_id=${type}`, { ttl: 3600e3 });
  return r.notFound ? [] : r.data.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
}
async function typeInfo(id) {
  const r = await esi(`/universe/types/${id}/`, { ttl: 864e5 });
  if (r.notFound) throw new Error(`No item with type ID ${id}.`);
  return r.data;
}
async function groupName(id) {
  try {
    const r = await esi(`/universe/groups/${id}/`, { ttl: 864e5 });
    return r.data?.name || '';
  } catch (e) {
    return '';
  }
}
async function resolveNames(names) {
  // -> Map(lowercase name -> {id,name})
  const out = new Map();
  for (let i = 0; i < names.length; i += 500) {
    const r = await esi('/universe/ids/', { method: 'POST', body: names.slice(i, i + 500), ttl: 864e5 });
    (r.data?.inventory_types || []).forEach(t => out.set(t.name.toLowerCase(), t));
  }
  return out;
}
const volCache = new Map(Object.entries(store.get('vols', {})).map(([k, v]) => [+k, v]));
let volSaveT = 0;
const volSave = () => {
  clearTimeout(volSaveT);
  volSaveT = setTimeout(() => store.set('vols', Object.fromEntries(volCache)), 2000);
};
async function volOf(id) {
  if (volCache.has(id)) return volCache.get(id);
  const sdv = typeof SD !== 'undefined' && SD.t && SD.t[id] ? +SD.t[id][5] : null; // packaged volume from CCP's static data
  const v = sdv != null ? sdv : await typeInfo(id).then(t => +(t.packaged_volume || t.volume || 0));
  volCache.set(id, v);
  volSave();
  return v;
}
const locNames = new Map();
async function resolveLocs(ids) {
  const need = [...new Set(ids)].filter(i => i < 1e9 && !locNames.get(i));
  if (need.length) {
    const out = [];
    for (let i = 0; i < need.length; i += 1000) await namesFor(need.slice(i, i + 1000), out);
    out.forEach(x => locNames.set(x.id, x.name));
  }
  const st = [...new Set(ids)].filter(i => i >= 1e9 && !locNames.get(i));
  if (st.length && typeof structName === 'function')
    await pool(st, 4, async i => {
      try {
        const n = await structName(i);
        if (n) locNames.set(i, n);
      } catch (e) {}
    });
  document.querySelectorAll('[data-loc]:not(.hloc)').forEach(el => {
    const id = +el.dataset.loc;
    el.textContent = id >= 1e9 ? locNames.get(id) || 'Player structure' : locNames.get(id) || 'Station ' + id;
    el.title = el.textContent;
  });
}

// ---------- static data (built weekly from CCP's SDE by .github/workflows/sde.yml) ----------
const SDE = { p: {} };
function sde(name) {
  if (!SDE.p[name])
    SDE.p[name] = fetch(`data/${name}.json`, { cache: 'no-cache' })
      .then(r => {
        if (!r.ok) throw new Error(`Static data "${name}" isn't available yet (${r.status}).`);
        return r.json();
      })
      .catch(e => {
        delete SDE.p[name];
        throw location.protocol === 'file:'
          ? new Error('Industry, PI and reprocessing data load from the hosted site only — open ' + SITE)
          : e;
      });
  return SDE.p[name];
}
