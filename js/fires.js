'use strict';
// ---------- Wildfires near the plan ----------
// For planned trips in the next 10 days: active wildfires within about 20 mi of a stop or the drive, from the US
// interagency wildfire data (NIFC's WFIGS current incident locations, a free public ArcGIS layer). Fires change fast,
// so the answer is kept in adv.research.fires for 6 hours, then looked up again the next time the plan is opened.
// The layer only has each fire's starting point, so a big fire's distance is measured from a rough edge: a circle
// of its burned area around that point.

const FIRE_URL = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query';
const FIRE_NEAR_KM = 32;     // About 20 mi. Fires farther than this from every stop and the drive are left out.
const FIRE_CLOSE_KM = 10;    // About 6 mi. Closer than this is a red alert.
const FIRE_MIN_ACRES = 10;   // Smaller fires (and dispatch calls with no size yet) are left out.
const FIRE_DAYS = 10;        // Only trips this many days out or sooner get checked.
const FIRE_FRESH = 6 * 3600e3; // Look again after 6 hours.
const fireBusy = {}, fireFailed = {};

const needsFires = adv => adv.status === 'planned' && adv.date && daysUntil(adv.date) >= 0 && daysUntil(adv.date) <= FIRE_DAYS && located(adv).length > 0;
// The plan's route line, when it's up to date with the stops.
const fireLine = adv => { const r = adv.research?.route; return r?.line?.length > 1 && r.key === routeKey(adv) ? r.line : null; };
const fireKey = adv => routeKey(adv) + (fireLine(adv) ? '|line' : '');

// The saved fires when they match the plan's stops and are recent enough. Otherwise null.
const fireData = adv => { const F = adv.research?.fires; return needsFires(adv) && F?.key === fireKey(adv) && Date.now() - F.at < FIRE_FRESH ? F : null; };
const firesDue = adv => needsFires(adv) && !fireData(adv) && !fireBusy[adv.id] && !fireFailed[adv.id];

// A box around the stops, the start and the drive, padded by the search distance.
function fireBox(adv) {
  const pts = [...located(adv).map(s => s.place), adv.origin, adv.finish].filter(Boolean).map(p => [p.lon, p.lat]).concat(fireLine(adv) || []);
  const lats = pts.map(p => p[1]), lons = pts.map(p => p[0]), dLat = FIRE_NEAR_KM / 111;
  const dLon = dLat / Math.cos(Math.max(...lats.map(Math.abs)) * Math.PI / 180);
  return [Math.min(...lons) - dLon, Math.min(...lats) - dLat, Math.max(...lons) + dLon, Math.max(...lats) + dLat].map(n => n.toFixed(4)).join(',');
}

// Rough radius in km of a fire's burned area, if it were a circle.
const fireRadius = acres => Math.sqrt(acres * 0.004047 / Math.PI);

async function findFires(adv) {
  const where = `IncidentTypeCategory='WF' AND IncidentSize>=${FIRE_MIN_ACRES} AND (PercentContained IS NULL OR PercentContained<100) AND FireOutDateTime IS NULL`;
  const q = new URLSearchParams({ where, geometry: fireBox(adv), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects',
    outFields: 'IncidentName,IncidentSize,PercentContained,FireDiscoveryDateTime,POOState,IrwinID', outSR: 4326, f: 'json' });
  const d = await getJSON(`${FIRE_URL}?${q}`);
  if (d.error) throw new Error(d.error.message);
  const stops = located(adv), line = fireLine(adv);
  const list = (d.features || []).map(f => {
    const a = f.attributes, p = { lat: f.geometry.y, lon: f.geometry.x }, edge = fireRadius(a.IncidentSize);
    // The closest stop, and the closest point on the drive (the start and finish count as the drive).
    const s = stops.map(st => ({ name: st.name, km: haversine(p, st.place) })).sort((x, y) => x.km - y.km)[0];
    let road = Math.min(...[adv.origin, adv.finish].filter(Boolean).map(o => haversine(p, o)), Infinity);
    if (line) for (let i = 0; i < line.length - 1; i++) road = Math.min(road, segDist(p, line[i], line[i + 1]).km);
    // Say the stop when it's the closest thing, or near enough to it.
    const byStop = s.km <= road + 3;
    return { name: a.IncidentName, acres: a.IncidentSize, pct: a.PercentContained, found: a.FireDiscoveryDateTime, st: (a.POOState || '').replace(/^US-/, ''),
      id: a.IrwinID, ...p, km: Math.max(0, (byStop ? s.km : road) - edge), near: byStop ? s.name : '' };
  }).filter(f => f.km <= FIRE_NEAR_KM).sort((a, b) => a.km - b.km);
  adv.research.fires = { key: fireKey(adv), at: Date.now(), list };
}

