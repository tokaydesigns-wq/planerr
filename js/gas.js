'use strict';
// ---------- Last gas and restrooms on long drives ----------
// For a longer trip: the last gas station before the farthest stop, so you can fill up before an empty stretch,
// and a rest area or public restroom near the middle of each long drive. Both come from OpenStreetMap through
// Nominatim. They're looked up once per route the first time the plan is opened, and kept in adv.research.gas.
// In electric car mode the functions the screens call hand over to charge.js, which shows chargers instead.

const GAS_MIN_KM = 80;     // Trips with less driving than this (about 50 mi) skip the check.
const GAS_FAR_KM = 40;     // Last gas this far before the farthest stop (about 25 mi each way) gets a warning.
const GAS_OFF_KM = 2;      // A station or restroom counts as on the way within this distance of the route.
const LONG_LEG_MIN = 75;   // Drives this long get a restroom stop.
const gasBusy = {}, gasFailed = {};

// Distance in km from p to the segment a-b, measured on a flat local map (fine at these scales).
// `t` is how far along the segment the closest point is, 0 to 1.
function segDist(p, a, b) {
  const k = Math.cos(p.lat * Math.PI / 180) * 111, x = (q => (q[0] - p.lon) * k), y = (q => (q[1] - p.lat) * 111);
  const ax = x(a), ay = y(a), dx = x(b) - ax, dy = y(b) - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return { km: Math.hypot(ax + t * dx, ay + t * dy), t };
}

// Km along the route line at each of its points.
function lineCum(line) {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + haversine({ lon: line[i - 1][0], lat: line[i - 1][1] }, { lon: line[i][0], lat: line[i][1] }));
  return cum;
}

// The closest spot on the route to p, looking only between line points `from` and `to`: how far off the route p is,
// and how many km along the line that spot is.
function onLine(line, cum, p, from = 0, to = line.length - 1) {
  let best = { off: Infinity, at: 0, i: from };
  for (let i = from; i < to; i++) {
    const s = segDist(p, line[i], line[i + 1]);
    if (s.km < best.off) best = { off: s.km, at: cum[i] + s.t * (cum[i + 1] - cum[i]), i };
  }
  return best;
}

// The line point closest to `km` along the route.
const pointAt = (line, cum, km) => { const i = cum.findIndex(c => c >= km); const [lon, lat] = line[i < 0 ? line.length - 1 : i]; return { lat, lon }; };

// A square search box about `km` from p in each direction, in Nominatim's viewbox order.
const boxAround = (p, km) => { const dLat = km / 111, dLon = dLat / Math.cos(p.lat * Math.PI / 180); return [p.lon - dLon, p.lat + dLat, p.lon + dLon, p.lat - dLat].map(n => n.toFixed(5)).join(','); };

// A short "where" for a map result: its town, or the road it's on.
const placeSub = a => a ? (a.town || a.city || a.village || a.hamlet || (a.road ? `on ${a.road}` : '')) : '';

// Worth checking: a planned trip with enough driving, a start point and a routed line.
function needsGas(adv) {
  const r = adv.research?.route;
  return adv.status === 'planned' && adv.origin && r?.line?.length > 4 && r.key === routeKey(adv) && r.legs.reduce((t, l) => t + l.km, 0) >= GAS_MIN_KM;
}

// The stop farthest from the start, and how many km of road it takes to get there.
function farthestStop(adv) {
  const stops = located(adv);
  if (!stops.length) return null;
  const i = stops.reduce((b, s, j) => haversine(adv.origin, s.place) > haversine(adv.origin, stops[b].place) ? j : b, 0);
  return { stop: stops[i], roadKm: adv.research.route.legs.slice(0, i + 1).reduce((t, l) => t + l.km, 0) };
}

async function findGas(adv) {
  const R = adv.research, route = R.route, line = route.line, cum = lineCum(line);
  const roadKm = route.legs.reduce((t, l) => t + l.km, 0), scale = roadKm / cum.at(-1); // road km per line km
  const far = farthestStop(adv);
  // Where the farthest stop sits on the drive out (the line also comes back the same way, so search the outbound part only).
  const outTo = Math.min(line.length - 1, cum.findIndex(c => c >= (far.roadKm / scale) * 1.1) + 1 || line.length - 1);
  const farPos = onLine(line, cum, far.stop.place, 0, Math.max(1, outTo));
  // Work back from the farthest stop toward the start, stopping at the first stretch with a station.
  let last = null, searched = 0;
  for (const back of [0, 18, 36, 54, 72, 90]) {
    const at = farPos.at - back / scale;
    if (at < -10 / scale) break;
    searched = back;
    // No answer isn't the same as no station, so one failed search leaves the whole check for later.
    const rows = await nominatim({ q: 'fuel', viewbox: boxAround(pointAt(line, cum, Math.max(0, at)), 10), bounded: 1, limit: 20, extratags: 1, addressdetails: 1 });
    const found = rows.filter(r => r.type === 'fuel').map(r => {
      const p = { lat: +r.lat, lon: +r.lon }, o = onLine(line, cum, p, 0, Math.max(1, farPos.i + 1)), t = r.extratags || {};
      return { name: r.name || t.brand || '', sub: placeSub(r.address), ...p, off: o.off, before: Math.max(0, (farPos.at - o.at) * scale), hours: t.opening_hours || null };
    }).filter(s => s.off <= GAS_OFF_KM && (!s.hours || hoursOn(s.hours, adv.date).status !== 'closed'))
      .sort((a, b) => a.before - b.before);
    if (found.length) { last = found[0]; break; }
  }
  let restMissed = false;
  const rest = await findRest(adv, line, cum, scale, () => { restMissed = true; });
  R.gas = { key: routeKey(adv), at: Date.now(), far: far.stop.name, last, searched, restMissed, rest };
}

