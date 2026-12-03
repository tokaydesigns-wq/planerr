'use strict';
// ---------- Weekend trips: two days with a night away ----------
// Trip ideas can plan a weekend: day 1 drives out and ends at a place to stay, day 2 starts there,
// visits a second place nearby and drives home. Each day is saved as its own plan, linked by adv.trip.
// Places to stay come from OpenStreetMap (campgrounds, motels, hotels). Planerr can't check if they have room.

const STAY_KINDS = { camp_site: 'camp', caravan_site: 'camp', hotel: 'hotel', motel: 'hotel', guest_house: 'hotel', hostel: 'hotel', chalet: 'hotel' };
const STAY_LABEL = { camp: 'Campground', hotel: 'Hotel or motel' };
const STAY_COST = { camp: 35, hotel: 140 };
// Single tent spots you hike or ride to, not campgrounds you can drive into.
const BACKCOUNTRY = /campsite\s*#|\bsite\s*\d|individual site|group\/stock|stock (camp|site)|designated|desigated|backcountry|dispersed|hike-in|walk-in/i;
const STAY_PREFS = { any: 'Either', camp: '⛺ Camping', hotel: '🏨 Hotel' };

const nextDayStr = date => { const d = new Date(date + 'T12:00'); d.setDate(d.getDate() + 1); return localISO(d); };
const midpoint = (a, b) => ({ lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 });

// Places to stay within about `km` of a point, nearest first. `pref` is 'camp', 'hotel' or 'any'.
async function findStays(p, pref = 'any', km = 20) {
  const dLat = km / 111, dLon = dLat / Math.cos(p.lat * Math.PI / 180);
  const box = [p.lon - dLon, p.lat + dLat, p.lon + dLon, p.lat - dLat].map(n => n.toFixed(5)).join(',');
  const camp = ['campground', 'camp site'], hotel = ['motel', 'hotel'];
  const queries = pref === 'camp' ? camp : pref === 'hotel' ? hotel : [...camp, ...hotel];
  const seen = new Set(), out = [];
  for (const q of queries) {
    let rows = [];
    try { rows = await nominatim({ q, viewbox: box, bounded: 1, limit: 20, extratags: 1 }); } catch (e) { continue; }
    for (const r of rows) {
      const kind = STAY_KINDS[r.type], id = (r.osm_type || 'n')[0].toUpperCase() + r.osm_id;
      const t = r.extratags || {};
      // Campgrounds need a website or a name that says so; unnamed spots are usually backcountry tent sites.
      const realCamp = kind !== 'camp' || ((t.website || t['contact:website'] || /camp|\brv\b|resort|park|ranch|koa/i.test(r.name)) && !BACKCOUNTRY.test(r.name));
      if (!kind || !r.name || seen.has(id) || !realCamp || t.backcountry === 'yes' || t.access === 'permit' || t.access === 'private') continue;
      seen.add(id);
      out.push({ id, name: r.name, kind, lat: +r.lat, lon: +r.lon, website: t.website || t['contact:website'] || null, phone: t.phone || t['contact:phone'] || null });
    }
  }
  // Nearest first, but a place with a website or a proper campground/lodging name counts as several km closer.
  const rank = s => s.d - (s.website ? 4 : 0) - (/campground|\brv\b|resort|lodge|inn\b|motel|hotel|cabins/i.test(s.name) ? 5 : 0);
  return out.map(s => ({ ...s, d: haversine(s, p) })).sort((a, b) => rank(a) - rank(b));
}

