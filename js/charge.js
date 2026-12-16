'use strict';
// ---------- Electric car mode ----------
// Turned on with "I drive an electric car" on You (state.profile.electric). Long drives then show charging stations
// where gas.js would show the last gas station, and trip costs use charging instead of fuel. gas.js hands over to the
// functions here, so the plan, the briefing and Home all follow the setting. Results live in adv.research.charge,
// next to adv.research.gas, so switching the setting looks up whatever a plan is missing and loses nothing.
// The map can't say if a charger works, is free or fits the car, and nothing here guesses the car's range.

const CHARGE_OFF_KM = 5;      // A charger counts as along the route within this distance of it (about 3 mi).
const CHARGE_HOME_KM = 15;    // Chargers this close to the start are skipped: you leave home charged.
const CHARGE_STRETCHES = 6;   // At most this many stretches of road are searched, one or two lookups each.
const EV_COST = 10;           // Default charging cost in dollars per 100 miles, between home and fast-charging prices.
const chargeBusy = {}, chargeFailed = {};

// ---------- cost ----------
const evCostPer100mi = () => num(state.profile.evCost, EV_COST);
const chargeCost = km => km * 0.621 / 100 * evCostPer100mi();
// The same cost in the units on screen, like "$10 per 100 mi".
const evCostShown = () => Math.round(evCostPer100mi() * (imperial() ? 1 : 0.621) * 100) / 100;
const evCostText = () => `${moneyExact(evCostShown())} per 100 ${imperial() ? 'mi' : 'km'}`;

// Saved trip ideas keep their drive cost, so work it out again when the setting or the charging cost changes.
function recostIdeas() {
  const seen = new Set();
  [...(ui.ideas?.plans || []), ...(state.lastIdeas?.plans || [])].forEach(p => {
    if (seen.has(p) || p.fuel == null) return;
    seen.add(p);
    const p2 = p.weekend?.day2, was = p.fuel + (p2?.fuel || 0);
    p.fuel = fuelCost(p.km + p.backKm);
    if (p2) { const old = p2.fuel; p2.fuel = fuelCost(p2.km + p2.backKm); p2.cost += p2.fuel - old; }
    p.cost += p.fuel + (p2?.fuel || 0) - was;
    const bud = p.tripBudget ?? p.adv.budget;
    p.overBudget = !!bud && p.cost > bud;
  });
}

// ---------- reading the map's tags ----------
const PLUGS = { nacs: 'Tesla/NACS', tesla_supercharger: 'Tesla/NACS', tesla_destination: 'Tesla/NACS', type1_combo: 'CCS', type2_combo: 'CCS',
  chademo: 'CHAdeMO', type1: 'J1772', type2: 'Type 2', type2_cable: 'Type 2' };

// Plug types, top power and whether it's a fast (DC) charger, only from what's tagged. `fast` stays false when the map doesn't say.
function plugInfo(t, name) {
  const plugs = new Set();
  let kw = 0, dc = /supercharger/i.test(`${name} ${t.network || ''}`);
  for (const [k, v] of Object.entries(t)) {
    const m = k.match(/^socket:([a-z0-9_]+)(:output)?$/);
    if (!m || /^(no|0)$/.test(v)) continue;
    if (!m[2]) { if (PLUGS[m[1]]) plugs.add(PLUGS[m[1]]); if (/combo|chademo|supercharger/.test(m[1])) dc = true; }
    else (String(v).match(/\d+(\.\d+)?/g) || []).forEach(n => { kw = Math.max(kw, n > 1000 ? n / 1000 : +n); });  // some are in watts
  }
  return { plugs: [...plugs], kw: Math.round(kw), fast: kw ? kw >= 40 : dc };
}

// Chargers a car can't use: private ones, and ones mapped only for bikes or scooters.
const carCharger = t => !/^(private|no)$/.test(t.access || '') && t.motorcar !== 'no'
  && !(/^(yes|designated)$/.test(t.bicycle || '') && !t.motorcar && !plugInfo(t, '').plugs.length);

// ---------- looking them up ----------
// The route as a point every 5 km: { km (along the line), lat, lon }.
function routeSamples(line, cum) {
  const out = [];
  for (let km = 0, i = 0; km <= cum.at(-1); km += 5) {
    while (i < cum.length - 2 && cum[i + 1] < km) i++;
    const f = Math.min(1, (km - cum[i]) / (cum[i + 1] - cum[i] || 1)), a = line[i], b = line[i + 1];
    out.push({ km, lon: a[0] + f * (b[0] - a[0]), lat: a[1] + f * (b[1] - a[1]) });
  }
  return out;
}

