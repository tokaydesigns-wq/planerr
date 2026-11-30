// ---------- Your adventure map: a pin for every finished trip, on the You screen ----------
// Built from OpenStreetMap's free map tiles, with no key and no library. The tiles are plain 256px images
// laid side by side around the middle of the card, zoomed so every pin fits. Tapping a pin opens that trip.
// Offline, the tiles don't load but the pins still show.

const TILE = 256, MAP_H = 240;
// Web Mercator: where a point sits, in pixels, on the whole world map at zoom z.
const mercX = (lon, z) => (lon + 180) / 360 * TILE * 2 ** z;
const mercY = (lat, z) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * TILE * 2 ** z; };

// One pin per finished trip, at its main stop.
const tripPins = done => done.map(a => { const p = mainStop(a)?.place; return p ? { a, lat: p.lat, lon: p.lon } : null; }).filter(Boolean);

// The closest zoom that fits every pin in about 280 × 190 px (a phone-width card, with room for the pins).
function fitZoom(pins) {
  for (let z = 11; z > 2; z--) {
    const xs = pins.map(p => mercX(p.lon, z)), ys = pins.map(p => mercY(p.lat, z));
    if (Math.max(...xs) - Math.min(...xs) <= 280 && Math.max(...ys) - Math.min(...ys) <= 190) return z;
  }
  return 2;
}

function adventureMap(done) {
  const pins = tripPins(done);
  if (!pins.length) return `<section class="card"><h2>Your adventure map</h2>
    <p class="small muted">Every trip you finish gets a pin here. Rate your first adventure to start the map.</p></section>`;
  const z = fitZoom(pins), n = 2 ** z;
  const xs = pins.map(p => mercX(p.lon, z)), ys = pins.map(p => mercY(p.lat, z));
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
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
      ${pins.map((p, i) => `<a class="map-pin" href="#/a/${p.a.id}" style="left:calc(50% + ${Math.round(xs[i] - cx)}px);top:${Math.round(ys[i] - cy + MAP_H / 2)}px" aria-label="${esc(p.a.title)}, ${fmtDate(p.a.date, { month: 'short', day: 'numeric', year: 'numeric' })}" title="${esc(p.a.title)}">${TYPES[p.a.type]?.e || '📍'}</a>`).join('')}
      <a class="adv-map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
    </div>
    <p class="small muted">${places} place${places === 1 ? '' : 's'} visited. Tap a pin to open that trip.</p>
  </section>`;
}
