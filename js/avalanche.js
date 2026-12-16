'use strict';
// ---------- Avalanche danger ratings ----------
// For winter plans in the next 10 days with outdoor stops in the mountains: the danger rating for the forecast zone
// each stop is in, from the US avalanche centers through avalanche.org's free public map layer.
// A rating only counts for the hours it was issued for, so every one is checked against the time you'd be at the stop.
// Anything missing (no rating, off season, no zone, lookup failed) is said out loud and never shown as good news.
// Only the matched zones are kept, in adv.research.avalanche, and looked up again after 2 hours.

const AV_URL = 'https://api.avalanche.org/v2/public/products/map-layer';
const AV_HOME = 'https://avalanche.org/';
const AV_DAYS = 10;              // Only trips this many days out or sooner get checked.
const AV_FRESH = 2 * 3600e3;     // Look again after 2 hours…
const AV_RETRY = 15 * 60e3;      // …or after 15 minutes once a saved rating has run out.
const AV_HIGH = 2300;            // Meters. An outdoor stop this high with no forecast zone gets a note saying so.
const AV_NAMES = [, 'Low', 'Moderate', 'Considerable', 'High', 'Extreme']; // The North American danger scale
const AV_PRODUCTS = { warning: 'Avalanche Warning', watch: 'Avalanche Watch', special: 'Special Avalanche Bulletin' };
const avBusy = {}, avFailed = {};

// Rough boxes around the places with US forecast zones [south, north, west, east], so a winter walk on a
// Texas beach doesn't look anything up. Very low ground is skipped too, except in Alaska.
const AV_AREAS = [[31, 49.5, -125, -103.5], [43, 46, -76, -70]];
function avMaybe(adv, s) {
  const p = s.place, elev = stopElev(adv, s);
  if (p.lat >= 54 && p.lon <= -129) return true;
  if (elev >= AV_HIGH) return true;
  return AV_AREAS.some(([a, b, c, d]) => p.lat >= a && p.lat <= b && p.lon >= c && p.lon <= d) && (elev == null || elev >= 300);
}
// Outdoor stops only: hikes always, sights and water unless it's a town kind of day, and the ski area on a snow day.
const avOutdoor = (adv, s) => s.cat === 'hike' || (adv.type === 'snow' && s === mainStop(adv))
  || (OUTDOOR.has(s.cat) && !['city', 'museum', 'food', 'themepark'].includes(adv.type));
const avSeason = date => { const m = new Date(date + 'T12:00').getMonth(); return m >= 10 || m <= 4; }; // November to May
const avStops = adv => adv.status !== 'done' && adv.date && avSeason(adv.date) && daysUntil(adv.date) >= 0 && daysUntil(adv.date) <= AV_DAYS
  ? located(adv).filter(s => avOutdoor(adv, s) && avMaybe(adv, s)) : [];
const avSpot = s => `${s.place.lat.toFixed(4)},${s.place.lon.toFixed(4)}`;
const avKey = adv => avStops(adv).map(avSpot).join(';');

// The saved zones when they match the plan's stops and are recent enough. Otherwise null.
function avData(adv) {
  const A = adv.research?.avalanche, age = Date.now() - A?.at;
  if (!A || !avStops(adv).length || A.key !== avKey(adv) || age >= AV_FRESH) return null;
  return age > AV_RETRY && A.zones.some(z => z.end && avTime(z.end) < Date.now()) ? null : A;
}
const avDue = adv => avStops(adv).length > 0 && !avData(adv) && !avBusy[adv.id] && !avFailed[adv.id];
// Clearly avalanche country, even before the lookup: high up, or in a zone last time.
const avLikely = adv => avStops(adv).some(s => stopElev(adv, s) >= AV_HIGH) || (adv.research?.avalanche?.key === avKey(adv) && adv.research.avalanche.zones.length > 0);

// Is a point inside a GeoJSON polygon or multipolygon? Counting every ring handles holes too.
function inZone(p, geo) {
  const polys = geo?.type === 'MultiPolygon' ? geo.coordinates : geo?.type === 'Polygon' ? [geo.coordinates] : [];
  return polys.some(rings => {
    let inside = false;
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [x1, y1] = r[i], [x2, y2] = r[j];
      if ((y1 > p.lat) !== (y2 > p.lat) && p.lon < (x2 - x1) * (p.lat - y1) / (y2 - y1) + x1) inside = !inside;
    }
    return inside;
  });
}

// The feed's times are UTC without saying so ("2026-12-15T23:30:00" is 4:30 PM in Colorado).
const avTime = t => Date.parse(/Z|[+-]\d\d:?\d\d$/.test(t) ? t : t + 'Z');
// The same moment on the clock at the zone, as "2026-12-15T16:30", to compare with the plan's own local times.
const avClock = (t, tz) => new Date(avTime(t)).toLocaleString('sv-SE', { timeZone: tz || undefined }).slice(0, 16).replace(' ', 'T');
const avWhen = c => `${fmtDate(c.slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric' })}, ${fmtTime(toMin(c.slice(11)))}`;
const avLink = u => /^https?:\/\//i.test((u || '').trim()) ? u.trim() : '';

