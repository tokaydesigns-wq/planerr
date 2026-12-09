'use strict';
// ---------- Tides at coastal stops ----------
// For beach and water stops by the ocean: that day's highs and lows on the plan page, and a nudge to arrive near
// low tide at tide pools and beach walks. Looked up once the first time the plan is opened, kept in adv.research.tides.
//   1. Open-Meteo's marine model says whether the spot is on the ocean: it returns nothing inland or on lakes. Its
//      grid is coarse, so a park up in the hills by a bay still gets ocean numbers. Ground higher than 40 m is skipped.
//   2. On US coasts, NOAA's tide predictions from the nearest station within 15 miles (any date ahead).
//   3. Elsewhere, highs and lows worked out from the marine model's hourly sea level (about a week ahead), as estimates.

const TIDE_MAX_ELEV = 40;   // Meters. Higher ground than this isn't at the shore.
const TIDE_STATION_MI = 15; // How far to look for a NOAA station, in miles (the API's unit).
const TIDE_LOW_GAP = 90;    // Minutes. A tide-pool visit further than this from low tide gets a nudge.
const TIDE_MODEL_DAYS = 6;  // The marine model's sea level only reaches about a week ahead.
// Stops worth checking besides water stops, and the ones where low tide matters (tide pools, beach walks).
const TIDE_NAME = /tide ?pools?|beach|cove|point|reef|shore|bluffs?|lagoon|rocks?|marine|coast/i;
const tideBusy = {}, tideFailed = {};

const tideStops = adv => adv.stops.filter(s => s.place && (s.cat === 'water' || TIDE_NAME.test(s.name || '')));
const tideKey = adv => adv.date + '|' + tideStops(adv).map(s => `${s.place.lat.toFixed(3)},${s.place.lon.toFixed(3)}`).join(';');
const needsTides = adv => adv.status !== 'done' && adv.date && daysUntil(adv.date) >= 0 && tideStops(adv).length > 0;

// The saved tides when they match the plan's date and stops. Otherwise null.
const tideData = adv => { const T = adv.research?.tides; return needsTides(adv) && T?.key === tideKey(adv) ? T : null; };
// True when at least one stop turned out to be on the coast (so the card and its jump link show).
const hasTides = adv => Object.values(tideData(adv)?.spots || {}).some(Boolean);

// Highs and lows in an hourly sea-level series, timed to the minute by fitting a curve through each turn.
function tideTurns(v) {
  const out = [];
  for (let i = 1; i < v.length - 1; i++) {
    const a = v[i - 1], b = v[i], c = v[i + 1];
    if (a == null || b == null || c == null) continue;
    const hi = b > a && b >= c, lo = b < a && b <= c;
    if (!hi && !lo) continue;
    const bend = a - 2 * b + c, shift = bend ? (a - c) / (2 * bend) : 0;
    out.push({ min: Math.round((i + shift) * 60), hi });
  }
  return out;
}

// The tides for one spot on one date, or null when it isn't on the ocean.
async function tidesAt(p, date) {
  const marine = 'https://marine-api.open-meteo.com/v1/marine?' + `latitude=${p.lat.toFixed(4)}&longitude=${p.lon.toFixed(4)}&hourly=sea_level_height_msl&timezone=auto`;
  const m = await getJSON(marine + '&forecast_days=1');
  if (!m.hourly?.sea_level_height_msl?.some(v => v != null) || m.elevation > TIDE_MAX_ELEV) return null;
  const list = await getJSON(`https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/tidepredstations.json?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}&radius=${TIDE_STATION_MI}`).catch(() => null);
  const st = (list?.stationList || []).sort((a, b) => a.distance - b.distance)[0];
  if (st) {
    const d = date.replace(/-/g, '');
    const r = await getJSON('https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&application=planerr&datum=MLLW'
      + `&begin_date=${d}&end_date=${d}&station=${st.stationId}&time_zone=lst_ldt&units=metric&interval=hilo&format=json`).catch(() => null);
    if (r?.predictions?.length) return { src: 'noaa', station: st.etidesStnName || st.name, km: st.distance * 1.609,
      ev: r.predictions.map(x => ({ min: toMin(x.t.slice(11)), hi: x.type === 'H', m: +x.v })) };
  }
  if (daysUntil(date) > TIDE_MODEL_DAYS) return { src: 'model', far: true };
  const s = await getJSON(marine + `&start_date=${date}&end_date=${date}`);
  return { src: 'model', ev: tideTurns(s.hourly?.sea_level_height_msl || []) };
}

async function findTides(adv) {
  const spots = {}, seen = {};
  for (const s of tideStops(adv)) {
    // Two stops at the same beach share one lookup.
    const k = `${s.place.lat.toFixed(3)},${s.place.lon.toFixed(3)}`;
    seen[k] = seen[k] || tidesAt(s.place, adv.date);
    spots[s.id] = await seen[k];
  }
  adv.research.tides = { key: tideKey(adv), at: Date.now(), spots };
}

