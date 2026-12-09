'use strict';
// ---------- Wildlife you might see ----------
// For outdoor stops: the animals and flowers people have spotted near the main stop (and one more outdoor stop
// if it's a few km away) in the trip's month in past years, from iNaturalist's research-grade sightings. Looked up
// once the first time the plan is opened, kept in adv.research.wildlife. With family mode on it becomes a
// scavenger hunt: the kids tick off what they find, saved on the adventure in adv.hunt (taxon ids).

const WILD_KM = 5;        // How far around a stop to count sightings.
const WILD_SHOW = 8;      // Species on the card.
const WILD_APART_KM = 3;  // A second stop only gets its own lookup if it's at least this far from the first.
// At most this many from each group, so a coast full of gulls and ducks still shows the sea stars and seals.
const WILD_CAP = { Aves: 3, Plantae: 3, Insecta: 2, Mammalia: 3 };
const WILD_CAP_OTHER = 2;
const WILD_GROUPS = 'Aves,Mammalia,Reptilia,Amphibia,Insecta,Plantae,Mollusca,Animalia,Arachnida,Actinopterygii';
// A picture for species whose photo we can't show (no photo, or the photographer kept all rights).
const WILD_ICON = { Aves: '🐦', Mammalia: '🐾', Plantae: '🌸', Insecta: '🦋', Reptilia: '🦎', Amphibia: '🐸', Mollusca: '🐌', Actinopterygii: '🐟', Arachnida: '🕷️', Animalia: '🐚' };
const wildBusy = {}, wildFailed = {};

// Outdoor stops worth looking around, main stop first, at most two. Museums and the like are left out (rainStops
// already does that), and so is the main stop of a museum or theme-park day.
function wildStops(adv) {
  const main = mainStop(adv);
  const list = rainStops(adv).filter(s => !(s === main && ['museum', 'themepark'].includes(adv.type)))
    .sort((a, b) => (b === main) - (a === main));
  return list.filter((s, i) => i === 0 || (i < 5 && haversine(s.place, list[0].place) >= WILD_APART_KM)).slice(0, 2);
}
const wildMonth = adv => +adv.date.slice(5, 7);
const wildKey = adv => wildMonth(adv) + '|' + wildStops(adv).map(s => `${s.place.lat.toFixed(3)},${s.place.lon.toFixed(3)}`).join(';');
const needsWild = adv => wildStops(adv).length > 0;
// The saved list when it matches the plan's month and stops. Otherwise null.
const wildData = adv => { const W = adv.research?.wildlife; return needsWild(adv) && W?.key === wildKey(adv) ? W : null; };
const hasWild = adv => !!wildData(adv)?.list.length;

// Common names come in mixed case ("fireweed", "Steller's Jay"): start each with a capital.
const wildName = n => n.charAt(0).toUpperCase() + n.slice(1);

// Species counts around one spot, in the trip's month across all past years.
async function wildAt(p, month) {
  const r = await getJSON('https://api.inaturalist.org/v1/observations/species_counts?' + `lat=${p.lat.toFixed(4)}&lng=${p.lon.toFixed(4)}&radius=${WILD_KM}`
    + `&month=${month}&quality_grade=research&iconic_taxa=${WILD_GROUPS}&per_page=40&locale=en`);
  return r.results || [];
}

async function findWild(adv) {
  const stops = wildStops(adv), seen = {};
  for (const s of stops) {
    for (const r of await wildAt(s.place, wildMonth(adv))) {
      const t = r.taxon;
      if (!t || t.name === 'Homo sapiens') continue;
      if (seen[t.id]) { seen[t.id].n += r.count; continue; }
      const ph = t.default_photo;
      // Photos the photographer shares under a Creative Commons license only, with their credit.
      const open = ph?.square_url && ph.license_code;
      seen[t.id] = { id: t.id, name: wildName(t.preferred_common_name || t.name), sci: t.name, group: t.iconic_taxon_name, n: r.count,
        img: open ? ph.square_url : null, credit: open ? ph.attribution : null };
    }
  }
  // Most-seen first, with a cap on each group so one kind doesn't fill the card.
  const per = {}, list = [];
  for (const x of Object.values(seen).sort((a, b) => b.n - a.n)) {
    const cap = WILD_CAP[x.group] ?? WILD_CAP_OTHER;
    if ((per[x.group] || 0) >= cap) continue;
    per[x.group] = (per[x.group] || 0) + 1;
    list.push(x);
    if (list.length >= WILD_SHOW) break;
  }
  adv.research.wildlife = { key: wildKey(adv), at: Date.now(), near: stops.map(s => s.name), list };
}

