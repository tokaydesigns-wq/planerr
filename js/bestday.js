'use strict';
// ---------- Best day this week ----------
// On a planned trip in the next two weeks: compares the forecast for the plan's day with every other day Open-Meteo
// can forecast, and suggests moving the plan when another day is clearly better. One daily forecast for the main stop
// covers the whole range; it's kept in adv.research.best for 6 hours and reused when the plan moves.
// Each day gets a "penalty" for rain, storms, wind, heat and cold, weighed for the kind of trip. Lower is better.
// Weekend trips are left out: their two days are linked and the night's stay may already be booked.

const BEST_FRESH = 6 * 3600e3;   // Look again after 6 hours.
const BEST_RETRY = 10 * 60e3;    // After a failed lookup, wait 10 minutes before trying again.
const BEST_GAIN = 25;            // How much lower another day's penalty must be to suggest it.
const BEST_OK = 30;              // A day with a higher penalty than this is never suggested, however bad yours is.
const bestBusy = {}, bestFailed = {}, bestMoved = {};

// Comfortable highs in °F, and how much the weather matters for that kind of day (1 = all outdoors).
const BEST_TYPES = {
  hike: [45, 78, 1], beach: [72, 90, 1], lake: [68, 90, 1], park: [50, 82, 1], city: [45, 85, .7], themepark: [55, 85, 1],
  museum: [35, 92, .35], food: [40, 88, .4], roadtrip: [40, 88, .7], snow: [15, 36, 1],
};

const bestPlace = adv => mainStop(adv)?.place || located(adv).at(-1)?.place || null;
const needsBest = adv => { const d = adv.date ? daysUntil(adv.date) : -1; return adv.status === 'planned' && !adv.trip && d >= 0 && d <= 15 && !!bestPlace(adv); };
const bestKey = adv => { const p = bestPlace(adv); return `${(+p.lat).toFixed(3)},${(+p.lon).toFixed(3)}|${state.profile.units}`; };
// The saved forecast when it matches the main stop and is recent enough. Otherwise null.
const bestData = adv => { const B = adv.research?.best; return needsBest(adv) && B?.key === bestKey(adv) && Date.now() - B.at < BEST_FRESH ? B : null; };
const bestDue = adv => needsBest(adv) && !bestData(adv) && !bestBusy[adv.id] && !(Date.now() - bestFailed[adv.id] < BEST_RETRY);