// Stretches of road to search: the route minus the area around the start and any road it has already driven once.
function chargeStretches(adv, line, cum) {
  const all = routeSamples(line, cum);
  const fresh = all.filter((s, i) => haversine(s, adv.origin) >= CHARGE_HOME_KM && !all.slice(0, i).some(e => s.km - e.km > 20 && haversine(s, e) < 6));
  const use = fresh.length ? fresh : all, size = Math.max(10, Math.ceil(use.length / CHARGE_STRETCHES)), out = [];
  for (let i = 0; i < use.length; i += size) out.push(use.slice(i, i + size));
  return out;
}

// A search box around a run of points, with room on every side, in Nominatim's viewbox order.
function boxOver(pts, padKm) {
  const lats = pts.map(p => p.lat), lons = pts.map(p => p.lon), dLat = padKm / 111, dLon = dLat / Math.cos(lats[0] * Math.PI / 180);
  return [Math.min(...lons) - dLon, Math.max(...lats) + dLat, Math.max(...lons) + dLon, Math.min(...lats) - dLat].map(n => n.toFixed(5)).join(',');
}
const chargeSearch = viewbox => nominatim({ q: 'charging station', viewbox, bounded: 1, limit: 40, extratags: 1, addressdetails: 1 });

async function findCharge(adv) {
  const R = adv.research, key = routeKey(adv), route = R.route, line = route.line, cum = lineCum(line);
  const scale = route.legs.reduce((t, l) => t + l.km, 0) / cum.at(-1); // road km per line km
  const far = farthestStop(adv);
  const outTo = Math.min(line.length - 1, cum.findIndex(c => c >= (far.roadKm / scale) * 1.1) + 1 || line.length - 1);
  const farAt = onLine(line, cum, far.stop.place, 0, Math.max(1, outTo)).at;
  const stretches = chargeStretches(adv, line, cum), picks = [];
  let missed = 0, nearest = null;
  for (const pts of stretches) {
    // Only this stretch of the line, so a charger isn't matched to the drive back on the same road.
    const from = Math.max(0, cum.findIndex(c => c > pts[0].km) - 1), end = cum.findIndex(c => c >= pts.at(-1).km), to = Math.max(from + 1, end < 0 ? line.length - 1 : end);
    const read = rows => rows.filter(r => r.type === 'charging_station' && carCharger(r.extratags || {})).map(r => {
      const t = r.extratags || {}, p = { lat: +r.lat, lon: +r.lon }, o = onLine(line, cum, p, from, to);
      const net = t.network || t.brand || t.operator || '', name = r.name || net;
      return { id: `${r.osm_type}${r.osm_id}`, name, net: net && !name.toLowerCase().includes(net.toLowerCase()) ? net : '', sub: placeSub(r.address), ...p, off: o.off,
        in: o.at * scale, gap: Math.abs(farAt - o.at) * scale, after: o.at > farAt, ...plugInfo(t, name), spots: parseInt(t.capacity, 10) || 0, customers: t.access === 'customers', hours: t.opening_hours || null };
    }).filter(c => c.off <= CHARGE_OFF_KM && (!c.hours || hoursOn(c.hours, adv.date).status !== 'closed'));
    let list = [];
    try {
      const rows = await chargeSearch(boxOver(pts, CHARGE_OFF_KM));
      list = read(rows);
      // Cities have more chargers than one answer holds, in no useful order. Look again close to the
      // farthest stop if it's on this stretch, otherwise close to the middle.
      const here = farAt >= pts[0].km - 5 && farAt <= pts.at(-1).km + 5 ? far.stop.place : pts[pts.length >> 1];
      if (rows.length >= 40) list.push(...read(await chargeSearch(boxOver([here], 6))));
    } catch (e) { if (!list.length) missed++; }
    if (!list.length) continue;
    // One per stretch: fast charging first, then open to anyone, then one with a name, then the closest to the road.
    list.sort((a, b) => b.fast - a.fast || a.customers - b.customers || !!b.name - !!a.name || a.off - b.off);
    // Cars and networks differ, so keep the names of up to two others close by that aren't the same brand.
    const top = list[0], also = [];
    list.slice(1).forEach(c => { if (c.name && haversine(c, top) < 8 && also.length < 2 && ![top, ...also].some(x => x.name === c.name)) also.push({ name: c.name, plugs: c.plugs }); });
    picks.push({ ...top, also });
    const close = [...list].sort((a, b) => a.gap - b.gap || a.off - b.off)[0];
    if (!nearest || close.gap < nearest.gap) nearest = close;
  }
  if (missed === stretches.length) throw new Error('no answer');
  // The one nearest the farthest stop is always listed, unless a pick is about as close.
  const best = [...picks].sort((a, b) => a.gap - b.gap)[0];
  if (nearest && best.gap - nearest.gap > 3) picks.push(nearest);
  picks.sort((a, b) => a.in - b.in);
  const list = picks.filter((c, i) => picks.findIndex(x => x.id === c.id) === i);
  let restMissed = false;
  const rest = await findRest(adv, line, cum, scale, () => { restMissed = true; });
  R.charge = { key, at: Date.now(), far: far.stop.name, list, near: list.length ? Math.min(...list.map(c => c.gap)) : null, missed, restMissed, rest };
}