// Restrooms: a rest area (or failing that a public toilet) near the middle of each long drive, at most two drives.
// `onFail` is called for each lookup that got no answer, so a caller can tell "none mapped" from "couldn't check".
async function findRest(adv, line, cum, scale, onFail = () => {}) {
  const route = adv.research.route, rest = [];
  let legStart = 0;
  for (const [i, leg] of route.legs.entries()) {
    const start = legStart; legStart += leg.km;
    if (leg.min < LONG_LEG_MIN || rest.length >= 2) continue;
    const midKm = (start + leg.km / 2) / scale, mid = pointAt(line, cum, midKm);
    const to = i === route.legs.length - 1 ? (adv.finish ? `to ${adv.finish.label}` : 'home') : `to ${located(adv)[i]?.name || 'your stop'}`;
    for (const q of ['rest area', 'toilets']) {
      let rows = [];
      try { rows = await nominatim({ q, viewbox: boxAround(mid, 12), bounded: 1, limit: 20, extratags: 1, addressdetails: 1 }); } catch (e) { onFail(); continue; }
      const pick = rows.filter(r => /^(rest_area|toilets|services)$/.test(r.type) && !/private|customers|no/.test(r.extratags?.access || ''))
        .map(r => { const p = { lat: +r.lat, lon: +r.lon }; return { name: r.name, kind: r.type === 'toilets' ? 'toilets' : 'rest', sub: placeSub(r.address), ...p, off: onLine(line, cum, p).off, fromMid: haversine(p, mid) }; })
        .filter(r => r.off <= GAS_OFF_KM).sort((a, b) => a.fromMid - b.fromMid)[0];
      // Out and back on the same road finds the same stop twice; list it once, for both ways.
      const same = pick && rest.find(r => haversine(r, pick) < 0.5);
      if (same) { same.both = true; break; }
      if (pick) { rest.push({ ...pick, to, leg: i }); break; }
    }
  }
  return rest;
}

// Look it up the first time a long plan is opened (and again if its stops change).
async function loadGas(adv) {
  if (electric()) return loadCharge(adv);
  const id = adv.id;
  gasBusy[id] = true; delete gasFailed[id];
  try { await findGas(adv); save(); } catch (e) { gasFailed[id] = true; }
  gasBusy[id] = false;
  redrawGas(id);
}
// Redraw whichever screen shows it: the plan, the briefing, or Home's Trip day card.
function redrawGas(id) {
  const r = parseRoute();
  if (((r.view === 'a' || r.view === 'brief') && r.id === id) || (r.view === 'home' && todayTrip()?.id === id)) render();
}
// The saved check, when it's for this route. Checks from before v63 (no restMissed) may have counted a failed search
// as "no gas", so those that found none don't count and get looked up again.
const gasSaved = adv => { const g = adv.research?.gas; return g?.key === routeKey(adv) && (g.last || g.restMissed !== undefined) ? g : null; };
// Due when there's no saved check, or when its restroom search got no answer and the plan has been researched again since.
function gasDue(adv) {
  if (electric()) return chargeDue(adv);
  if (!needsGas(adv) || gasBusy[adv.id] || gasFailed[adv.id]) return false;
  const g = gasSaved(adv);
  return !g || (!!g.restMissed && adv.research.at > g.at);
}

// How far you'd drive with no gas: to the farthest stop and back from the last station.
const gasWarn = g => !g.last || g.last.before >= GAS_FAR_KM;

// The plan's gas check, when it's up to date and says to fill up first. Otherwise null.
const gasWarning = adv => { const g = gasSaved(adv); return needsGas(adv) && g && gasWarn(g) ? g : null; };

