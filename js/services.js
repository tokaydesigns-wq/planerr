'use strict';
// Live data. Every source is free and needs no API key:
//   Photon (place search)  · OSRM (drive times)  · Open-Meteo (weather, air quality)
//   Nominatim (hours, websites, food, trails) · OpenStreetMap Overpass (backup, family spots)
//   Wikipedia (photos & descriptions)
//   Supabase (community feed, optional; see config.js)

// Small answer cache for lookups that don't change minute to minute (places, photos, routes), kept in
// localStorage under its own key so a repeat search near the same town skips the network.
// Oldest answers are dropped past 150 entries or ~0.8 MB. Every storage call is wrapped, because
// storage can be full or blocked; if it is, lookups just go to the network as before.
const DAY = 864e5, CACHE_KEY = 'planerr.cache.v1', CACHE_MAX = 150, CACHE_CHARS = 0.8e6;
const cacheTTL = url => {
  if (/open-meteo\.com\/v1\/forecast/.test(url)) return 0;                        // weather: always fresh
  if (/prop=pageviews/.test(url) || /router\.project-osrm\.org/.test(url)) return DAY; // reads and routes: 1 day
  if (/query\.wikidata\.org|wikipedia\.org|nominatim\.openstreetmap\.org|photon\.komoot\.io|open-meteo\.com\/v1\/elevation/.test(url)) return 7 * DAY;
  return 0;
};
let cacheStore = null, cacheSaveTimer = 0;
const inflight = new Map();
function cacheLoad() {
  if (cacheStore) return cacheStore;
  cacheStore = {};
  try { cacheStore = JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch (e) { cacheStore = {}; }
  return cacheStore;
}
function cacheGet(url) {
  const e = cacheLoad()[url];
  if (!e) return undefined;
  if (Date.now() > e.exp) { delete cacheStore[url]; return undefined; }
  try { return JSON.parse(e.v); } catch (err) { return undefined; }
}
function cachePut(url, data, ttl) {
  try {
    const store = cacheLoad(), v = JSON.stringify(data);
    if (v.length > 120000) return;
    store[url] = { exp: Date.now() + ttl, at: Date.now(), v };
    const keys = Object.keys(store).sort((a, b) => store[a].at - store[b].at);
    let chars = keys.reduce((n, k) => n + store[k].v.length, 0);
    while (keys.length > CACHE_MAX || chars > CACHE_CHARS) { const k = keys.shift(); chars -= store[k].v.length; delete store[k]; }
  } catch (e) { return; }
  clearTimeout(cacheSaveTimer);
  cacheSaveTimer = setTimeout(() => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cacheStore)); } catch (e) {
      try { localStorage.removeItem(CACHE_KEY); } catch (err) {}   // full: start over rather than fail
    }
  }, 400);
}

async function getJSON(url, opts) {
  const ttl = opts ? 0 : cacheTTL(url);
  if (!ttl) {
    const r = await fetch(url, opts);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  const hit = cacheGet(url);
  if (hit !== undefined) return hit;
  // The same request made twice at once shares one network call.
  if (!inflight.has(url)) {
    inflight.set(url, fetch(url).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d => { cachePut(url, d, ttl); return d; }).finally(() => inflight.delete(url)));
  }
  return JSON.parse(JSON.stringify(await inflight.get(url)));
}

// The public OpenStreetMap servers get busy, so each one gets a time limit before trying the next.
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
async function overpass(query, perServerMs = 20000) {
  let last;
  for (const url of OVERPASS) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), perServerMs);
    try {
      const d = await getJSON(url, { method: 'POST', body: 'data=' + encodeURIComponent(query), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
      if (d.remark && /runtime error|timed out/i.test(d.remark) && !d.elements?.length) throw new Error(d.remark);
      return d.elements || [];
    } catch (e) { last = e; } finally { clearTimeout(timer); }
  }
  throw last;
}
const elPoint = e => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon });

// Nominatim allows one request a second. Each call takes the next start slot, one second after
// the previous call started (not after it finished), so the queue never goes faster than that.
let nominatimSlot = Promise.resolve();
function nominatim(params, path = 'search') {
  const url = `https://nominatim.openstreetmap.org/${path}?format=jsonv2&` + new URLSearchParams(params);
  // A saved or already-running answer needs no slot in the one-a-second queue.
  const hit = cacheGet(url);
  if (hit !== undefined) return Promise.resolve(hit);
  if (inflight.has(url)) return getJSON(url);
  const start = nominatimSlot;
  nominatimSlot = start.then(() => new Promise(r => setTimeout(r, 1000)));
  return start.then(() => getJSON(url));
}