async function loadCharge(adv) {
  const id = adv.id;
  chargeBusy[id] = true; delete chargeFailed[id];
  try { await findCharge(adv); save(); } catch (e) { chargeFailed[id] = true; }
  chargeBusy[id] = false;
  redrawGas(id);
}
// Due when the route is new, or when the last try missed part of it and the plan has been researched again since.
function chargeDue(adv) {
  if (!needsGas(adv) || chargeBusy[adv.id] || chargeFailed[adv.id]) return false;
  const g = adv.research.charge;
  return g?.key !== routeKey(adv) || ((g.missed || g.restMissed) && adv.research.at > g.at);
}

// ---------- showing them ----------
const chargeName = c => c.name || 'Charging station';
const chargeWhere = c => c.sub ? (c.sub.startsWith('on ') ? c.sub : `in ${c.sub}`) : '';
const chargeNear = g => g.list.find(c => c.gap === g.near);

// Up to date, and the nearest charger is a long way from the farthest stop. Stays quiet when part of the route
// couldn't be checked, since there may be a closer one.
const chargeWarn = g => !g.missed && (!g.list.length || g.near >= GAS_FAR_KM);
const chargeWarning = adv => { const g = adv.research?.charge; return needsGas(adv) && g?.key === routeKey(adv) && chargeWarn(g) ? g : null; };

function chargeAlerts(adv) {
  const g = chargeWarning(adv);
  if (!g) return [];
  const link = '<a href="#charge" data-act="jump" data-to="charge">Charging and restrooms</a>';
  // Marked `gas` like gas.js's alert, so the briefing swaps in the nudge below.
  return [{ lv: 'warn', ic: '⚡', gas: true, t: g.list.length
    ? `The nearest charger on the map is about ${dist(g.near)} from <b>${esc(g.far)}</b>. Plan where you’ll charge. See ${link}.`
    : `No chargers are mapped along this drive to <b>${esc(g.far)}</b>. Charge before you leave. See ${link}.` }];
}

function chargeNudge(adv) {
  const g = chargeWarning(adv);
  if (!g) return null;
  const c = chargeNear(g);
  if (!c) return { ic: '⚡', t: `No chargers mapped on the way to <b>${esc(g.far)}</b>, so charge before you go.` };
  return { ic: '⚡', t: `Charge before you leave: the nearest charger to ${esc(g.far)} on the map is <b>${esc(chargeName(c))}</b>${chargeWhere(c) ? ' ' + esc(chargeWhere(c)) : ''}, about ${dist(c.gap)} away. Check its network’s app first.`, p: c };
}

