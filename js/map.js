// ---------- Your adventure map: a pin and the drive for every finished trip, on the You screen ----------
// Built from OpenStreetMap's free map tiles, with no key and no library. The tiles are plain 256px images
// laid side by side around the middle of the card, zoomed so every pin and route fits. Each trip's drive
// (saved from OSRM when it was planned) is drawn as a line under the pins. Tapping a pin opens that trip.
// Offline, the tiles don't load but the lines and pins still show.

const TILE = 256, MAP_H = 240;
// Web Mercator: where a point sits, in pixels, on the whole world map at zoom z.
const mercX = (lon, z) => (lon + 180) / 360 * TILE * 2 ** z;
const mercY = (lat, z) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * TILE * 2 ** z; };

// One pin per finished trip, at its main stop.
const tripPins = done => done.map(a => { const p = mainStop(a)?.place; return p ? { a, lat: p.lat, lon: p.lon } : null; }).filter(Boolean);

// A trip's saved drive as [lon, lat] points, only when it still matches the trip's stops (no new lookups).
// Thinned to about 120 points: plenty for a line a couple of hundred pixels long.
function tripLine(a) {
  const r = a.research?.route;
  if (!r?.line?.length || r.key !== routeKey(a)) return null;
  const step = Math.ceil(r.line.length / 120);
  return r.line.filter((_, i) => i % step === 0 || i === r.line.length - 1);
}

// Where most trips leave from (rounded to about 1 km), for a small home dot. Null unless at least half share it.
function mapHome(done) {
  const counts = {};
  done.forEach(a => { if (a.origin) { const k = `${(+a.origin.lat).toFixed(2)},${(+a.origin.lon).toFixed(2)}`; (counts[k] = counts[k] || { n: 0, p: a.origin }).n++; } });
  const best = Object.values(counts).sort((x, y) => y.n - x.n)[0];
  return best && best.n * 2 >= done.length ? { lat: +best.p.lat, lon: +best.p.lon } : null;
}

// The closest zoom that fits every point (pins, routes, home) in about 264 × 190 px (a phone-width card, with room for the pins).
function fitZoom(pts) {
  for (let z = 11; z > 2; z--) {
    const xs = pts.map(p => mercX(p.lon, z)), ys = pts.map(p => mercY(p.lat, z));
    if (Math.max(...xs) - Math.min(...xs) <= 264 && Math.max(...ys) - Math.min(...ys) <= 190) return z;
  }
  return 2;
}

// SVG points for one route, skipping points under 2 px from the last one kept so the markup stays small.
function routePath(line, z, ox, oy) {
  const out = [];
  let px = null, py = null;
  line.forEach(([lon, lat], i) => {
    const x = mercX(lon, z) - ox, y = mercY(lat, z) - oy;
    if (px !== null && i < line.length - 1 && Math.hypot(x - px, y - py) < 2) return;
    out.push(`${x.toFixed(1)},${y.toFixed(1)}`); px = x; py = y;
  });
  return out.join(' ');
}

function adventureMap(done) {
  const pins = tripPins(done);
  if (!pins.length) return `<section class="card"><h2>Your adventure map</h2>
    <p class="small muted">Every trip you finish gets a pin here. Rate your first adventure to start the map.</p></section>`;
  const lines = done.map(tripLine).filter(Boolean), home = mapHome(done);
  const all = [...pins, ...lines.flat().map(([lon, lat]) => ({ lon, lat })), ...(home ? [home] : [])];
  const z = fitZoom(all), n = 2 ** z;
  const xs = pins.map(p => mercX(p.lon, z)), ys = pins.map(p => mercY(p.lat, z));
  const axs = all.map(p => mercX(p.lon, z)), ays = all.map(p => mercY(p.lat, z));
  const cx = (Math.max(...axs) + Math.min(...axs)) / 2, cy = (Math.max(...ays) + Math.min(...ays)) / 2;
  // The route layer is 640 px wide, centred like the tiles, so (ox, oy) is its top-left corner on the world map.
  const ox = cx - 320, oy = cy - MAP_H / 2;
  const paths = lines.map(l => routePath(l, z, ox, oy));
  const homeDot = home ? `<circle class="r-home" cx="${(mercX(home.lon, z) - ox).toFixed(1)}" cy="${(mercY(home.lat, z) - oy).toFixed(1)}" r="5"/>` : '';
  const routes = paths.length || homeDot ? `<svg class="adv-map-routes" viewBox="0 0 640 ${MAP_H}" width="640" height="${MAP_H}" aria-hidden="true">
        ${paths.map(d => `<polyline class="r-halo" points="${d}"/>`).join('')}${paths.map(d => `<polyline class="r-line" points="${d}"/>`).join('')}${homeDot}
      </svg>` : '';
  // Tiles reach 320 px either side of the middle, enough for the widest card (the app is 600 px at most).
  const tiles = [];
  for (let tx = Math.floor((cx - 320) / TILE); tx <= Math.floor((cx + 320) / TILE); tx++)
    for (let ty = Math.floor((cy - MAP_H / 2) / TILE); ty <= Math.floor((cy + MAP_H / 2) / TILE); ty++) {
      if (ty < 0 || ty >= n) continue;
      tiles.push(`<img src="https://tile.openstreetmap.org/${z}/${((tx % n) + n) % n}/${ty}.png" alt="" loading="lazy" style="left:calc(50% + ${Math.round(tx * TILE - cx)}px);top:${Math.round(ty * TILE - cy + MAP_H / 2)}px">`);
    }
  const places = new Set(done.flatMap(a => located(a).map(s => (s.place.label || s.name).toLowerCase()))).size;
  return `<section class="card">
    <div class="card-head"><h2>Your adventure map</h2><span class="muted small">${pins.length} trip${pins.length === 1 ? '' : 's'}</span></div>
    <div class="adv-map" style="height:${MAP_H}px">
      <div class="adv-map-tiles" aria-hidden="true">${tiles.join('')}</div>
      ${routes}
      ${pins.map((p, i) => `<a class="map-pin" href="#/a/${p.a.id}" style="left:calc(50% + ${Math.round(xs[i] - cx)}px);top:${Math.round(ys[i] - cy + MAP_H / 2)}px" aria-label="${esc(p.a.title)}, ${fmtDate(p.a.date, { month: 'short', day: 'numeric', year: 'numeric' })}" title="${esc(p.a.title)}">${TYPES[p.a.type]?.e || '📍'}</a>`).join('')}
      <a class="adv-map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
    </div>
    <p class="small muted">${places} place${places === 1 ? '' : 's'} visited.${lines.length ? ' Lines show the drive.' : ''}${home ? ' The dot is home.' : ''} Tap a pin to open that trip.</p>
  </section>`;
}