async function findAvalanche(adv) {
  const stops = avStops(adv), key = avKey(adv), d = await getJSON(AV_URL);
  if (!d.features?.length) throw new Error('No zones in the avalanche feed');
  const zones = [], none = [];
  stops.forEach(s => {
    const hits = d.features.filter(f => inZone(s.place, f.geometry));
    if (!hits.length) none.push(avSpot(s));
    hits.forEach(f => {
      const p = f.properties, z = { id: f.id, spots: [avSpot(s)], center: p.center, link: avLink(p.link) || avLink(p.center_link) || AV_HOME,
        // Colorado's zones are all just called "CAIC zone", which tells you nothing. They go nameless, and stops in
        // two of them share one entry when everything else is the same.
        name: /^CAIC zone$/i.test(p.name) ? '' : p.name, tz: p.timezone, off: !!p.off_season,
        level: AV_NAMES[p.danger_level] ? p.danger_level : 0, start: p.start_date, end: p.end_date, advice: p.travel_advice || '',
        warn: p.warning?.product ? { product: p.warning.product, start: p.warning.start_date || null, end: p.warning.end_date || null } : null };
      const same = x => x.id === z.id || (!z.name && JSON.stringify({ ...x, id: 0, spots: 0 }) === JSON.stringify({ ...z, id: 0, spots: 0 }));
      const old = zones.find(same);
      if (old) old.spots.push(avSpot(s)); else zones.push(z);
    });
  });
  adv.research.avalanche = { key, at: Date.now(), zones: zones.sort((a, b) => b.level - a.level), none };
}

async function loadAvalanche(adv) {
  const id = adv.id;
  avBusy[id] = true; delete avFailed[id];
  try { await findAvalanche(adv); save(); } catch (e) { avFailed[id] = true; }
  avBusy[id] = false;
  const r = parseRoute();
  if ((r.view === 'a' || r.view === 'brief') && r.id === id) render();
}

// When you'd be at a stop (the middle of the visit), as a local clock time like avClock's.
function avVisit(adv, s) {
  const row = schedule(adv).rows[adv.stops.indexOf(s)], d = new Date(adv.date + 'T00:00');
  d.setMinutes(Math.round((row.arrive + row.depart) / 2));
  return `${localISO(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// Where one zone stands for this plan: 'rated' (covers your visit), 'other' (a live rating, but not for then),
// 'expired', 'off' (season over) or 'none' (the center hasn't put out a rating).
function avZone(adv, z) {
  const stops = avStops(adv).filter(s => z.spots.includes(avSpot(s)));
  const from = z.start && avClock(z.start, z.tz), to = z.end && avClock(z.end, z.tz);
  const inTime = w => stops.some(s => { const v = avVisit(adv, s); return (!w.start || avClock(w.start, z.tz) <= v) && (!w.end || v <= avClock(w.end, z.tz)); });
  const st = z.off ? 'off' : !z.level ? 'none' : !from || !to ? 'other' : avTime(z.end) < Date.now() ? 'expired'
    : stops.every(s => { const v = avVisit(adv, s); return from <= v && v <= to; }) ? 'rated' : 'other';
  // A posted warning or watch, unless it has already run out or ends before you get there.
  const warn = z.warn && (!z.warn.end || avTime(z.warn.end) > Date.now()) && inTime(z.warn) ? AV_PRODUCTS[z.warn.product] || 'Avalanche alert' : '';
  return { ...z, st, from, to, warn, where: stops.map(s => esc(s.name)).join(', ') };
}
const avNone = (adv, A) => avStops(adv).filter(s => A.none.includes(avSpot(s)) && stopElev(adv, s) >= AV_HIGH);
const avAgain = adv => daysUntil(adv.date) > 0 ? 'again that morning' : 'again before you go';
const avRating = z => `${AV_NAMES[z.level]} (${z.level} of 5)`;
const avA = (z, text) => `<a href="${esc(z.link)}" target="_blank" rel="noopener">${text}</a>`;

// One alert per zone. Moderate and up also show in the briefing, as does any rating that's missing or not for your day.
function avAlerts(adv) {
  if (!avStops(adv).length) return [];
  const A = avData(adv), ic = '🏔️', home = `<a href="${AV_HOME}" target="_blank" rel="noopener">avalanche.org</a>`;
  if (!A) {
    if (avFailed[adv.id]) return [{ lv: 'warn', ic, t: `Couldn't check avalanche danger for this trip. Look it up on ${home} before you go into snowy mountains.` }];
    return avLikely(adv) ? [{ lv: 'warn', ic, t: `Avalanche danger isn't checked yet. Open the plan with a signal, or see ${home}.` }] : [];
  }
  const out = A.zones.map(x => {
    const z = avZone(adv, x), at = `<b>${z.where}</b>`, again = `${avA(z, 'Check the forecast')} ${avAgain(adv)}.`;
    if (z.warn) return { lv: 'bad', ic, t: `<b>${z.warn}</b> posted for the mountains around ${at}. Read ${avA(z, 'the full forecast')} before you decide to go.` };
    if (z.st === 'rated') return z.level >= 3
      ? { lv: 'bad', ic, t: `Avalanche danger is <b>${avRating(z)}</b> around ${at}. Read ${avA(z, 'the full forecast')} and stay off and out from under steep, snowy slopes.` }
      : { lv: z.level === 2 ? 'warn' : 'info', ic, t: `Avalanche danger is <b>${avRating(z)}</b> around ${at}. ${z.level === 1 ? 'Low doesn’t mean none. ' : ''}Read ${avA(z, 'the full forecast')} first.` };
    if (z.st === 'other') return { lv: 'warn', ic, t: `No avalanche rating for your visit to ${at} yet. The current one is <b>${avRating(z)}</b>. ${again}` };
    if (z.st === 'expired') return { lv: 'warn', ic, t: `The last avalanche rating around ${at} has run out. ${again}` };
    return { lv: 'warn', ic, t: `No avalanche rating around ${at}${z.st === 'off' ? ' (off season)' : ' right now'}. That doesn't mean it's safe. ${avA(z, 'See the avalanche center')}.` };
  });
  const none = avNone(adv, A);
  if (none.length) out.push({ lv: 'info', ic, t: `No US avalanche center covers <b>${none.map(s => esc(s.name)).join(', ')}</b>. That doesn't mean there's no avalanche danger.` });
  return out;
}