const foodItem = (id, name, amenity, pt, t) => ({
  id, name, amenity, ...pt,
  cuisine: (t.cuisine || '').toLowerCase().split(/[;,]/).map(s => s.trim()).filter(Boolean),
  hours: t.opening_hours || null, website: t.website || t['contact:website'] || null,
  diet: Object.fromEntries(Object.keys(DIETS).map(d => [d, t['diet:' + d] || null])),
  takeaway: t.takeaway || null, outdoor: t.outdoor_seating || null, dog: t.dog || null,
  ctags: Object.fromEntries(Object.entries(t).filter(([k]) => /^(seasonal|note|description|fixme|(disused|abandoned|was):.*)$/.test(k))),
});

// Restaurants and cafés within about 2.5 km (or `km`) of each point, from Nominatim's category search.
async function nominatimFood(points, kinds = ['restaurant', 'cafe'], km = 2.5) {
  const seen = new Set(), out = [];
  for (const p of points.slice(0, 5)) {
    const dLat = km / 111, dLon = dLat / Math.cos(p.lat * Math.PI / 180);
    const box = [p.lon - dLon, p.lat + dLat, p.lon + dLon, p.lat - dLat].map(n => n.toFixed(5)).join(',');
    for (const q of kinds) {
      let rows = [];
      try { rows = await nominatim({ q, viewbox: box, bounded: 1, limit: 30, extratags: 1 }); } catch (e) { continue; }
      for (const r of rows) {
        const id = (r.osm_type || 'n')[0].toUpperCase() + r.osm_id;
        if (!r.name || seen.has(id) || !/^(restaurant|cafe|fast_food|ice_cream|pub)$/.test(r.type)) continue;
        seen.add(id);
        out.push(foodItem(id, r.name, r.type, { lat: +r.lat, lon: +r.lon }, r.extratags || {}));
      }
    }
  }
  return out;
}