function chargeCard(adv) {
  if (!needsGas(adv)) return '';
  const g = adv.research.charge, head = '<h2>⚡ Charging and restrooms</h2>';
  if (!g || g.key !== routeKey(adv)) return `<section class="card" id="charge">${head}<p class="muted">${chargeFailed[adv.id] ? 'Couldn’t look up charging stations right now. Try Refresh research below.' : 'Finding charging stations and restroom stops…'}</p></section>`;
  const near = chargeNear(g);
  const row = c => {
    const where = c.gap < 3 && c.sub === g.far ? '' : chargeWhere(c), h = c.hours ? hoursOn(c.hours, adv.date) : null;
    const pos = c === near ? (c.gap < 3 ? `Close to ${esc(g.far)}.` : `The nearest to ${esc(g.far)}, about ${dist(c.gap)} from it.`) : `About ${dist(c.in)} into the trip${c.after ? ', after ' + esc(g.far) : ''}.`;
    const off = c === near && c.gap < 3 && c.off < 1 ? '' : c.off < 1 ? 'Close to your route.' : `About ${dist(c.off)} off your route.`;
    const tags = [c.fast && `<span class="pill good">Fast${c.kw ? `, up to ${c.kw} kW` : ' charging'}</span>`, !c.fast && c.kw && `<span class="pill line">Up to ${c.kw} kW</span>`,
      ...c.plugs.map(p => `<span class="pill line">${p}</span>`)].filter(Boolean).join('');
    const extra = [c.net && esc(c.net), c.spots > 1 && `${c.spots} charging spots`, c.customers && 'the map says customers only', h?.status === 'open' && esc(/^open/i.test(h.text) ? h.text.toLowerCase() : 'open ' + h.text)].filter(Boolean).join(', ');
    return `<div class="li" style="grid-template-columns:44px 1fr"><div class="ic" aria-hidden="true">⚡</div>
    <div class="main"><b>${esc(chargeName(c))}</b><span class="small muted">${where ? esc(where[0].toUpperCase() + where.slice(1)) + '. ' : ''}${pos} ${off}</span>
      ${extra ? `<span class="small muted">${extra[0].toUpperCase() + extra.slice(1)}.</span>` : ''}
      ${tags ? `<span class="row wrap" style="gap:4px">${tags}</span>` : '<span class="small muted">Plug types and speed aren’t on the map.</span>'}
      ${c.also?.length ? `<span class="small muted">Also mapped nearby: ${c.also.map(x => esc(x.name) + (x.plugs.length ? ` (${x.plugs.join(', ')})` : '')).join('; ')}.</span>` : ''}
      <span class="row wrap" style="gap:4px"><a class="pill line" href="${mapsDir(c)}" target="_blank" rel="noopener">Directions ↗</a></span></div></div>`;
  };
  const none = `<div class="li" style="grid-template-columns:44px 1fr"><div class="ic" aria-hidden="true">⚡</div>
    <div class="main"><b>${g.missed ? 'None found so far' : 'Charge before you leave'}</b><span class="small muted">No charging stations are mapped along this drive${g.missed ? ' on the parts Planerr could check' : `, once you’re more than about ${imperial() ? '10 mi' : '15 km'} from your start`}.</span></div></div>`;
  return `<section class="card" id="charge">
    <div class="card-head">${head}${chargeWarn(g) ? '<span class="pill warn">Plan your charging</span>' : ''}</div>
    <div class="list">${g.list.map(row).join('') || none}${g.rest.map(r => restRow(r)).join('')}</div>
    ${g.missed ? '<p class="small muted">Part of the route couldn’t be checked, so there may be more. Try Refresh research below.</p>' : ''}
    ${g.restMissed && !g.rest.length ? '<p class="small muted">Couldn’t look up restroom stops this time. Try Refresh research below.</p>' : g.rest.length || !adv.research.route.legs.some(l => l.min >= LONG_LEG_MIN) ? '' : '<p class="small muted">No rest areas mapped near the middle of your long drives. Cafés and shops along the way are your best bet for restrooms.</p>'}
    <p class="note">From OpenStreetMap, which misses some chargers. Planerr can’t tell if one is working, free or fits your car, so check the network’s app before you count on it. It doesn’t know your range either: compare these distances with what your car shows.</p>
  </section>`;
}

// ---------- the setting on You ----------
function carCard() {
  return `<section class="card" id="car">
      <h2>Your car</h2>
      <label class="check" style="border:0"><input type="checkbox" id="ev-on" data-ev="on" ${electric() ? 'checked' : ''}><span>I drive an electric car<small>Long drives show charging stations instead of gas, and trip costs use charging.</small></span></label>
      ${electric() ? `<label class="field"><span>Charging cost per 100 ${imperial() ? 'miles' : 'km'} ($)</span><input type="number" inputmode="decimal" min="0" step="0.5" id="ev-cost" data-ev="cost" value="${evCostShown()}"></label>
      <p class="small muted">Used for trip estimates. Charging at home usually costs less, and fast chargers on the road cost more. Set it to what you pay.</p>` : ''}
    </section>`;
}

document.addEventListener('change', e => {
  const k = e.target.dataset?.ev;
  if (!k) return;
  if (k === 'on') state.profile.electric = e.target.checked;
  // Blank goes back to the default. It's saved per 100 miles whichever units are on screen.
  else state.profile.evCost = e.target.value.trim() === '' ? EV_COST : num(e.target.value, EV_COST) / (imperial() ? 1 : 0.621);
  recostIdeas(); save(); rerenderKeep();
});