// A second place for day 2: well known, 3 to 50 km from day 1's, a different kind of day if possible,
// and not already used by another plan. Falls back to more time at the day 1 place.
function dayTwoPlace(c, inp, cands, taken) {
  const seen = inp.fresh ? visitedPlaces() : [], date2 = nextDayStr(inp.date);
  const ok = cands.filter(x => x.id !== c.id && !taken.has(x.id) && haversine(x, c) >= 3 && haversine(x, c) <= 50
    && !(seen.length && beenThere(x, seen)) && !(inp.dog && NO_DOG_PLACE.test(x.name)) && !reportedClosed({ name: x.name, lat: x.lat, lon: x.lon })
    && (x.type === 'snow' || seasonRisk(x.elev, date2)?.lv !== 'high'));
  const best = ok.map(x => ({ x, s: fame(x) + (x.type !== c.type ? 0.5 : 0) - haversine(x, c) / 60 })).sort((a, b) => b.s - a.s)[0]?.x;
  return best ? { ...best } : { ...c, again: true };
}

// Day 2 place, the night's stay, and the three drives that change (to the stay, from it, and home).
async function planWeekend(c, inp, cands, taken) {
  const c2 = dayTwoPlace(c, inp, cands, taken);
  taken.add(c2.id);
  const near = c2.again ? c : midpoint(c, c2);
  const stays = await findStays(near, inp.stay).catch(() => []);
  const s = stays[0];
  const stay = s ? { ...s, label: s.name, sub: STAY_LABEL[s.kind] } : { name: `Somewhere to stay near ${c.name}`, label: `Your stay near ${c.name}`, kind: inp.stay === 'camp' ? 'camp' : 'hotel', lat: near.lat, lon: near.lon, placeholder: true };
  const [[d1back, d2out], [d2back]] = await Promise.all([
    API.driveTable(stay, [c, c2]).catch(() => [null, null]),
    API.driveTable(c2, [inp.origin]).catch(() => [null]),
  ]);
  const date2 = nextDayStr(inp.date), days = daysUntil(date2);
  if (days >= 0 && days <= 15) c2.wx = (await API.weatherMany([c2], date2, state.profile.units).catch(() => [null]))[0];
  // Estimates when the router can't answer: about 1.3 km of road per straight-line km at 70 km/h.
  const guess = (a, b) => { const km = haversine(a, b) * 1.3; return { min: Math.round(km / 70 * 60), km }; };
  return { c2, stay, others: stays.slice(1, 4), d1back: d1back || guess(stay, c), d2out: d2out || guess(stay, c2), d2back: d2back || c.drive };
}

// Join day 1 and day 2 into one weekend idea: total cost, the stay, and links between the two plans.
// A night's cost: one campsite, or a hotel room for every 4 people.
const stayCostFor = (kind, people) => STAY_COST[kind] * (kind === 'hotel' ? Math.ceil(people / 4) : 1);
const stayInfo = (s, cost) => ({ id: s.id || null, name: s.name, kind: s.kind, lat: s.lat, lon: s.lon, website: s.website || null, phone: s.phone || null, placeholder: !!s.placeholder, cost });

function joinWeekend(p, p2, wk, inp) {
  const people = inp.people + (inp.familyMode ? state.family.kids.length : 0);
  const stayCost = stayCostFor(wk.stay.kind, people);
  const tripId = uid(), stay = stayInfo(wk.stay, stayCost);
  const each = inp.budget ? Math.max(0, Math.round((inp.budget - stayCost) / 2)) : 0;
  p.adv.trip = { id: tripId, day: 1, other: p2.adv.id, stay };
  p2.adv.trip = { id: tripId, day: 2, other: p.adv.id, stay };
  p.adv.budget = p2.adv.budget = each;
  p.weekend = { day2: p2, stay, others: wk.others };
  p.tripBudget = inp.budget;
  p.cost += p2.cost + stayCost;
  p.overBudget = inp.budget && p.cost > inp.budget;
  p.reasons.splice(1, 0, `🏕️ 2 days, 1 night`);
  if (p2.wx) p.reasons.push(`Day 2: ${wmo(p2.wx.code)[0]} ${Math.round(p2.wx.hi)}°`);
  return p;
}