// Is there anything to show? Stops outside every zone (a park in Denver) get no card.
function hasAvalanche(adv) {
  if (!avStops(adv).length) return false;
  const A = avData(adv);
  return A ? A.zones.length > 0 || avNone(adv, A).length > 0 : !!avFailed[adv.id] || avLikely(adv);
}

function avalancheCard(adv) {
  if (!hasAvalanche(adv)) return '';
  const A = avData(adv), head = '<h2>🏔️ Avalanche danger</h2>';
  if (!A) return `<section class="card" id="avalanche">${head}${avFailed[adv.id]
    ? `<p>Couldn't load avalanche ratings. That doesn't mean it's safe.</p><div class="row wrap"><button class="btn sm" data-act="av-retry" data-id="${esc(adv.id)}">Try again</button><a class="btn sm" href="${AV_HOME}" target="_blank" rel="noopener">avalanche.org ↗</a></div>`
    : '<p class="muted">Checking the avalanche forecast…</p>'}</section>`;
  const rows = A.zones.map(x => {
    const z = avZone(adv, x), span = z.from && z.to ? `${avWhen(z.from)} to ${avWhen(z.to)}` : '';
    const chip = `<span class="av-lv av-${z.level}">${z.level} · ${AV_NAMES[z.level]}</span>`;
    const body = z.st === 'rated' ? `${chip}<span class="small">${esc(z.advice)}</span><span class="small muted">Good for ${span}.</span>`
      : z.st === 'other' ? `<span class="small"><b>Not for your visit.</b> The current rating is:</span>${chip}<span class="small muted">${span ? `It covers ${span}. ` : ''}Check ${avAgain(adv)}.</span>`
      : z.st === 'expired' ? `<span class="small"><b>No current rating.</b> The last one ran out ${avWhen(z.to)}. Check ${avAgain(adv)}.</span>`
      : z.st === 'off' ? '<span class="small"><b>Off season.</b> This center isn’t rating the danger now. Avalanches can still happen.</span>'
      : '<span class="small"><b>No rating.</b> The center hasn’t rated the danger here. That doesn’t mean it’s safe. Its page may have more.</span>';
    return `<div class="av-zone"><b>${z.where}</b>${z.name ? `<span class="small muted">Forecast zone: ${esc(z.name)}</span>` : ''}
      ${z.warn ? `<span><span class="pill bad">⚠️ ${z.warn}</span></span>` : ''}${body}<span class="small muted">From the ${esc(z.center)}.</span>
      <span><a class="pill line" href="${esc(z.link)}" target="_blank" rel="noopener">Full forecast ↗</a></span></div>`;
  }).join('');
  const none = avNone(adv, A), at = new Date(A.at);
  return `<section class="card" id="avalanche">${head}${rows}
    ${none.length ? `<div class="av-zone"><b>${none.map(s => esc(s.name)).join(', ')}</b><span class="small">No US avalanche center covers this spot. That doesn't mean there's no danger.</span></div>` : ''}
    <p class="note">Ratings are for the backcountry, not open runs at ski areas. They come from the avalanche centers through <a href="${AV_HOME}" target="_blank" rel="noopener">avalanche.org ↗</a>, checked ${fmtTime(at.getHours() * 60 + at.getMinutes())}. Conditions change, so read the full forecast before you go.</p>
  </section>`;
}

document.addEventListener('click', e => {
  const adv = advById(e.target.closest('[data-act="av-retry"]')?.dataset.id);
  if (adv && !avBusy[adv.id]) { loadAvalanche(adv); render(); }
});