// Look them up when the plan opens, and again once they're 6 hours old.
async function loadFires(adv) {
  const id = adv.id;
  fireBusy[id] = true; delete fireFailed[id];
  try { await findFires(adv); save(); } catch (e) { fireFailed[id] = true; }
  fireBusy[id] = false;
  const r = parseRoute();
  if ((r.view === 'a' || r.view === 'brief') && r.id === id) render();
}

// "Wild River Fire", without doubling up names that already say Fire or Complex.
const fireName = f => { const n = (f.name || 'Unnamed').replace(/\s+/g, ' ').trim().replace(/\b[A-Z]{2,}\b/g, w => w[0] + w.slice(1).toLowerCase()); return /\b(fire|complex)\b/i.test(n) ? n : `${n} Fire`; };
const fireSize = f => `${Math.round(f.acres).toLocaleString()} acres${f.pct != null ? `, ${Math.round(f.pct)}% contained` : ''}`;
const fireWhere = f => f.near ? esc(f.near) : 'your drive';
const fireAway = f => f.km < 1.6 ? 'right by' : `${dist(f.km)} from`;
// A news and closures search for the fire, since the data has no link of its own.
const fireNews = f => `https://www.google.com/search?q=${encodeURIComponent(`${fireName(f)} ${f.st} closures`)}`;

// One alert per nearby fire (the closest three): red within 10 km, otherwise a heads-up. The link goes to news
// rather than the card, so it works in the briefing too.
function fireAlerts(adv) {
  const F = fireData(adv);
  if (!F) return [];
  return F.list.slice(0, 3).map(f => ({ lv: f.km <= FIRE_CLOSE_KM ? 'bad' : 'warn', ic: '🔥',
    t: `The <b>${esc(fireName(f))}</b> (${fireSize(f)}) is ${fireAway(f)} ${fireWhere(f)}. <a href="${fireNews(f)}" target="_blank" rel="noopener">Check closures</a> and smoke before you go.` }));
}

function firesCard(adv) {
  const F = fireData(adv);
  if (!F?.list.length) return '';
  const rows = F.list.map(f => `<div class="li" style="grid-template-columns:44px 1fr"><div class="ic" aria-hidden="true">🔥</div>
    <div class="main"><b>${esc(fireName(f))}</b><span class="small muted">${fireSize(f)}. About ${f.km < 1.6 ? 'right by' : `${dist(f.km)} from`} ${fireWhere(f)}${f.found ? `. Started ${fmtDate(localISO(new Date(f.found)))}` : ''}.</span>
    <span class="row wrap" style="gap:4px"><a class="pill line" href="${fireNews(f)}" target="_blank" rel="noopener">Latest news ↗</a></span></div></div>`).join('');
  return `<section class="card" id="fires">
    <div class="card-head"><h2>🔥 Wildfires nearby</h2>${F.list.some(f => f.km <= FIRE_CLOSE_KM) ? '<span class="pill bad">Close</span>' : ''}</div>
    <div class="list">${rows}</div>
    <p class="note">Active fires within about ${dist(FIRE_NEAR_KM)}, from the US interagency wildfire data, checked ${fmtTime(new Date(F.at).getHours() * 60 + new Date(F.at).getMinutes())}. Distances are rough. For closures and evacuations, see <a href="https://inciweb.wildfire.gov/" target="_blank" rel="noopener">InciWeb ↗</a> and the park or forest's own page.</p>
  </section>`;
}