// Swap a weekend idea's night for one of the other stays nearby. Stops stay the same; only the drive
// to the stay (end of day 1) and from it (start of day 2) change, so day 2's times shift by the difference.
async function swapStay(p, k) {
  const w = p.weekend, p2 = w.day2, next = w.others[k];
  const main1 = p.adv.stops.find(s => s.main).place, main2 = p2.adv.stops.find(s => s.main).place;
  const [back, out] = await API.driveTable(next, [main1, main2]);
  if (!back || !out) throw new Error('no route');
  const a = p.adv, people = a.people + (a.familyMode ? state.family.kids.length : 0);
  const stay = stayInfo(next, stayCostFor(next.kind, people));
  const place = { label: next.name, sub: STAY_LABEL[next.kind], lat: next.lat, lon: next.lon, osm: next.id || null };
  // Day 1 ends at the new stay.
  p.home += back.min - p.backMin;
  p.backMin = back.min; p.backKm = back.km;
  p.fuel = fuelCost(p.km + back.km);
  a.finish = place;
  // Day 2 starts there: every time moves by the change in the first drive.
  const shift = out.min - p2.drive;
  p2.times = p2.times.map(t => t + shift); p2.home += shift;
  p2.drive = out.min; p2.km = out.km;
  p2.fuel = fuelCost(out.km + p2.backKm);
  p2.cost = p2.adv.stops.reduce((t, s) => t + s.cost, 0) + p2.fuel;
  p2.reasons[0] = `🚗 ${fmtDur(out.min)} there`;
  p2.adv.origin = { ...place };
  // The old stay goes back on the list of options, in the new one's place.
  const old = w.stay;
  w.others.splice(k, 1, ...(old.placeholder ? [] : [{ id: old.id, name: old.name, kind: old.kind, lat: old.lat, lon: old.lon, website: old.website, phone: old.phone }]));
  w.stay = stay;
  a.trip.stay = { ...stay }; p2.adv.trip.stay = { ...stay };
  if (p.tripBudget) a.budget = p2.adv.budget = Math.max(0, Math.round((p.tripBudget - stay.cost) / 2));
  p.cost = a.stops.reduce((t, s) => t + s.cost, 0) + p.fuel + p2.cost + stay.cost;
  p.overBudget = !!p.tripBudget && p.cost > p.tripBudget;
}

// On a saved plan: which day this is, the night's stay, and a link to the other day.
function weekendCard(adv) {
  if (!adv.trip) return '';
  const t = adv.trip, s = t.stay, other = advById(t.other);
  return `<section class="card">
    <div class="card-head"><h2>🏕️ Weekend trip</h2><span class="pill">Day ${t.day} of 2</span></div>
    ${s ? `<div class="li" style="grid-template-columns:44px 1fr;border:0;padding:0"><div class="ic" aria-hidden="true">${s.kind === 'camp' ? '⛺' : '🛏️'}</div>
      <div class="main"><b>${t.day === 1 ? 'Tonight' : 'Last night'}: ${esc(s.name)}</b><span class="small muted">${s.placeholder ? 'No places to stay are mapped right here. Search nearby before you go.' : `${STAY_LABEL[s.kind]} · about ${money(s.cost)} a night`}</span></div></div>
      <div class="row wrap">${s.placeholder ? '' : `<a class="pill line" href="${mapsDir(s)}" target="_blank" rel="noopener">Directions ↗</a>`}${s.website ? `<a class="pill line" href="${esc(s.website)}" target="_blank" rel="noopener">Website ↗</a>` : ''}${s.phone ? `<a class="pill line" href="tel:${esc(s.phone.replace(/[^\d+]/g, ''))}">Call ${esc(s.phone)}</a>` : ''}</div>` : ''}
    ${other ? `<a class="btn block" href="#/a/${other.id}">${t.day === 1 ? 'Day 2' : 'Day 1'}: ${esc(other.title)} →</a>` : '<p class="small muted">The other day of this trip has been deleted.</p>'}
    <p class="note">Book your stay ahead. Planerr can’t check if it has room.</p>
  </section>`;
}