// A heads-up for the plan's alert list when the last gas is a long way before the farthest stop.
// Marked `gas` so the briefing can swap in gasNudge, which has a Directions link instead of a jump to the card.
function gasAlerts(adv) {
  if (electric()) return chargeAlerts(adv);
  const g = gasWarning(adv);
  if (!g) return [];
  const link = '<a href="#gas" data-act="jump" data-to="gas">Gas and restrooms</a>';
  return [{ lv: 'warn', ic: '⛽', gas: true, t: g.last
    ? `Last gas is about ${dist(g.last.before)} before <b>${esc(g.far)}</b>. Fill up on the way in. See ${link}.`
    : `No gas stations mapped for ${dist(g.searched)}+ before <b>${esc(g.far)}</b>. Fill up before you leave. See ${link}.` }];
}

// The fill-up reminder for the day itself, on Home's Trip day card and in the briefing: text, and the station if
// there is one (for a Directions link). `ic` is its icon when it isn't the gas pump. Null when there's nothing to warn about.
function gasNudge(adv) {
  if (electric()) return chargeNudge(adv);
  const g = gasWarning(adv), L = g?.last;
  if (!g) return null;
  if (!L) return { t: `No gas mapped near <b>${esc(g.far)}</b>, so fill up before you go.` };
  const where = L.sub ? (L.sub.startsWith('on ') ? ` on ${esc(L.sub.slice(3))}` : ` in ${esc(L.sub)}`) : '';
  return { t: `Fill up before you leave: the last gas is ${L.name ? `<b>${esc(L.name)}</b>` : 'a station'}${where}, about ${dist(L.before)} before ${esc(g.far)}.`, p: L };
}

// One list row with an icon, and a Directions link when there's a place to go to.
function stopRow(ic, title, text, p) {
  const dirs = p ? `<span class="row wrap" style="gap:4px"><a class="pill line" href="${mapsDir(p)}" target="_blank" rel="noopener">Directions ↗</a></span>` : '';
  return `<div class="li" style="grid-template-columns:44px 1fr"><div class="ic" aria-hidden="true">${ic}</div>
    <div class="main"><b>${title}</b><span class="small muted">${text}</span>${dirs}</div></div>`;
}
const restRow = r => stopRow('🚻', esc(r.name || (r.kind === 'toilets' ? 'Public restroom' : 'Rest area')),
  `${r.sub ? `${r.sub.startsWith('on ') ? 'On ' + esc(r.sub.slice(3)) : 'In ' + esc(r.sub)}. ` : ''}${r.both ? 'About halfway, on the way there and back.' : `About halfway on the drive ${esc(r.to)}.`}`, r);

function gasCard(adv) {
  if (electric()) return chargeCard(adv);
  if (!needsGas(adv)) return '';
  const g = gasSaved(adv), head = '<h2>⛽ Gas and restrooms</h2>';
  if (!g) return `<section class="card" id="gas">${head}<p class="muted">${gasFailed[adv.id] ? 'Couldn’t look up gas stations right now. Try Refresh research below.' : 'Finding the last gas and restroom stops…'}</p></section>`;
  const L = g.last, rows = [];
  if (L) {
    const name = L.name ? esc(L.name) : 'Gas station', h = L.hours ? hoursOn(L.hours, adv.date) : null;
    const where = L.sub ? `${L.sub.startsWith('on ') ? 'On ' + esc(L.sub.slice(3)) : 'In ' + esc(L.sub)}. ` : '';
    const how = L.before < 3 ? `Right by ${esc(g.far)}.` : `About ${dist(L.before)} before ${esc(g.far)}, so roughly ${dist(L.before * 2)} there and back with no gas.`;
    rows.push(stopRow('⛽', `Last gas: ${name}`, `${where}${how}${h?.status === 'open' ? ` ${/^open/i.test(h.text) ? '' : 'Open '}${esc(h.text)}.` : ''}`, L));
  } else {
    rows.push(stopRow('⛽', 'Fill up before you leave', `No gas stations are mapped on the last ${dist(g.searched)}+ of road before ${esc(g.far)}.`));
  }
  g.rest.forEach(r => rows.push(restRow(r)));
  return `<section class="card" id="gas">
    <div class="card-head">${head}${gasWarn(g) ? '<span class="pill warn">Fill up first</span>' : ''}</div>
    <div class="list">${rows.join('')}</div>
    ${g.restMissed && !g.rest.length ? '<p class="small muted">Couldn’t look up restroom stops this time. Try Refresh research below.</p>' : g.rest.length || !adv.research.route.legs.some(l => l.min >= LONG_LEG_MIN) ? '' : '<p class="small muted">No rest areas mapped near the middle of your long drives. Gas stations and cafés along the way are your best bet for restrooms.</p>'}
    <p class="note">From OpenStreetMap, which misses some stations and rarely lists hours. Out in the mountains or desert, fill up when you can.</p>
  </section>`;
}