// Look it up the first time the plan is opened (and again if its month or stops change).
async function loadWild(adv) {
  const id = adv.id;
  wildBusy[id] = true; delete wildFailed[id];
  try { await findWild(adv); save(); } catch (e) { wildFailed[id] = true; }
  wildBusy[id] = false;
  const r = parseRoute();
  if ((r.view === 'a' || r.view === 'live') && r.id === id) render();
}
const wildDue = adv => needsWild(adv) && adv.research?.wildlife?.key !== wildKey(adv) && !wildBusy[adv.id] && !wildFailed[adv.id];

const wildFound = adv => Array.isArray(adv.hunt) ? adv.hunt : [];
const wildPic = x => x.img
  ? `<img src="${esc(x.img)}" alt="" loading="lazy" width="48" height="48">`
  : `<span aria-hidden="true">${WILD_ICON[x.group] || '🐾'}</span>`;

// The card on the plan page, and (family mode only) the scavenger hunt on the trip-day screen.
function wildCard(adv, onLive) {
  const hunt = !!adv.familyMode;
  if (onLive && !hunt) return '';
  if (!needsWild(adv)) return '';
  const W = wildData(adv), head = hunt ? '<h2>🔎 Wildlife scavenger hunt</h2>' : '<h2>🦌 Wildlife you might see</h2>';
  if (!W) {
    if (onLive) return '';
    return `<section class="card" id="wildlife">${head}<p class="muted">${wildFailed[adv.id] ? 'Couldn’t look up wildlife right now. Try Refresh research below.' : 'Looking up what’s been spotted nearby…'}</p></section>`;
  }
  if (!W.list.length) return onLive ? '' : `<section class="card" id="wildlife">${head}<p class="muted">No wildlife sightings logged near ${esc(W.near[0])} yet. Be the first to spot something!</p></section>`;
  const found = new Set(wildFound(adv)), got = W.list.filter(x => found.has(x.id)).length;
  const month = new Date(2000, wildMonth(adv) - 1, 1).toLocaleDateString(undefined, { month: 'long' });
  const seen = x => `Seen ${x.n} time${x.n === 1 ? '' : 's'} nearby`;
  const items = W.list.map(x => hunt
    ? `<label class="wild-item hunt ${found.has(x.id) ? 'got' : ''}"><input type="checkbox" data-hunt="${x.id}" ${found.has(x.id) ? 'checked' : ''}>
        <span class="wild-pic">${wildPic(x)}</span><span class="main"><b>${esc(x.name)}</b><small>${seen(x)}</small></span></label>`
    : `<a class="wild-item" href="https://www.inaturalist.org/taxa/${x.id}" target="_blank" rel="noopener">
        <span class="wild-pic">${wildPic(x)}</span><span class="main"><b>${esc(x.name)}</b><small>${seen(x)}</small></span></a>`).join('');
  const credits = W.list.filter(x => x.credit).map(x => `${esc(x.name)}: ${esc(x.credit)}`);
  const score = got === W.list.length ? `You found them all! 🎉` : `Found ${got} of ${W.list.length}!`;
  return `<section class="card" id="wildlife">
    ${head}
    ${hunt ? `<p class="row wrap" style="gap:6px"><span class="pill ${got ? 'good' : 'line'}">${score}</span><span class="small muted">Tick off each one you spot.</span></p>` : ''}
    <p class="small muted">Spotted near ${W.near.map(esc).join(' and ')} in ${month} in past years.</p>
    <div class="wild-grid${hunt ? ' one' : ''}">${items}</div>
    <p class="note">Give wildlife space and enjoy them from a distance. Photos and sightings from <a href="https://www.inaturalist.org" target="_blank" rel="noopener">iNaturalist</a>.</p>
    ${credits.length ? `<details class="note wild-credits"><summary>Photo credits</summary>${credits.join('<br>')}</details>` : ''}
  </section>`;
}

// Ticking a species saves straight away.
document.addEventListener('change', e => {
  const t = e.target;
  if (!t.matches('[data-hunt]')) return;
  const adv = advById(parseRoute().id); if (!adv) return;
  const id = +t.dataset.hunt, list = wildFound(adv).filter(x => x !== id);
  if (t.checked) list.push(id);
  adv.hunt = list;
  save(); rerenderKeep();
});