async function loadBest(adv) {
  const id = adv.id, key = bestKey(adv), p = bestPlace(adv);
  bestBusy[id] = true; delete bestFailed[id];
  try {
    const u = imperial() ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : '';
    const d = (await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&timezone=auto&forecast_days=16`
      + `&daily=weather_code,temperature_2m_max,precipitation_probability_max,wind_gusts_10m_max${u}`)).daily;
    // The last day or two can come back empty; those are left out.
    const days = d.time.map((date, i) => ({ date, code: d.weather_code[i], hi: d.temperature_2m_max[i], rain: d.precipitation_probability_max[i], gust: d.wind_gusts_10m_max[i] }))
      .filter(x => x.code != null && x.hi != null);
    adv.research.best = { key, at: Date.now(), days };
    save();
  } catch (e) { bestFailed[id] = Date.now(); }
  bestBusy[id] = false;
  const r = parseRoute();
  if (r.view === 'a' && r.id === id) { const y = window.scrollY; render(); window.scrollTo(0, y); }
}

// ---------- scoring ----------
// The penalty for one day, split up so the card can say what the problem is.
function dayPenalty(type, x) {
  const [low, high, weight] = BEST_TYPES[type] || BEST_TYPES.park;
  const f = imperial() ? x.hi : x.hi * 9 / 5 + 32, gust = (x.gust ?? 0) / (imperial() ? 1 : 1.609);
  const snowDay = type === 'snow', snowing = (x.code >= 71 && x.code <= 77) || x.code === 85 || x.code === 86;
  const chance = x.rain ?? (x.code >= 51 ? 60 : 0);
  let rain = snowDay && snowing ? 0 : Math.max(0, chance - 20) * .6;   // Up to 48. Fresh snow is good news on a snow day.
  if (THUNDER_CODES.has(x.code)) rain += 25;
  else if ([56, 57, 66, 67].includes(x.code)) rain += 25;              // Freezing rain: icy roads.
  else if (WET_CODES.has(x.code)) rain += snowDay && snowing ? 8 : 12;
  // Boats and beaches feel the wind from lower gusts than anywhere else.
  const calm = GUST[type === 'beach' || type === 'lake' ? 'water' : 'exposed'];
  const wind = Math.min(40, Math.max(0, gust - calm) * 1.5);
  const temp = Math.min(40, (f < low ? low - f : f > high ? f - high : 0) * 1.5);
  const sky = x.code === 3 || x.code === 45 || x.code === 48 ? 4 : 0;
  const parts = { rain: rain * weight, wind: wind * weight, temp: temp * weight };
  return { total: parts.rain + parts.wind + parts.temp + sky * weight, why: Object.keys(parts).sort((a, b) => parts[b] - parts[a])[0] };
}

// The plan's own day. When its hourly forecast is in, only rain during the trip counts: a wet night isn't a reason to move.
function bestOwnDay(adv, days) {
  const x = days.find(d => d.date === adv.date);
  if (!x) return null;
  const hours = [];
  for (let m = toMin(adv.start); m <= Math.min(schedule(adv).home, 1439); m += 60) { const h = wxAt(adv, m); if (h?.code != null) hours.push(h); }
  return hours.length ? { ...x, code: Math.max(...hours.map(h => h.code)), rain: Math.max(...hours.map(h => h.rain)) } : x;
}

// Would this date run into something we already know about? Closed stops, gated mountain roads, or another trip that day.
function bestBlocked(adv, date) {
  if (state.adventures.some(a => a !== adv && a.status !== 'done' && !a.example && a.date === date)) return true;
  const sch = schedule(adv), main = mainStop(adv);
  return adv.stops.some((s, i) => {
    const tags = adv.research?.details?.[s.place?.osm], row = sch.rows[i];
    if (closedInfo(tags, date)?.status === 'closed') return true;
    if (tags?.opening_hours && ['closed', 'outside'].includes(visitStatus(hoursOn(tags.opening_hours, date), row.arrive, row.depart))) return true;
    const elev = (s === main ? adv.research?.access : adv.research?.accessStops?.[s.id])?.elev;
    // A high road that's usually shut only counts against a day when the plan's own day doesn't have the same problem.
    return adv.type !== 'snow' && seasonRisk(elev, date)?.lv === 'high' && seasonRisk(elev, adv.date)?.lv !== 'high';
  });
}

const isWeekendDay = date => [0, 6].includes(new Date(date + 'T12:00').getDay());

// { own, pick } when a day is clearly better, { own, top: true } when the plan's day is already about the best, else null.
function bestPick(adv) {
  const B = bestData(adv), own = B && bestOwnDay(adv, B.days);
  if (!own) return null;
  const mine = dayPenalty(adv.type, own);
  const others = B.days.filter(x => {
    const n = daysUntil(x.date);
    // Today only counts with at least two hours left before leaving.
    return x.date !== adv.date && n >= 0 && (n > 0 || nowMin() + 120 <= toMin(adv.start)) && !bestBlocked(adv, x.date);
  }).map(x => {
    const p = dayPenalty(adv.type, x);
    // Ask for a bigger gain the further out the day is (the forecast is shakier), the further it is from the plan's day,
    // and when it swaps a weekend for a workday or the other way round.
    const doubt = Math.max(0, daysUntil(x.date) - 6) * 1.5 + Math.abs(daysUntil(x.date) - daysUntil(adv.date)) * .5 + (isWeekendDay(x.date) !== isWeekendDay(adv.date) ? 8 : 0);
    return { ...x, p, gain: mine.total - p.total - doubt };
  });
  const pick = others.filter(x => x.gain >= BEST_GAIN && x.p.total <= BEST_OK).sort((a, b) => b.gain - a.gain)[0];
  if (pick) return { own: { ...own, p: mine }, pick };
  return others.length >= 3 && mine.total <= 12 && others.every(x => x.p.total > mine.total - 5) ? { own, top: true } : null;
}

// ---------- words ----------
const bestSky = c => ({ 0: 'sunny', 1: 'mostly sunny', 3: 'cloudy' })[c] || wmo(c)[1].toLowerCase();
// "Saturday" within the week, "Saturday, Dec 26" after that so it can't be mistaken for this one.
const bestDayName = date => { const n = daysUntil(date); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : fmtDate(date, n < 7 ? { weekday: 'long' } : { weekday: 'long', month: 'short', day: 'numeric' }); };
const bestSentence = s => s.replace(/^(Today|Tomorrow)$/, w => w.toLowerCase());

// "Saturday looks better: sunny and 62° instead of rain."
function bestLine(own, pick) {
  const wind = `gusts to ${Math.round(own.gust)} ${windUnit()}`;
  const bad = own.p.why === 'wind' ? wind : own.p.why === 'temp' ? `${Math.round(own.hi)}°` : own.code >= 51 ? bestSky(own.code) : `a ${own.rain}% chance of rain`;
  return `<b>${bestDayName(pick.date)} looks better:</b> ${bestSky(pick.code)} and ${Math.round(pick.hi)}°${own.p.why === 'wind' ? ' with less wind,' : ''} instead of ${bad}.`;
}
// How sure the forecast is, judged by whichever of the two days is further away.
function bestDoubt(a, b) {
  const n = Math.max(daysUntil(a), daysUntil(b));
  return n <= 4 ? '' : n <= 7 ? 'Forecasts can still shift this far ahead. ' : 'More than a week out, forecasts are only a rough guide, so check again before you decide. ';
}

function bestCard(adv) {
  const busy = ui.busy[adv.id], moved = bestMoved[adv.id];
  if (moved && moved.to === adv.date && adv.status === 'planned') {
    return `<div class="alert info best-moved"><span class="ic">📅</span><span>Moved from ${fmtDate(moved.from)} to <b>${fmtDate(moved.to)}</b>. Update your calendar and any bookings.</span>
      ${daysUntil(moved.from) >= 0 ? `<button class="btn sm" data-act="best-undo" ${busy ? 'disabled' : ''}>Undo</button>` : ''}</div>`;
  }
  if (busy || !adv.research?.at) return '';
  const B = bestPick(adv);
  if (!B) return '';
  if (B.top) return `<div class="alert good"><span class="ic">📅</span><span>${bestDayName(adv.date)} looks as good as any day in the forecast for this trip.</span></div>`;
  const row = (x, label) => `<div class="li" style="grid-template-columns:44px 1fr"><div class="ic" aria-hidden="true">${wmo(x.code)[0]}</div>
    <div class="main"><b>${fmtDate(x.date)} <span class="small muted">${label}</span></b><span class="small muted">High ${Math.round(x.hi)}°${x.rain != null ? ` · ☔ ${x.rain}%` : ''}${x.gust != null ? ` · 💨 gusts ${Math.round(x.gust)} ${windUnit()}` : ''}</span></div></div>`;
  return `<section class="card" id="bestday">
    <div class="card-head"><h2>📅 A better day?</h2></div>
    <p>${bestLine(B.own, B.pick)}</p>
    <div class="list">${row(B.own, 'your day')}${row(B.pick, 'better')}</div>
    <button class="btn primary block" data-act="best-move" data-date="${B.pick.date}">Move to ${bestSentence(bestDayName(B.pick.date))}</button>
    <p class="note">${bestDoubt(adv.date, B.pick.date)}Moving rechecks hours, closures and weather for the new day. It doesn’t change tickets or bookings.</p>
  </section>`;
}

// Change the plan's day the same way Edit does (replan in ui.js), which makes the page look everything up again.
function moveBest(adv, date) {
  adv.date = date;
  // The old day's forecast shouldn't show under the new date while the new one loads.
  if (adv.research) { adv.research.weather = null; adv.research.air = null; }
  replan(adv);
  const y = window.scrollY; render(); window.scrollTo(0, y);
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act="best-move"], [data-act="best-undo"]');
  if (!el) return;
  const adv = advById(parseRoute().id);
  if (!adv || ui.busy[adv.id]) return;
  if (el.dataset.act === 'best-move') {
    bestMoved[adv.id] = { from: adv.date, to: el.dataset.date };
    moveBest(adv, el.dataset.date);
    toast(`Moved to ${fmtDate(adv.date)}. Rechecking the plan…`);
  } else {
    const from = bestMoved[adv.id]?.from;
    if (!from) return;
    delete bestMoved[adv.id];
    moveBest(adv, from);
    toast(`Back to ${fmtDate(from)}`);
  }
});