// Look them up the first time the plan is opened (and again if its date or stops change).
async function loadTides(adv) {
  const id = adv.id;
  tideBusy[id] = true; delete tideFailed[id];
  try { await findTides(adv); save(); } catch (e) { tideFailed[id] = true; }
  tideBusy[id] = false;
  const r = parseRoute();
  if (r.view === 'a' && r.id === id) render();
}
const tidesDue = adv => needsTides(adv) && adv.research?.tides?.key !== tideKey(adv) && !tideBusy[adv.id] && !tideFailed[adv.id];

// Daylight hours for tide pooling: from the forecast's sunrise to sunset, or 6 AM to 7 PM without one.
function tideDaylight(adv) {
  const w = wxDay(adv);
  return w ? [toMin(w.daily.sunrise[0].slice(11, 16)), sunsetMin(adv)] : [360, 1140];
}

// The daylight low tide nearest a visit, and how many minutes the visit misses it by (0 = there for it).
function nearestLow(adv, t, row) {
  const [from, to] = tideDaylight(adv);
  const gap = e => e.min < row.arrive ? row.arrive - e.min : e.min > row.depart ? e.min - row.depart : 0;
  const low = t.ev.filter(e => !e.hi && e.min >= from - 30 && e.min <= to + 30).sort((a, b) => gap(a) - gap(b))[0];
  return low ? { low, gap: gap(low) } : null;
}

// A gentle heads-up when a tide-pool or beach-walk stop is planned well away from low tide.
function tideAlerts(adv) {
  const T = tideData(adv);
  if (!T) return [];
  const sch = schedule(adv), out = [];
  adv.stops.forEach((s, i) => {
    const t = T.spots[s.id];
    if (!t?.ev || !TIDE_NAME.test(s.name || '')) return;
    const n = nearestLow(adv, t, sch.rows[i]);
    if (n && n.gap > TIDE_LOW_GAP) out.push({ lv: 'info', ic: '🌊', t: `Low tide at <b>${esc(s.name)}</b> is ${fmtTime(n.low.min)}; you arrive at ${fmtTime(sch.rows[i].arrive)}. Tide pools and beach walks are best near low tide. See <a href="#tides" data-act="jump" data-to="tides">Tides</a>.` });
  });
  return out;
}

// Tide height in the user's units, with a real minus sign.
const tideHeight = m => { const v = imperial() ? m * 3.281 : m; return `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} ${imperial() ? 'ft' : 'm'}`; };

// Which way the tide is going in the middle of the visit.
function tideTrend(t, row) {
  const mid = (row.arrive + row.depart) / 2, before = t.ev.filter(e => e.min <= mid).at(-1), after = t.ev.find(e => e.min > mid);
  if (before) return before.hi ? 'going out' : 'coming in';
  return after ? (after.hi ? 'coming in' : 'going out') : '';
}

function tideCard(adv) {
  if (!hasTides(adv)) return '';
  const T = tideData(adv), sch = schedule(adv), notes = new Set();
  const rows = adv.stops.map((s, i) => {
    const t = T.spots[s.id];
    if (!t) return '';
    const row = sch.rows[i], when = `${fmtTime(row.arrive)}–${fmtTime(row.depart)}`;
    if (t.far) {
      notes.add(`Tide estimates outside the US reach about a week ahead. Check back from ${fmtDate(localISO(new Date(new Date(adv.date + 'T12:00').getTime() - TIDE_MODEL_DAYS * 864e5)))}.`);
      return `<div class="tide"><b>${esc(s.name)}</b><span class="small muted">Tides for this day aren't out yet.</span></div>`;
    }
    notes.add(t.src === 'noaa' ? `From NOAA's ${esc(t.station)} station, ${dist(t.km)} away.` : 'Estimated from Open-Meteo’s ocean model, so allow half an hour either way. Check a local tide table.');
    const n = TIDE_NAME.test(s.name || '') && nearestLow(adv, t, row), trend = tideTrend(t, row);
    const pills = t.ev.map(e => `<span class="pill ${!e.hi && n && n.low === e ? 'good' : 'line'}">${e.hi ? '⬆ High' : '⬇ Low'} ${fmtTime(e.min)}${e.m != null ? ` · ${tideHeight(e.m)}` : ''}</span>`).join('');
    const tip = n && n.gap <= TIDE_LOW_GAP ? ' Good timing for tide pools.' : '';
    return `<div class="tide"><b>${esc(s.name)}</b><div class="row wrap" style="gap:4px">${pills}</div>
      <span class="small muted">You're there ${when}${trend ? `, while the tide is ${trend}` : ''}.${tip}</span></div>`;
  }).join('');
  return `<section class="card" id="tides"><h2>🌊 Tides</h2><div class="list">${rows}</div><p class="note">${[...notes].join(' ')}</p></section>`;
}