const API = {
  async searchPlaces(q, near) {
    const bias = near ? `&lat=${near.lat}&lon=${near.lon}` : '';
    const d = await getJSON(`https://photon.komoot.io/api/?limit=6&lang=en&q=${encodeURIComponent(q)}${bias}`);
    return d.features.map(f => {
      const p = f.properties, [lon, lat] = f.geometry.coordinates;
      const label = p.name || [p.housenumber, p.street].filter(Boolean).join(' ') || p.city || q;
      const sub = [p.name && p.street ? p.street : null, p.city || p.county, p.state, p.countrycode].filter(Boolean).join(', ');
      return { label, sub, lat, lon, osm: p.osm_type && p.osm_id ? p.osm_type + p.osm_id : null, kind: p.osm_value || '' };
    });
  },

  async reverse(lat, lon) {
    const d = await getJSON(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&lang=en`);
    const p = d.features?.[0]?.properties || {};
    return { label: 'My location', sub: [p.city || p.county, p.state].filter(Boolean).join(', '), lat, lon, osm: null };
  },

  async route(points) {
    if (points.length < 2) return null;
    const c = points.map(p => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
    const d = await getJSON(`https://router.project-osrm.org/route/v1/driving/${c}?overview=simplified&geometries=geojson`);
    const r = d.routes?.[0];
    if (!r) return null;
    return { legs: r.legs.map(l => ({ min: Math.round(l.duration / 60), km: l.distance / 1000 })), line: r.geometry.coordinates };
  },

  async weather(p, date, units) {
    const u = units === 'imperial' ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : '';
    return getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&timezone=auto&start_date=${date}&end_date=${date}`
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset,uv_index_max'
      + '&hourly=temperature_2m,precipitation_probability,weather_code,cape,cloud_cover,wind_gusts_10m' + u);
  },

  // Hourly air quality (US AQI) from Open-Meteo. It forecasts about 4 days ahead; later hours come back empty.
  async air(p, date) {
    return getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${p.lat}&longitude=${p.lon}&timezone=auto&start_date=${date}&end_date=${date}&hourly=us_aqi`);
  },

  // Tags (hours, website, fee, wikipedia…) for places picked from search, looked up by their OSM id.
  // Nominatim first (one quick request); the busy Overpass servers are the backup.
  async details(osmIds) {
    if (!osmIds.length) return {};
    try {
      const rows = await nominatim({ osm_ids: osmIds.slice(0, 50).join(','), extratags: 1 }, 'lookup');
      if (rows.length) return Object.fromEntries(rows.map(r => [(r.osm_type || 'n')[0].toUpperCase() + r.osm_id, { name: r.name, ...(r.extratags || {}) }]));
    } catch (e) {}
    const by = { N: [], W: [], R: [] };
    osmIds.forEach(id => by[id[0]]?.push(id.slice(1)));
    const parts = [['node', by.N], ['way', by.W], ['relation', by.R]].filter(([, ids]) => ids.length).map(([t, ids]) => `${t}(id:${ids.join(',')});`).join('');
    const els = await overpass(`[out:json][timeout:20];(${parts});out tags center;`, 8000);
    return Object.fromEntries(els.map(e => [e.type[0].toUpperCase() + e.id, e.tags || {}]));
  },

  // Nominatim first: it answers in about a second. The Overpass servers are often too busy,
  // so they're only a backup when Nominatim finds nothing (skipped when perServerMs is 0).
  async food(points, perServerMs = 8000, kinds, km) {
    let list = [];
    try { list = await nominatimFood(points, kinds, km); } catch (e) {}
    if (list.length || !perServerMs) return list;
    const parts = points.map(p => `nwr(around:2500,${p.lat.toFixed(5)},${p.lon.toFixed(5)})["amenity"~"^(restaurant|cafe|fast_food|ice_cream|pub)$"]["name"];`).join('');
    const els = await overpass(`[out:json][timeout:25];(${parts});out tags center 120;`, perServerMs);
    return els.map(e => foodItem(e.type[0].toUpperCase() + e.id, e.tags.name, e.tags.amenity, elPoint(e), e.tags)).filter(f => f.lat != null);
  },

  async familySpots(p) {
    const q = `[out:json][timeout:25];(
      nwr(around:12000,${p.lat},${p.lon})["tourism"~"^(zoo|aquarium|theme_park|museum)$"]["name"];
      nwr(around:12000,${p.lat},${p.lon})["leisure"~"^(water_park|miniature_golf)$"]["name"];
      nwr(around:4000,${p.lat},${p.lon})["leisure"="playground"];
    );out tags center 80;`;
    const els = await overpass(q);
    return els.map(e => {
      const t = e.tags, kind = t.tourism && FAMILY_OSM[t.tourism] ? t.tourism : t.leisure;
      return { id: e.type[0].toUpperCase() + e.id, kind, name: t.name || 'Playground', ...elPoint(e), museumKind: t.museum || null, website: t.website || null };
    }).filter(x => x.lat != null && FAMILY_OSM[x.kind]);
  },

  // Real driving minutes from one origin to many places in a single request.
  async driveTable(origin, pts) {
    const c = [origin, ...pts].map(p => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
    const d = await getJSON(`https://router.project-osrm.org/table/v1/driving/${c}?sources=0&annotations=duration,distance`);
    return pts.map((_, i) => {
      const s = d.durations?.[0]?.[i + 1];
      return s == null ? null : { min: Math.round(s / 60), km: (d.distances?.[0]?.[i + 1] ?? 0) / 1000 };
    });
  },

  // One forecast call for many places (Open-Meteo accepts comma-separated coordinates).
  async weatherMany(pts, date, units) {
    const u = units === 'imperial' ? '&temperature_unit=fahrenheit' : '';
    const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${pts.map(p => p.lat.toFixed(3)).join(',')}&longitude=${pts.map(p => p.lon.toFixed(3)).join(',')}`
      + `&timezone=auto&start_date=${date}&end_date=${date}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max${u}`);
    return (Array.isArray(d) ? d : [d]).map(x => x.daily ? { code: x.daily.weather_code[0], hi: x.daily.temperature_2m_max[0], lo: x.daily.temperature_2m_min[0], rain: x.daily.precipitation_probability_max[0] ?? 0 } : null);
  },

  async wikiNearby(p) {
    const d = await getJSON(`https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch&ggscoord=${p.lat}|${p.lon}`
      + '&ggsradius=10000&ggslimit=20&prop=pageimages|extracts|coordinates&piprop=thumbnail&pithumbsize=900&exintro=1&explaintext=1&exsentences=2&exlimit=20');
    return Object.values(d.query?.pages || {}).filter(pg => pg.thumbnail && pg.coordinates).map(pg => ({
      title: pg.title, img: pg.thumbnail.source, text: pg.extract || '', url: `https://en.wikipedia.org/?curid=${pg.pageid}`,
      lat: pg.coordinates[0].lat, lon: pg.coordinates[0].lon,
    }));
  },

  async wikiPage(ref, sentences = 3, needImage = true) {
    const [lang, title] = ref.includes(':') ? [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)] : ['en', ref];
    const d = await getJSON(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&titles=${encodeURIComponent(title)}`
      + `&prop=pageimages|extracts&piprop=thumbnail&pithumbsize=1200&exintro=1&explaintext=1&exsentences=${sentences}`);
    const pg = Object.values(d.query?.pages || {})[0];
    if (!pg || pg.missing !== undefined || (needImage && !pg.thumbnail)) return null;
    return { title: pg.title, img: pg.thumbnail?.source || null, text: pg.extract || '', url: `https://${lang}.wikipedia.org/?curid=${pg.pageid}` };
  },

  // The photos used in a Wikipedia article, skipping maps, logos, icons and diagrams.
  async wikiImages(ref, limit = 14) {
    const [lang, title] = ref.includes(':') ? [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)] : ['en', ref];
    const d = await getJSON(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&titles=${encodeURIComponent(title)}`
      + '&generator=images&gimlimit=50&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1000&iiextmetadatafilter=ImageDescription|Artist|LicenseShortName');
    const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replace(/^(.+?)\s*\1$/, '$1');
    return Object.values(d.query?.pages || {})
      .map(p => ({ name: p.title, info: p.imageinfo?.[0] }))
      .filter(({ name, info }) => info && /jpeg|png/.test(info.mime) && info.width >= 500 && info.height >= 300
        && !/logo|map|icon|flag|seal|locator|diagram|symbol|coat of arms|signature|sign\b|chart|graph|plan\b|location|relief|pictogram|banner|commons-|wikipedia|wiktionary|question/i.test(name))
      .slice(0, limit)
      .map(({ name, info }) => {
        const m = info.extmetadata || {};
        return { img: info.thumburl, caption: strip(m.ImageDescription?.value).slice(0, 140), credit: [strip(m.Artist?.value).slice(0, 60), m.LicenseShortName?.value].filter(Boolean).join(' · '), page: info.descriptionurl };
      });
  },
};

// Pick the best hero photo for a place: its own Wikipedia article, else a nearby article whose title matches.
function pickPhoto(stop, tags, nearby) {
  const words = (stop?.name || '').toLowerCase().split(/\W+/).filter(w => w.length > 3);
  const score = n => words.filter(w => n.title.toLowerCase().includes(w)).length;
  const withDist = nearby.map(n => ({ ...n, d: stop?.place ? haversine(stop.place, n) : 0 }));
  const named = withDist.filter(n => score(n) > 0).sort((a, b) => score(b) - score(a) || a.d - b.d)[0];
  return named || withDist.sort((a, b) => a.d - b.d)[0] || null;
}

// Points along the route to look for food: a third and two-thirds of the way, plus the main stop.
function foodPoints(adv) {
  const pts = [], line = adv.research?.route?.line, main = mainStop(adv)?.place;
  if (line?.length > 4) {
    const half = adv.origin ? Math.floor(line.length / 2) : line.length;
    [Math.floor(half / 3), Math.floor(half * 2 / 3)].forEach(i => { const [lon, lat] = line[i]; pts.push({ lat, lon, label: 'On the way' }); });
  }
  if (main) pts.push({ ...main, label: `Near ${main.label}` });
  return pts.filter((p, i) => pts.findIndex(q => haversine(p, q) < 3) === i);
}

async function updateRoute(adv) {
  const key = routeKey(adv);
  if (adv.research?.route?.key === key) return;
  adv.research = adv.research || {};
  const pts = routePoints(adv);
  if (pts.length < 2) { adv.research.route = null; return; }
  const r = await API.route(pts);
  adv.research.route = r ? { ...r, key, at: Date.now() } : null;
}

// Rain plan B: indoor places (museums, cafés, bowling...) within about 6 km of each outdoor stop, from Nominatim.
// Looked up once per set of outdoor stops and kept in adv.research.rain.
const RAIN_KINDS = { museum: ['Museum', '🏛️'], gallery: ['Art gallery', '🖼️'], aquarium: ['Aquarium', '🐠'], library: ['Library', '📚'],
  cafe: ['Café', '☕'], bowling_alley: ['Bowling', '🎳'], cinema: ['Cinema', '🎬'], climbing: ['Indoor climbing', '🧗'] };
const rainKey = adv => rainStops(adv).slice(0, 2).map(s => s.id + ':' + (+s.place.lat).toFixed(3) + ',' + (+s.place.lon).toFixed(3)).join('|');
async function findRainSpots(adv) {
  const R = adv.research = adv.research || {};
  const key = rainKey(adv), stops = rainStops(adv).slice(0, 2), items = [], seen = new Set(), km = 6;
  for (const s of stops) {
    const p = s.place, dLat = km / 111, dLon = dLat / Math.cos(p.lat * Math.PI / 180);
    const box = [p.lon - dLon, p.lat + dLat, p.lon + dLon, p.lat - dLat].map(n => n.toFixed(5)).join(',');
    for (const [q, kind] of [['museum'], ['aquarium'], ['bowling alley', 'bowling_alley'], ['cinema'], ['library'], ['cafe'], ['climbing gym', 'climbing']]) {
      let rows = [];
      try { rows = await nominatim({ q, viewbox: box, bounded: 1, limit: 12, extratags: 1 }); } catch (e) { continue; }
      for (const r of rows) {
        const id = (r.osm_type || 'n')[0].toUpperCase() + r.osm_id, t = r.extratags || {};
        let k = RAIN_KINDS[r.type] ? r.type : /climb/.test(q) && /sports_centre|climbing/.test(r.type) ? 'climbing' : null;
        if (!r.name || !k || seen.has(id) || t.access === 'private' || t.indoor === 'no') continue;
        if (k === 'climbing' && !/climb|boulder/i.test(r.name + (t.sport || ''))) continue;
        seen.add(id);
        items.push({ id, name: r.name, kind: k, lat: +r.lat, lon: +r.lon, hours: t.opening_hours || null, ctags: Object.fromEntries(Object.entries(t).filter(([x]) => /^(seasonal|note|description|fixme|(disused|abandoned|was):.*)$/.test(x))) });
      }
    }
  }
  R.rain = { key, at: Date.now(), items };
}

// The research pass: run every lookup, keep whatever succeeds, note what failed.
async function research(adv, onStep = () => {}) {
  const R = adv.research = adv.research || {};
  R.errors = {};
  const main = mainStop(adv);
  const anchor = main?.place || located(adv).at(-1)?.place || adv.origin;
  const step = async (name, fn) => {
    onStep(name, 'start');
    try { await fn(); R.checked = { ...(R.checked || {}), [name]: Date.now() }; onStep(name, 'ok'); }
    catch (e) { R.errors[name] = String(e.message || e); onStep(name, 'fail'); }
  };

  await Promise.all([
    step('route', () => updateRoute(adv)),
    step('weather', async () => {
      if (!anchor) return;
      const days = daysUntil(adv.date);
      if (days < 0 || days > 15) { R.weather = { note: days < 0 ? 'past' : 'far', place: anchor.label }; return; }
      R.weather = { ...(await API.weather(anchor, adv.date, state.profile.units)), place: anchor.label, units: state.profile.units };
    }),
    step('air', async () => {
      R.air = null;
      const days = daysUntil(adv.date);
      if (!anchor || days < 0 || days > 4) return;
      const a = await API.air(anchor, adv.date);
      if (a.hourly?.us_aqi?.some(v => v != null)) R.air = { hourly: a.hourly, place: anchor.label };
    }),
    step('photos', async () => {
      if (!anchor) return;
      R.nearby = await API.wikiNearby(anchor);
    }),
  ]);

  // Roads in, elevation and snow for the main destination (see closures.js).
  await step('access', async () => {
    if (!main?.place) { R.access = null; return; }
    const before = located(adv).filter(s => s !== main && adv.stops.indexOf(s) < adv.stops.indexOf(main)).at(-1)?.place || adv.origin;
    R.access = await API.access(before, main.place, adv.date);
  });

  // The other stops get the same check (at most 3, and not food or places right beside the main stop).
  await step('access', async () => {
    R.accessStops = {};
    const others = located(adv).filter(s => s !== main && s.cat !== 'food' && !(main?.place && haversine(s.place, main.place) < 2)).slice(0, 3);
    for (const s of others) {
      const prev = located(adv).filter(o => adv.stops.indexOf(o) < adv.stops.indexOf(s)).at(-1)?.place || adv.origin;
      const acc = await API.access(prev, s.place, adv.date).catch(() => null);
      if (acc) R.accessStops[s.id] = acc;
    }
  });

  // Stops added from ideas, Wikipedia or the community have coordinates but no OpenStreetMap id yet.
  // Match each to the nearest same-named map entry so its hours and website can be checked.
  await Promise.all(adv.stops.filter(s => s.place && !s.place.osm && s.name).map(async s => {
    try {
      const hit = (await API.searchPlaces(s.name, s.place)).find(r => r.osm && haversine(r, s.place) < 3);
      if (hit) s.place.osm = hit.osm;
    } catch (e) {}
  }));

  // Nominatim allows one request a second, so these run one after another.
  await step('hours', async () => {
    const ids = [...new Set(adv.stops.map(s => s.place?.osm).filter(Boolean))];
    R.details = ids.length ? await API.details(ids) : {};
  });
  const ref = main?.place?.osm && R.details?.[main.place.osm]?.wikipedia;
  if (ref) { try { R.photo = await API.wikiPage(ref); } catch (e) {} }
  if (!ref || !R.photo) R.photo = main ? pickPhoto(main, null, R.nearby || []) : (R.nearby || [])[0] || null;

  await step('food', async () => {
    const pts = foodPoints(adv);
    if (!pts.length) { R.food = []; return; }
    // Nothing close by? Look again over a wider area before reporting no food.
    let list = await API.food(pts);
    if (!list.length) list = await API.food(pts, 0, undefined, 9).catch(() => []);
    list.forEach(f => {
      const near = pts.map((p, i) => ({ i, d: haversine(p, f) })).sort((a, b) => a.d - b.d)[0];
      f.near = pts[near.i].label; f.km = near.d;
    });
    R.food = list;
  });
  if (isHikeAdv(adv)) await step('trails', async () => { const s = hikeStop(adv); R.trails = s?.place ? await API.trails(s.place) : []; });
  if (adv.familyMode && anchor) await step('family', async () => { R.family = await API.familySpots(anchor); });
  R.at = Date.now();
  refreshPacking(adv);
}

// ---------- community feed (Supabase REST) ----------
const Community = {
  get ready() { const c = window.PLANERR_CONFIG || {}; return !!(c.supabaseUrl && c.supabaseAnonKey); },
  headers() {
    const k = window.PLANERR_CONFIG.supabaseAnonKey;
    return { apikey: k, Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' };
  },
  async list() {
    if (!this.ready) return [];
    const base = window.PLANERR_CONFIG.supabaseUrl.replace(/\/$/, '');
    return getJSON(`${base}/rest/v1/adventures?select=*&order=created_at.desc&limit=100`, { headers: this.headers() });
  },
  async share(row) {
    const base = window.PLANERR_CONFIG.supabaseUrl.replace(/\/$/, '');
    const r = await fetch(`${base}/rest/v1/adventures`, { method: 'POST', headers: { ...this.headers(), Prefer: 'return=representation' }, body: JSON.stringify(row) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json())[0];
  },
  // One report per phone per post (a repeat comes back as 409, which is fine).
  // The database hides a post once 3 different phones have reported it.
  async report(id) {
    const base = window.PLANERR_CONFIG.supabaseUrl.replace(/\/$/, '');
    state.reporterId = state.reporterId || uid(); save();
    const r = await fetch(`${base}/rest/v1/adventure_reports`, { method: 'POST', headers: { ...this.headers(), Prefer: 'return=minimal' }, body: JSON.stringify({ adventure_id: id, reporter: state.reporterId }) });
    if (!r.ok && r.status !== 409) throw new Error(`HTTP ${r.status}`);
  },
  // Anonymous visitor count: one row per phone per day (see "Visitor count" in supabase.sql).
  // The id is random and separate from the reporting id, so visits can't be tied to reports.
  // Skipped when turned off on the You screen, when testing on this computer, and after today's visit is sent.
  async visit() {
    const today = todayStr(), local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if (!this.ready || local || state.profile.countVisits === false || state.visitDay === today) return;
    state.visitorId = state.visitorId || uid() + uid(); state.visitDay = today; save();
    const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const base = window.PLANERR_CONFIG.supabaseUrl.replace(/\/$/, '');
    try {
      await fetch(`${base}/rest/v1/visits`, { method: 'POST', headers: { ...this.headers(), Prefer: 'return=minimal' }, body: JSON.stringify({ device: state.visitorId, day: today, installed }) });
    } catch (e) { /* offline: try again tomorrow */ }
  },
  // Feedback from the You screen. Phones can add messages but nobody can read them through the app;
  // only the owner can, in the Supabase dashboard (see "Feedback" in supabase.sql).
  async feedback(message, contact) {
    const base = window.PLANERR_CONFIG.supabaseUrl.replace(/\/$/, '');
    const r = await fetch(`${base}/rest/v1/feedback`, { method: 'POST', headers: { ...this.headers(), Prefer: 'return=minimal' }, body: JSON.stringify({ message, contact: contact || null }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  },
};
window.addEventListener('load', () => setTimeout(() => Community.visit(), 3000));

// Built-in examples so Explore isn't empty before anyone shares. Marked as examples in the UI.
const EXAMPLE_COMMUNITY = [
  { id: 'ex1', example: true, author: 'Planerr', title: 'Yosemite Valley in a day', type: 'hike', region: 'Yosemite National Park, CA', rating: 5, budget: 220,
    review: 'Long drive but worth it. Get through the gate before 8 AM. The Mist Trail to Vernal Fall is steep and wet, so wear shoes with grip.',
    stops: [{ name: 'Tunnel View', kind: 'sight', tip: 'Best light in the morning.' }, { name: 'Mist Trail to Vernal Fall', kind: 'hike', tip: 'Bring a rain shell for the spray.' }, { name: 'Yosemite Valley Lodge food court', kind: 'food', tip: 'Quick and close to the trailhead shuttle.' }], family_ages: [] },
  { id: 'ex2', example: true, author: 'Planerr', title: 'Monterey Bay family day', type: 'beach', region: 'Monterey, CA', rating: 5, budget: 260,
    review: 'The aquarium was a hit with both kids. We did the touch pools first before the crowds.',
    stops: [{ name: 'Monterey Bay Aquarium', kind: 'fun', tip: 'Buy timed tickets online. Weekends sell out.' }, { name: "Fisherman's Wharf", kind: 'food', tip: 'Clam chowder samples everywhere.' }, { name: 'Dennis the Menace Park', kind: 'sight', tip: 'A huge playground, perfect after lunch.' }], family_ages: [4, 9] },
  { id: 'ex3', example: true, author: 'Planerr', title: 'Hudson Valley art & apples', type: 'museum', region: 'Beacon, NY', rating: 4, budget: 140,
    review: 'Dia Beacon is enormous, so give it two hours. We picked apples on the way home in late September.',
    stops: [{ name: 'Dia Beacon', kind: 'sight', tip: 'Free for kids. Closed Tuesdays and Wednesdays.' }, { name: 'Main Street Beacon', kind: 'food', tip: 'Lots of cafés and bakeries.' }, { name: 'Fishkill Farms', kind: 'shop', tip: 'Pick-your-own apples in the fall.' }], family_ages: [] },
  { id: 'ex4', example: true, author: 'Planerr', title: 'Austin swim & tacos', type: 'lake', region: 'Austin, TX', rating: 4, budget: 90,
    review: "Barton Springs is 68° all year, so it's refreshing in August. Reserve a swim slot on hot weekends.",
    stops: [{ name: 'Barton Springs Pool', kind: 'water', tip: 'Go early on weekends.' }, { name: 'South Congress Avenue', kind: 'shop', tip: 'Fun shops and murals.' }, { name: 'Taco trucks on East 6th', kind: 'food', tip: 'Cash helps at some trucks.' }], family_ages: [] },
];
