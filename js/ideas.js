'use strict';
// Trip ideas: find real, notable places within the drive time you want, check the actual drive,
// the weather and food you'd like there, then build three different day plans.

// Where each kind of day comes from: Wikidata place types ("instance of"). Results are ranked by
// how many Wikipedia languages cover the place, which keeps ideas to well-known spots.
const WD_TYPES = {
  hike:      ['Q8502', 'Q34038', 'Q2143825', 'Q150784'],          // mountain, waterfall, hiking trail, canyon
  beach:     ['Q40080'],                                           // beach
  lake:      ['Q23397', 'Q131681'],                                // lake, reservoir
  park:      ['Q46169', 'Q1761072', 'Q179049', 'Q893775', 'Q167346', // national/state park, nature reserve, national monument, botanical garden
              'Q34918903', 'Q1377575', 'Q272231'],                  // US national park, wildlife refuge, arboretum
  city:      ['Q1093829', 'Q15127012', 'Q3957', 'Q515'],           // US city/town, town, city
  themepark: ['Q194195', 'Q2416723', 'Q740326'],                   // amusement park, theme park, water park
  museum:    ['Q33506', 'Q207694', 'Q588140', 'Q43501', 'Q2281788', 'Q756102'], // museums, zoo, aquarium, open-air museum
  food:      ['Q15127012', 'Q3957', 'Q1093829'],                   // towns to eat your way through
  roadtrip:  ['Q6017969', 'Q893775', 'Q150784', 'Q39715'],         // scenic viewpoint, national monument, canyon, lighthouse
  snow:      ['Q130003'],                                          // ski resort
};
// Some places are filed under a narrower type, like "Wisconsin state park". These parent types also
// match anything one level below them. (A general sub-type search is too slow for Wikidata.)
const WD_PARENTS = {
  park: ['Q16023747', 'Q1377575'],                                 // state park of the United States, wildlife refuge
  museum: ['Q33506'],                                              // museum (history, natural history, historic house…)
};
// Nearby Wikipedia articles that make good extra stops, and ones that don't (events, schools, suburbs…).
const SIGHT_OK = /park|trail|museum|lake|falls|waterfall|peak|mountain|historic|monument|garden|reservoir|canyon|beach|bridge|observatory|zoo|gallery|lighthouse|church|cathedral|mission|fort\b|castle|pier|wildlife|refuge|preserve|reserve|arboretum|winery|brewery|market|theat|landmark|tower|cave|springs|overlook|viewpoint|plaza|square|memorial|ranch|farm|mill|railroad|railway|depot|sculpture|aquarium|amphitheat|dam\b|rock|butte|mesa|arch/i;
const SIGHT_BAD = /massacre|shooting|murder|disaster|crash|killed|bombing|riot|attack|school|college|university|census-designated|unincorporated|neighborhood|neighbourhood|subdivision|cemetery|airport|interchange|station\b|highway|interstate|\broute\b|hospital|prison|correctional|company|corporation|church of jesus|election|district\b|county\b/i;
// Sights that usually charge admission or sell tours.
const PAID_SIGHT = /museum|\bmine\b|gold mine|tour|zoo|aquarium|cave|cavern|railroad|railway|observatory|gallery|theat|castle|winery|brewery|amusement|gondola|tram\b|planetarium|wildlife park/i;
const goodSight = n => !SIGHT_BAD.test(n.title + ' ' + n.text.slice(0, 160)) && SIGHT_OK.test(n.title + ' ' + n.text.slice(0, 160));
const IDEA_DUR = { hike: 180, beach: 180, lake: 150, park: 150, city: 120, themepark: 360, museum: 150, food: 60, roadtrip: 60, snow: 300 };
const IDEA_COST = { hike: 5, beach: 5, lake: 5, park: 10, city: 0, themepark: 90, museum: 25, food: 0, roadtrip: 0, snow: 110 };
const IDEA_PRICE = {
  hike: 'Parking or trailhead fee', beach: 'Parking', lake: 'Day-use or parking fee', park: 'Entry or parking',
  city: 'Free to wander. You only pay for what you buy', themepark: 'Day ticket (check the official site for today’s price)', museum: 'Admission',
  food: 'Free to wander. Food is priced below', roadtrip: 'Free', snow: 'Lift ticket',
};
const IDEA_TITLE = {
  hike: n => `Hike ${n}`, beach: n => `Beach day at ${n}`, lake: n => `Lake day at ${n}`, park: n => `${n} nature day`,
  city: n => `Explore ${n}`, themepark: n => `Thrills at ${n}`, museum: n => `${n} & around`, food: n => `Food crawl in ${n}`,
  roadtrip: n => `Road trip to ${n}`, snow: n => `Snow day at ${n}`,
};
const OUTDOOR_TYPES = new Set(['hike', 'beach', 'lake', 'park', 'roadtrip']);
const LIKE_CUISINES = ['pizza', 'mexican', 'italian', 'burger', 'japanese', 'thai', 'chinese', 'indian', 'korean', 'vietnamese', 'seafood', 'bbq', 'mediterranean', 'american', 'vegetarian', 'bakery', 'coffee_shop', 'ice_cream'];
// Fuel for a distance, estimated at 27 mpg and $3.60 a gallon, or charging in electric car mode.
const fuelCost = km => electric() ? chargeCost(km) : km * 0.621 / 27 * 3.6;
const DRIVE_STEPS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240];

function ideaPrefs() {
  if (!state.ideaPrefs) {
    state.ideaPrefs = {
      origin: state.adventures.find(a => a.origin && !a.example)?.origin || null,
      maxDrive: 90, date: nextSaturday(), start: '08:00', end: '19:00',
      types: ['hike', 'beach', 'city'], budget: 150, people: 2, familyMode: false,
    };
  }
  if (state.ideaPrefs.fresh == null) state.ideaPrefs.fresh = false;
  if (state.ideaPrefs.dog == null) state.ideaPrefs.dog = false;
  if (state.ideaPrefs.weekend == null) { state.ideaPrefs.weekend = false; state.ideaPrefs.stay = 'any'; }
  if (state.ideaPrefs.date < todayStr()) state.ideaPrefs.date = nextSaturday();
  return state.ideaPrefs;
}

const STEP_LABELS = {
  places: p => `Finding places within ${fmtDur(p.maxDrive)} of ${p.origin.label}`,
  drive: () => 'Checking real drive times',
  weather: () => 'Checking the weather that day',
  access: () => 'Checking road closures and snow',
  stay: () => 'Finding day 2 and a place to stay',
  food: () => 'Finding food you’ll like',
  photos: () => 'Getting photos and sights nearby',
  fill: () => 'Finding a park to fill your free time',
};

const reachKm = inp => Math.min(260, inp.maxDrive * 1.05);

async function wdPlaces(origin, km, type) {
  const parents = WD_PARENTS[type]
    ? `UNION { VALUES ?p { ${WD_PARENTS[type].map(x => 'wd:' + x).join(' ')} } ?item wdt:P31 ?t . ?t wdt:P279 ?p . }` : '';
  const q = `SELECT DISTINCT ?item ?itemLabel ?coord ?image ?links ?article WHERE {
    SERVICE wikibase:around { ?item wdt:P625 ?coord. bd:serviceParam wikibase:center "Point(${origin.lon.toFixed(4)} ${origin.lat.toFixed(4)})"^^geo:wktLiteral. bd:serviceParam wikibase:radius "${Math.round(km)}". }
    { VALUES ?t { ${WD_TYPES[type].map(x => 'wd:' + x).join(' ')} } ?item wdt:P31 ?t . } ${parents}
    ?item wikibase:sitelinks ?links .
    OPTIONAL { ?item wdt:P18 ?image }
    OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
  } ORDER BY DESC(?links) LIMIT 60`;
  const d = await getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q));
  const seen = new Set();
  return d.results.bindings.flatMap(b => {
    const id = 'wd:' + b.item.value.split('/').pop(), m = b.coord.value.match(/Point\(([-\d.]+) ([-\d.]+)\)/), name = b.itemLabel?.value;
    if (seen.has(id) || !m || !name || /^Q\d+$/.test(name)) return [];
    seen.add(id);
    const pt = { lat: +m[2], lon: +m[1] };
    return [{
      id, name, ...pt, type, links: +b.links.value, crow: haversine(origin, pt),
      image: b.image ? b.image.value.replace(/^http:/, 'https:') + '?width=1000' : null,
      wiki: b.article ? 'en:' + decodeURIComponent(b.article.value.split('/wiki/')[1]).replace(/_/g, ' ') : null,
    }];
  });
}

// Wikidata allows a few queries at once, so the kinds of day are fetched in small batches.
async function findCandidates(inp) {
  const out = [], km = reachKm(inp);
  let failures = 0;
  for (let i = 0; i < inp.types.length; i += 4) {
    const batch = await Promise.all(inp.types.slice(i, i + 4).map(t => wdPlaces(inp.origin, km, t).catch(() => { failures++; return []; })));
    batch.forEach(list => out.push(...list));
  }
  if (!out.length && failures) throw new Error('places');
  const seen = new Set();
  return out.filter(c => !seen.has(c.id) && seen.add(c.id));
}

// How many people read each place's English Wikipedia page in the last 30 days. It tells famous spots
// from tiny ones far better than Wikidata's language count, which is 1–5 for most local places.
// No English article counts as 0 reads. If Wikipedia can't be reached, ranking falls back to the language count.
async function addViews(cands) {
  const need = cands.filter(c => c.views === undefined);
  const titles = [...new Set(need.filter(c => c.wiki?.startsWith('en:')).map(c => c.wiki.slice(3)))], views = {};
  try {
    await Promise.all(Array.from({ length: Math.ceil(titles.length / 50) }, (_, k) => titles.slice(k * 50, k * 50 + 50)).map(async part => {
      // Wikipedia sends the counts a few pages at a time, so keep asking until it's done.
      let cont = '';
      for (let i = 0; i < 10; i++) {
        const d = await getJSON('https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*&prop=pageviews&pvipdays=30&titles='
          + encodeURIComponent(part.join('|')) + cont);
        const asked = Object.fromEntries((d.query?.normalized || []).map(n => [n.to, n.from]));
        (d.query?.pages || []).forEach(pg => { if (pg.pageviews) views[asked[pg.title] || pg.title] = Object.values(pg.pageviews).reduce((a, v) => a + (v || 0), 0); });
        if (!d.continue) break;
        cont = '&' + new URLSearchParams(d.continue);
      }
    }));
  } catch (e) { return; }
  need.forEach(c => { c.views = views[c.wiki?.slice(3)] || 0; });
}
// How well known a place is: Wikipedia reads when we have them, otherwise the language count.
const fame = c => c.views !== undefined ? Math.log10(c.views + 1) * 0.25 : Math.log10(c.links + 1) * 0.3;

// Shortlist ~12 places spread across the chosen kinds of day, favoring well-known ones a comfortable distance out.
// Elevation for every candidate (100 per Open-Meteo call), so snowed-in peaks drop out before shortlisting.
async function addElevations(cands) {
  const need = cands.filter(c => c.elev === undefined).slice(0, 400);
  await Promise.all(Array.from({ length: Math.ceil(need.length / 100) }, (_, k) => need.slice(k * 100, k * 100 + 100)).map(async part => {
    try {
      const el = await getJSON(`https://api.open-meteo.com/v1/elevation?latitude=${part.map(c => c.lat.toFixed(4)).join(',')}&longitude=${part.map(c => c.lon.toFixed(4)).join(',')}`);
      part.forEach((c, i) => { c.elev = el.elevation?.[i] ?? null; });
    } catch (e) { part.forEach(c => { c.elev = null; }); }
  }));
}

// Places from finished adventures (the sample ones don't count): names and spots to leave out when "somewhere new" is on.
function visitedPlaces() {
  const out = [];
  state.adventures.filter(a => a.status === 'done' && !a.example).forEach(a => a.stops.forEach(s => { if (s.place) out.push({ name: (s.place.label || s.name || '').toLowerCase(), lat: s.place.lat, lon: s.place.lon }); }));
  return out;
}
const beenThere = (c, seen) => seen.some(v => (v.name && v.name === c.name.toLowerCase()) || (v.lat != null && haversine(v, c) < 1));

function shortlist(cands, inp, exclude) {
  const seen = inp.fresh ? visitedPlaces() : [];
  const R = reachKm(inp), minKm = Math.max(6, R * 0.1);
  const byType = {};
  cands.filter(c => c.crow >= minKm && c.crow <= R && !exclude.has(c.id) && !(seen.length && beenThere(c, seen)) && !(inp.dog && NO_DOG_PLACE.test(c.name)) && !reportedClosed({ name: c.name, lat: c.lat, lon: c.lon })
    && (c.type === 'snow' || seasonRisk(c.elev, inp.date)?.lv !== 'high')).forEach(c => { (byType[c.type] = byType[c.type] || []).push(c); });
  // With the dog along, leave out indoor days (museums, theme parks) when there are enough outdoor places.
  const indoor = t => t === 'museum' || t === 'themepark';
  if (inp.dog && Object.keys(byType).filter(t => !indoor(t)).reduce((a, t) => a + byType[t].length, 0) >= 6) Object.keys(byType).filter(indoor).forEach(t => delete byType[t]);
  const types = Object.keys(byType);
  const per = Math.max(3, Math.ceil(12 / Math.max(1, types.length)));
  return types.flatMap(t => byType[t]
    .map(c => ({ ...c, pre: 1 - Math.abs(c.crow / R - 0.5) + fame(c) * 1.15 + Math.random() * 0.35 }))
    .sort((a, b) => b.pre - a.pre).slice(0, per));
}

function scoreCandidate(c, inp) {
  if (!c.drive || c.drive.min > inp.maxDrive * 1.1) return -Infinity;
  // High mountains are usually gated or snowed in outside summer (ski areas excepted).
  if (c.type !== 'snow' && seasonRisk(c.elev, inp.date)?.lv === 'high') return -Infinity;
  const window = toMin(inp.end) - toMin(inp.start);
  if (c.drive.min * (inp.weekend ? 1 : 2) + 60 > window) return -Infinity;
  let s = 1 - Math.abs(c.drive.min / inp.maxDrive - 0.65) * 1.1 + fame(c) + Math.random() * 0.2;
  if (c.wx) {
    if (OUTDOOR_TYPES.has(c.type)) s -= c.wx.rain >= 60 ? 0.8 : c.wx.rain >= 40 ? 0.3 : 0;
    if (c.type === 'beach' && c.wx.hi < (imperial() ? 68 : 20)) s -= 0.4;
    if (c.type === 'museum' && c.wx.rain >= 50) s += 0.3;
  }
  // Indoor days left in with the dog (not enough outdoor places) still rank last.
  if (inp.dog && (c.type === 'museum' || c.type === 'themepark')) s -= 1.5;
  return s;
}

// Three picks: different kinds of day and at least 20 km apart when possible.
function pickThree(pool) {
  const sorted = pool.filter(c => c.score > -Infinity).sort((a, b) => b.score - a.score), picks = [];
  for (const pass of [0, 1, 2]) {
    for (const c of sorted) {
      if (picks.length === 3) break;
      if (picks.includes(c)) continue;
      const sameType = picks.some(p => p.type === c.type), near = picks.some(p => haversine(p, c) < 20);
      if ((pass === 0 && (sameType || near)) || (pass === 1 && near)) continue;
      picks.push(c);
    }
  }
  return picks;
}

// `leg` (weekend days only): { out, back } drives, `from`/`to` places other than home, and a `title`.
function makePlan(inp, c, food, ex, leg) {
  const kids = inp.familyMode ? state.family.kids.length : 0, people = inp.people + kids;
  const out = leg?.out || c.drive, back = leg?.back || c.drive;
  const start = toMin(inp.start), window = toMin(inp.end) - start, drive = out.min;
  const mainCat = c.type === 'food' || c.type === 'city' ? 'sight' : TYPES[c.type].cat;
  const who = `${people} ${people === 1 ? 'person' : 'people'}`;
  const main = newStop({
    name: c.name, cat: mainCat, main: true, dur: IDEA_DUR[c.type], cost: IDEA_COST[c.type] * people,
    place: { label: c.name, sub: '', lat: c.lat, lon: c.lon, osm: null },
    desc: ex.photo?.text || '', photo: ex.photo?.img || null, url: ex.photo?.url || null,
    priceNote: IDEA_COST[c.type] ? `${IDEA_PRICE[c.type]}: about ${money(IDEA_COST[c.type])} per person × ${who}` : IDEA_PRICE[c.type],
  });

  // Prefer places within 6 km of the stop; in remote spots, accept up to 10 km before using a placeholder.
  const open = food.filter(f => !reportedClosed(f) && closedInfo({ ...f.ctags, opening_hours: f.hours }, inp.date)?.status !== 'closed');
  const within = km => open.filter(f => haversine(f, c) < km);
  const near = (within(6).length ? within(6) : within(10))
    .map(f => ({ ...f, s: tasteScore(f) + (f.cuisine.length ? 0.3 : 0) + (f.hours ? 0.4 : 0) - (closedInfo(f.ctags, inp.date) ? 1 : 0) - haversine(f, c) / 8
      + (inp.dog ? (f.dog === 'yes' ? 0.8 : f.dog === 'no' ? -1 : 0) + (f.outdoor === 'yes' ? 0.6 : 0) : 0) })).sort((a, b) => b.s - a.s);
  const foods = [];
  for (const f of near) {
    if (foods.length === 4) break;
    if (!foods.some(p => p.cuisine[0] && p.cuisine[0] === f.cuisine[0])) foods.push(f);
  }
  const foodStop = (f, dur) => {
    const each = f.amenity === 'restaurant' ? 22 : f.amenity === 'pub' ? 20 : 10;
    return newStop({
      name: f.name, cat: 'food', dur, cost: each * people, cuisine: f.cuisine,
      place: { label: f.name, sub: f.cuisine.map(x => cuisineInfo(x)[0]).join(', '), lat: f.lat, lon: f.lon, osm: f.id },
      meta: { amenity: f.amenity, hours: f.hours, website: f.website, diet: f.diet, outdoor: f.outdoor, takeaway: f.takeaway },
      priceNote: `${f.amenity === 'restaurant' ? 'Sit-down meal' : f.amenity === 'pub' ? 'Pub meal' : 'Quick bite or café'}: about ${money(each)} per person × ${who}`,
    });
  };
  const sights = (ex.nearby || []).filter(n => n.title !== c.name && n.title !== ex.photo?.title && goodSight(n) && haversine(n, c) > 0.05 && haversine(n, c) < 15);

  const stops = [main];
  const used = () => drive + back.min + stops.reduce((a, s) => a + s.dur, 0) + (stops.length - 1) * 10;
  // Without restaurant data (map server busy), keep a lunch slot; the saved plan fills in real places.
  if (foods[0]) stops.push(foodStop(foods[0], 60));
  else stops.push(newStop({ name: `Lunch near ${c.name}`, cat: 'food', dur: 60, cost: 18 * people, tip: 'Open the saved plan for restaurant picks that match your taste.', searchNear: { lat: c.lat, lon: c.lon }, priceNote: `Lunch: about $18 per person × ${who}` }));
  if (c.type === 'food') foods.slice(1, 3).forEach(f => stops.push(foodStop(f, 30)));
  for (const n of sights.slice(0, 5)) {
    if (used() + 50 > window - 40) break;
    const paid = PAID_SIGHT.test(n.title + ' ' + n.text.slice(0, 200));
    stops.push(newStop({
      name: n.title, cat: paid ? 'fun' : 'sight', dur: paid ? 60 : 40, tip: (n.text.split(/(?<=\.)\s/)[0] || '').slice(0, 140),
      cost: paid ? 15 * people : 0,
      place: { label: n.title, sub: '', lat: n.lat, lon: n.lon, osm: null },
      desc: n.text, photo: n.img, url: n.url,
      priceNote: paid ? `Admission or tour likely: about $15 per person × ${who} (check the official site)` : 'Usually free to see. Some sights charge entry, so check before you go.',
    }));
  }
  // Leave room for dinner when the day runs into the evening, then stretch the main stop into the free time.
  const dinner = foods.find(f => !stops.some(s => s.place?.osm === f.id) && !['cafe', 'ice_cream'].includes(f.amenity));
  const reserve = dinner && start + window >= 18 * 60 + 30 ? 70 : 0;
  const slack = window - used() - reserve;
  // Stretch no further than 1.6× the usual time, and not so far that lunch slips past 2 PM.
  const lunchBy = 14 * 60 - (start + drive) - 10;
  if (slack > 30) main.dur = Math.max(main.dur, Math.min(main.dur + slack - 20, Math.round(IDEA_DUR[c.type] * 1.6), lunchBy));
  else if (slack < 0) main.dur = Math.max(45, main.dur + slack);
  // Time still free after that gets up to 2 nearby parks or gardens (ex.fill, see fillerSpots).
  const fills = (ex.fill || []).filter(f => !stops.some(s => s.name === f.name || (s.place && haversine(s.place, f) < 0.15)));
  const filled = [];
  for (const [k, f] of fills.entries()) {
    const room = window - reserve - 30 - used();
    if (filled.length === 2 || room < f.min) break;
    // Leave room for a second stop when there's another to add.
    const share = !filled.length && fills[k + 1] ? room / 2 : room;
    const dur = Math.round(Math.min(f.max, Math.max(f.min, share)) / 5) * 5;
    filled.push(f.kind);
    stops.push(newStop({
      name: f.name, cat: f.paid ? 'fun' : 'sight', dur, cost: f.paid ? 15 * people : 0, tip: `A ${f.kind} nearby to fill your free time.`,
      place: { label: f.name, sub: f.kind === 'garden' ? 'Garden' : 'Park', lat: f.lat, lon: f.lon, osm: f.id },
      url: f.website, filler: true,
      priceNote: f.paid ? `Entry fee: about $15 per person × ${who} (check the official site)` : 'Free to visit.',
    }));
  }
  if (reserve && start + used() - drive + 10 >= 16 * 60 + 30) stops.push(foodStop(dinner, 60));

  const adv = newAdventure({
    title: leg?.title || IDEA_TITLE[c.type](c.name), type: c.type, date: inp.date, start: inp.start, end: inp.end,
    budget: inp.budget, people: inp.people, origin: leg?.from || inp.origin, finish: leg?.to || null, familyMode: inp.familyMode, dog: !!inp.dog, stops,
  });
  adv.research = { photo: ex.photo, nearby: ex.nearby || [] };

  let cur = start + drive;
  const times = stops.map((s, i) => { if (i) cur += 10; const t = cur; cur += s.dur; return t; });
  const fuel = fuelCost(out.km + back.km);
  const cost = stops.reduce((a, s) => a + s.cost, 0) + fuel;

  const likes = state.profile.likes || [], liked = x => likes.includes(x) || (state.profile.taste[x] || 0) > 0;
  const reasons = [leg ? `🚗 ${fmtDur(drive)} there` : `🚗 ${fmtDur(drive)} each way`, `${TYPES[c.type].e} ${TYPES[c.type].label}`];
  if (c.wx) reasons.push(`${wmo(c.wx.code)[0]} ${Math.round(c.wx.hi)}° · ${c.wx.rain}% rain`);
  const match = stops.find(s => s.cuisine?.some(liked));
  if (match) { const k = match.cuisine.find(liked); reasons.push(`${cuisineInfo(k)[1]} ${cuisineInfo(k)[0]} you like`); }
  if (inp.familyMode && kids) reasons.push('👨‍👩‍👧 Family mode');
  if (filled.length) reasons.push(`🌳 Added ${filled.length > 1 ? '2 stops' : `a ${filled[0]}`} to fill your ${times[stops.findIndex(s => s.filler)] >= 12 * 60 ? 'afternoon' : 'day'}`);
  return { adv, type: c.type, drive, km: out.km, backMin: back.min, backKm: back.km, wx: c.wx, times, home: cur + back.min, cost, fuel, reasons, overBudget: inp.budget && cost > inp.budget, noFood: !food.length, wiki: c.wiki, wdImage: c.image };
}

async function generateIdeas(shuffle) {
  const inp = ideaPrefs();
  if (!inp.origin) { toast('Add where you’re starting from.'); return; }
  if (!inp.types.length) { toast('Pick at least one kind of day.'); return; }
  if (toMin(inp.end) - toMin(inp.start) < 180) { toast('Give yourself at least 3 hours between leaving and getting back.'); return; }
  const key = JSON.stringify([inp.origin.lat, inp.origin.lon, inp.maxDrive, [...inp.types].sort()]);
  const prev = ui.ideas;
  const run = ui.ideas = { status: 'running', step: 'places', plans: [], key, seen: shuffle && prev?.key === key ? prev.seen : new Set(), cands: prev?.key === key ? prev.cands : null };
  const setStep = s => { run.step = s; if (parseRoute().view === 'ideas' && ui.ideas === run) renderIdeasResults(); };
  setStep('places');
  try {
    if (!run.cands) run.cands = await findCandidates(inp);
    await Promise.all([addElevations(run.cands), addViews(run.cands)]);
    let pool = shortlist(run.cands, inp, run.seen);
    if (pool.length < 3 && run.seen.size) { run.seen = new Set(); pool = shortlist(run.cands, inp, run.seen); }
    if (!pool.length) throw { friendly: `Couldn’t find matching places within ${fmtDur(inp.maxDrive)}. Try a longer drive or add more kinds of day.` };

    // Drive times and weather don't depend on each other, so they're fetched together.
    setStep('drive');
    const days = daysUntil(inp.date);
    const [drives] = await Promise.all([
      API.driveTable(inp.origin, pool),
      days >= 0 && days <= 15 ? API.weatherMany(pool, inp.date, state.profile.units).then(wx => { pool.forEach((c, i) => { c.wx = wx[i]; }); }).catch(() => {}) : null,
    ]);
    pool.forEach((c, i) => { c.drive = drives[i]; });
    pool.forEach(c => { c.score = scoreCandidate(c, inp); });
    let picks = pickThree(pool);
    if (!picks.length) throw { friendly: `Nothing within ${fmtDur(inp.maxDrive)} of driving fits between ${fmtTime(toMin(inp.start))} and ${fmtTime(toMin(inp.end))}. Try a longer drive or a longer day.` };
    picks.forEach(c => run.seen.add(c.id));

    // Restaurants and photos for each pick start now, alongside the road checks, so the
    // one-request-a-second map queue is never idle. A pick swapped out below just goes unused.
    const likes = state.profile.likes || [];
    const kinds = likes.some(c => /coffee|bakery|ice_cream/.test(c)) ? ['restaurant', 'cafe'] : ['restaurant'];
    const prefetch = c => {
      // Nothing within 2.5 km? Try again over a wider area (about 9 km) before giving up on lunch.
      c.foodP = c.foodP || API.food([c], 0, kinds).then(l => l.length ? l : API.food([c], 0, kinds, 9)).catch(() => []);
      c.extrasP = c.extrasP || pickExtras(c);
    };
    picks.forEach(prefetch);

    // Check the road in to each pick; swap out any that are closed that day (two rounds at most).
    setStep('access');
    const roadDay = c => !['city', 'museum', 'food', 'themepark'].includes(c.type);
    for (let round = 0; round < 2; round++) {
      await Promise.all(picks.filter(c => !c.access).map(async c => { c.access = await API.access(inp.origin, c, inp.date, roadDay(c)).catch(() => null); }));
      const blocked = picks.filter(c => accessBlocked(c.access, inp.date));
      if (!blocked.length) break;
      blocked.forEach(c => { c.score = -Infinity; });
      picks = pickThree(pool.filter(c => c.score > -Infinity));
      picks.forEach(c => { run.seen.add(c.id); prefetch(c); });
    }
    picks = picks.filter(c => !accessBlocked(c.access, inp.date));
    if (!picks.length) throw { friendly: 'Every place in range looks closed or snowed in that day. Try a different date, a shorter drive, or an indoor kind of day.' };

    // Weekend: a second place for day 2 and somewhere to sleep in between, one pick at a time
    // (each stay search takes a turn in the one-a-second map queue).
    if (inp.weekend) {
      setStep('stay');
      const taken = new Set(picks.map(c => c.id));
      for (const c of picks) { c.wk = await planWeekend(c, inp, run.cands, taken); prefetch(c.wk.c2); }
    }

    setStep('food');
    let food = [];
    // Don't hold the plans hostage to a busy map server: give food 20 seconds, then build without it.
    try { food = (await Promise.race([Promise.all(picks.flatMap(c => c.wk ? [c.foodP, c.wk.c2.foodP] : [c.foodP])), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 20000))])).flat(); } catch (e) {}

    setStep('photos');
    const extras = await Promise.all(picks.map(c => c.extrasP));
    const extras2 = await Promise.all(picks.map(c => c.wk?.c2.extrasP));
    const inp2 = inp.weekend ? { ...inp, date: nextDayStr(inp.date), start: inp.start < '09:00' ? '09:00' : inp.start } : null;
    const build = (c, i) => {
      if (!c.wk) return makePlan(inp, c, food, extras[i]);
      const { c2, stay } = c.wk, place = { label: stay.label, sub: stay.sub || '', lat: stay.lat, lon: stay.lon, osm: stay.id || null };
      const p = makePlan(inp, c, food, extras[i], { out: c.drive, back: c.wk.d1back, to: place });
      const p2 = makePlan(inp2, c2, food, extras2[i], { out: c.wk.d2out, back: c.wk.d2back, from: place, title: c2.again ? `More of ${c2.name}` : null });
      return joinWeekend(p, p2, c.wk, inp);
    };
    run.plans = picks.map(build);

    // Few sights near a place can leave hours free at the end of the day. For each day with 90+ spare
    // minutes, look up parks and gardens nearby and plan it again. Give it 15 seconds at most.
    const spare = p => p && toMin(inp.end) - p.home >= 90;
    const short = run.plans.map(p => [spare(p), spare(p.weekend?.day2)]);
    if (short.some(d => d[0] || d[1])) {
      setStep('fill');
      const look = Promise.all(picks.map(async (c, i) => {
        if (short[i][0]) extras[i] = { ...extras[i], fill: await fillerSpots(c, inp, inp.date) };
        if (short[i][1]) extras2[i] = { ...extras2[i], fill: await fillerSpots(c.wk.c2, inp2, inp2.date) };
      }));
      await Promise.race([look, new Promise(r => setTimeout(r, 15000))]);
      run.plans = picks.map((c, i) => short[i][0] || short[i][1] ? build(c, i) : run.plans[i]);
    }
    run.plans.forEach((p, i) => { p.access = picks[i].access; p.adv.research.access = picks[i].access; });
    run.status = 'done';
    state.lastIdeas = { plans: run.plans, key, date: inp.date };
    save();
    run.note = picks.length < 3 ? `Only ${picks.length} place${picks.length > 1 ? 's' : ''} fit. A longer drive or more kinds of day will give you more options.` : '';
  } catch (e) {
    run.status = 'error';
    run.msg = e.friendly || 'Couldn’t reach the map service. Check your connection and try again.';
  }
  if (ui.ideas === run && parseRoute().view === 'ideas') { renderIdeasResults(); $('#idea-results')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}

// Main photo and nearby sights for a pick, from Wikipedia.
async function pickExtras(c) {
  const [page, nearby] = await Promise.all([
    c.wiki ? API.wikiPage(c.wiki).catch(() => null) : null,
    API.wikiNearby(c).catch(() => []),
  ]);
  const photo = page || (c.image ? { img: c.image, title: c.name, text: '', url: `https://www.wikidata.org/wiki/${c.id.slice(3)}` } : null);
  return { photo, nearby };
}

// Parks and gardens within about 5 km of a pick, best known first, for days that end early.
// Two map searches (one a second), so this only runs for days with time to fill.
const FILL_SKIP = /playground|community garden|private|school|library|cemetery|golf|tot lot|parking|sports|ball ?field|skate/i;
async function fillerSpots(c, inp, date) {
  const km = 5, dLat = km / 111, dLon = dLat / Math.cos(c.lat * Math.PI / 180);
  const box = [c.lon - dLon, c.lat + dLat, c.lon + dLon, c.lat - dLat].map(n => n.toFixed(5)).join(',');
  const out = [], seen = new Set();
  for (const q of ['park', 'garden']) {
    let rows = [];
    try { rows = await nominatim({ q, viewbox: box, bounded: 1, limit: 20, extratags: 1 }); } catch (e) { continue; }
    for (const r of rows) {
      const t = r.extratags || {}, id = (r.osm_type || 'n')[0].toUpperCase() + r.osm_id, kind = r.type;
      const known = !!(t.wikidata || t.wikipedia || t.website);
      if (!r.name || seen.has(id) || !['park', 'garden'].includes(kind) || r.name === c.name || FILL_SKIP.test(r.name)) continue;
      if (/^(private|no)$/.test(t.access || '') || /community|residential|private/.test(t['garden:type'] || '')) continue;
      // Small gardens are often parts of a bigger one, so only well-known gardens count.
      if (kind === 'garden' && !known && +r.importance < 0.1) continue;
      // Dog parks only with the dog along. With the dog, skip places that say no dogs and gardens that don't say yes.
      if (inp.dog ? t.dog === 'no' || (kind === 'garden' && t.dog !== 'yes') : /dog park/i.test(r.name)) continue;
      const pt = { lat: +r.lat, lon: +r.lon };
      if (reportedClosed({ osm: id }) || reportedClosed({ name: r.name, ...pt }) || closedInfo({ ...t, name: r.name }, date)?.status === 'closed') continue;
      seen.add(id);
      out.push({
        id, name: r.name, kind, ...pt, website: t.website || null, paid: t.fee === 'yes' || !!t.charge,
        min: kind === 'garden' ? 60 : 45, max: kind === 'garden' ? 120 : known ? 90 : 60,  // a local park needs less time
        s: +r.importance * 3 + (known ? 0.4 : 0) - haversine(pt, c) / 5,
      });
    }
  }
  // The best of each kind first, so two fillers aren't both parks when a good garden is close.
  const ranked = out.sort((a, b) => b.s - a.s), tops = ['park', 'garden'].map(k => ranked.find(f => f.kind === k)).filter(Boolean).sort((a, b) => b.s - a.s);
  return [...tops, ...ranked.filter(f => !tops.includes(f))].slice(0, 6);
}

// Plans from the last run survive a reload, so a plan's detail page can be reopened.
function restoreIdeas() {
  if (!ui.ideas && state.lastIdeas?.plans?.length) ui.ideas = { status: 'done', plans: state.lastIdeas.plans, key: state.lastIdeas.key, seen: new Set(), cands: null };
}

// The timeline rows of one day: leave, each stop, then home (or the night's stay).
function dayRows(p) {
  const a = p.adv, row = (t, html) => `<div class="li" style="grid-template-columns:64px 1fr"><b class="small">${fmtTime(t)}</b><div class="main">${html}</div></div>`;
  return row(toMin(a.start), `<b>Leave ${esc(a.origin.label)}</b><span class="small muted">${fmtDur(p.drive)} drive · ${dist(p.km)}</span>`)
    + a.stops.map((s, j) => row(p.times[j], `<b>${s.main ? '⭐ ' : CATS[s.cat].e + ' '}${esc(s.name)}</b><span class="small muted">${fmtDur(s.dur)}${s.cuisine?.length ? ' · ' + esc(s.cuisine.slice(0, 2).map(x => cuisineInfo(x)[0]).join(', ')) : ''}${s.tip ? ' · ' + esc(s.tip.slice(0, 70)) + (s.tip.length > 70 ? '…' : '') : ''}</span>`)).join('')
    + row(p.home, a.finish ? `<b>${p.weekend?.stay.kind === 'camp' ? '⛺' : '🛏️'} ${esc(a.finish.label)}</b><span class="small muted">${fmtDur(p.backMin)} drive · night ${p.weekend?.stay.placeholder ? 'stay to book' : 'stay'}</span>` : `<b>🏠 Back home</b>${p.backMin != null && p.backMin !== p.drive ? `<span class="small muted">${fmtDur(p.backMin)} drive</span>` : ''}`);
}

function ideaCard(p, i) {
  const a = p.adv, photo = a.research.photo;
  return `<article class="idea">
    <a class="hero flat" href="#/idea/${i}" aria-label="See photos and details for ${esc(a.title)}">
      ${photo?.img ? `<img src="${esc(photo.img)}" alt="">` : sceneSVG(a.type)}
      <div class="hero-top"><span class="pill coral">Plan ${i + 1}</span><span class="pill">${TYPES[a.type].e} ${TYPES[a.type].label}</span><span class="spacer"></span><span class="pill">📷 Photos & details</span></div>
      <div class="hero-body"><h2>${esc(a.title)}</h2></div>
    </a>
    <div class="idea-body">
      <div class="row wrap">${p.reasons.map(r => `<span class="pill line">${esc(r)}</span>`).join('')}</div>
      ${photo?.text ? `<p class="small muted">${esc(photo.text.slice(0, 160))}${photo.text.length > 160 ? '…' : ''}</p>` : ''}
      <div class="list">
        ${p.weekend ? `<div class="li day-head"><b>Day 1 · ${fmtDate(a.date, { weekday: 'long' })}</b></div>` : ''}
        ${dayRows(p)}
        ${p.weekend ? `<div class="li day-head"><b>Day 2 · ${fmtDate(p.weekend.day2.adv.date, { weekday: 'long' })}</b></div>${dayRows(p.weekend.day2)}` : ''}
      </div>
      ${p.adv.stops.some(s => s.cat === 'food' && !s.place) ? '<p class="small muted">No restaurants are mapped right next to this spot, so lunch is a placeholder. Save the plan and it searches along your whole route for places that match your taste.</p>' : ''}
      <div class="row wrap small"><span>Est. <b>${money(p.cost)}</b>${p.overBudget ? ` <span class="pill warn">over your ${money(p.tripBudget ?? a.budget)}</span>` : ` <span class="pill good">within budget</span>`}</span></div>
      <div class="row"><a class="btn" style="flex:1" href="#/idea/${i}">See photos & details</a>
      ${p.saved ? `<a class="btn dark" style="flex:1" href="#/a/${a.id}">Saved · Open</a>` : `<button class="btn primary" style="flex:1" data-act="idea-save" data-i="${i}">${p.weekend ? 'Save both days' : 'Save this plan'}</button>`}
      ${wishBtn(ideaWish(p).key, 'wish-idea', `data-i="${i}"`)}</div>
    </div>
  </article>`;
}

// ---------- plan detail: photo gallery, descriptions, price per stop ----------
const ideaLoading = new Set();
const photoKey = url => decodeURIComponent(url.split('?')[0].replace(/^.*\//, '')).replace(/^\d+px-/, '').replace(/_/g, ' ').toLowerCase();

async function loadIdeaExtras(p) {
  if (p.gallery || ideaLoading.has(p)) return;
  ideaLoading.add(p);
  const main = p.adv.stops.find(s => s.main);
  const [imgs, about, trails] = await Promise.all([
    p.wiki ? API.wikiImages(p.wiki).catch(() => []) : [],
    p.wiki ? API.wikiPage(p.wiki, 8, false).catch(() => null) : null,
    TYPES[p.type]?.cat === 'hike' && main.place ? API.trails(main.place).catch(() => []) : null,
  ]);
  if (trails) p.trails = trails;
  const slides = [], keys = new Set();
  const add = (img, caption, credit, page) => {
    if (!img) return;
    const k = photoKey(img);
    if (keys.has(k)) return;
    keys.add(k); slides.push({ img, caption, credit, page });
  };
  const photo = p.adv.research.photo;
  if (photo?.img) add(photo.img, main.name, 'Wikipedia', photo.url);
  imgs.forEach(x => add(x.img, x.caption || main.name, x.credit, x.page));
  if (p.wdImage) add(p.wdImage, main.name, 'Wikimedia Commons', null);
  p.adv.stops.filter(s => !s.main && s.photo).forEach(s => add(s.photo, s.name, 'Wikipedia', s.url));
  (p.adv.research.nearby || []).filter(goodSight).slice(0, 6).forEach(n => add(n.img, n.title, 'Wikipedia', n.url));
  p.gallery = slides;
  if (about?.text && about.text.length > (main.desc || '').length) { main.desc = about.text; main.url = about.url; }
  ideaLoading.delete(p);
  save();
  const r = parseRoute();
  if (r.view === 'idea' && ui.ideas?.plans?.[+r.id] === p) { const y = window.scrollY; render(); window.scrollTo(0, y); }
}

// Closure and snow warnings for a generated plan, plus places you've reported closed.
function ideaAlerts(p) {
  const a = p.adv, main = a.stops.find(s => s.main);
  const list = [...accessAlerts(p.access, main.name, a.date, main.cat), ...a.stops.filter(s => s.place && reportedClosed(s.place)).map(s => ({ lv: 'bad', ic: '🚫', t: `You reported <b>${esc(s.name)}</b> closed. Go back and tap Show me 3 different plans for new picks.` }))];
  const checked = p.access && !p.access.roads.length ? '<p class="note">✓ Planerr checked the roads in and the season for closures. Map data can miss temporary closures, so check the official site before you go.</p>' : '';
  return list.length ? `<div class="alerts">${list.map(x => `<div class="alert ${x.lv}"><span class="ic">${x.ic}</span><span>${x.t}</span></div>`).join('')}</div>${checked}` : checked;
}

function foodDesc(s, date) {
  const m = s.meta || {}, kind = (AMENITY_FOOD[m.amenity] || ['Restaurant'])[0].toLowerCase();
  const cuis = (s.cuisine || []).map(c => cuisineInfo(c)[0]);
  const diets = Object.entries(m.diet || {}).filter(([, v]) => v === 'yes' || v === 'only').map(([k]) => DIETS[k].toLowerCase());
  const lead = `${cuis.length ? cuis.join(' & ') + ' ' : ''}${kind}`;
  let t = lead[0].toUpperCase() + lead.slice(1) + (diets.length ? ` with ${diets.join(' and ')} options` : '') + '.';
  if (m.outdoor === 'yes') t += ' Has outdoor seating.';
  if (m.takeaway === 'yes') t += ' Does takeout.';
  if (m.hours) {
    const h = hoursOn(m.hours, date);
    t += h.status === 'open' ? ` Open ${h.text} that day.` : h.status === 'closed' ? ' Listed as closed that day, so check before you go.' : ` Hours: ${m.hours}.`;
  }
  const likes = state.profile.likes || [];
  if ((s.cuisine || []).some(c => likes.includes(c) || (state.profile.taste[c] || 0) > 0)) t += ' Matches food you like.';
  return t;
}

function stopDetail(p, s, j) {
  const a = p.adv;
  const desc = s.cat === 'food' && s.meta ? foodDesc(s, a.date) : s.desc || s.tip || (s.main ? `${TYPES[a.type].label} destination about ${fmtDur(p.drive)} from ${a.origin.label}.` : '');
  const link = s.meta?.website ? [s.meta.website, 'Website'] : s.url ? [s.url, 'Read more'] : null;
  return `<div class="stop-detail">
    <div class="sd-head">
      <span class="sd-time">${fmtTime(p.times[j])}</span>
      <div class="sd-name"><b>${s.main ? '⭐' : CATS[s.cat].e} ${esc(s.name)}</b><span class="small muted">${fmtDur(s.dur)} · ${CATS[s.cat].label}</span></div>
      <span class="sd-price ${s.cost ? '' : 'free'}">${s.cost ? money(s.cost) : 'Free'}</span>
    </div>
    ${s.photo && !s.main ? `<img class="sd-img" src="${esc(s.photo)}" alt="${esc(s.name)}" loading="lazy">` : ''}
    ${desc ? `<p>${esc(desc)}</p>` : ''}
    ${s.priceNote ? `<p class="small muted">💵 ${esc(s.priceNote)}</p>` : ''}
    <div class="row wrap">${s.place ? `<a class="pill line" href="${mapsDir(s.place)}" target="_blank" rel="noopener">Directions ↗</a>` : ''}${link ? `<a class="pill line" href="${esc(link[0])}" target="_blank" rel="noopener">${link[1]} ↗</a>` : ''}${s.place ? closedBtn(closedKey(s.place), s.name) : ''}${s.cat === 'food' && s.place ? reviewsLink(s.name, s.place) : s.searchNear ? `<a class="pill line g-reviews" href="${mapsReviews('restaurants', s.searchNear)}" target="_blank" rel="noopener"><span class="g-star">★</span> Restaurants & reviews nearby ↗</a>` : ''}</div>
  </div>`;
}

// One day's stop-by-stop list with fuel for each drive.
function stopsCard(p, title) {
  const a = p.adv, backMin = p.backMin ?? p.drive, backKm = p.backKm ?? p.km;
  return `<section class="card">
      <div class="card-head"><h2>${esc(title)}</h2><span class="muted small">${fmtTime(toMin(a.start))} – ${fmtTime(p.home)}</span></div>
      <div class="stop-detail"><div class="sd-head"><span class="sd-time">${fmtTime(toMin(a.start))}</span><div class="sd-name"><b>🚗 Leave ${esc(a.origin.label)}</b><span class="small muted">${fmtDur(p.drive)} drive · ${dist(p.km)}</span></div><span class="sd-price">${money(fuelCost(p.km))}</span></div><p class="small muted">💵 ${electric() ? `Charging estimated at ${evCostText()}. Change it on You` : 'Fuel estimated at 27 mpg and $3.60 a gallon'}</p></div>
      ${a.stops.map((s, j) => stopDetail(p, s, j)).join('')}
      <div class="stop-detail"><div class="sd-head"><span class="sd-time">${fmtTime(p.home)}</span><div class="sd-name"><b>${a.finish ? '🛏️ ' + esc(a.finish.label) : '🏠 Back home'}</b><span class="small muted">${fmtDur(backMin)} drive</span></div><span class="sd-price">${money(fuelCost(backKm))}</span></div></div>
    </section>`;
}

// The other stays nearby, each with a Stay here button (until the idea is saved).
function stayOptions(p, i) {
  const w = p.weekend, main = p.adv.stops.find(s => s.main);
  if (!w.others?.length) return '';
  if (p.saved) return `<p class="small muted">Also nearby: ${w.others.map(o => esc(o.name)).join(', ')}. Saved plans keep their stay.</p>`;
  const row = (o, k) => `<div class="li stay-opt"><div class="ic" aria-hidden="true">${o.kind === 'camp' ? '⛺' : '🛏️'}</div>
      <div class="main"><b>${esc(o.name)}</b><span class="small muted">${STAY_LABEL[o.kind]} · ${dist(haversine(o, main.place))} from ${esc(main.name)}</span></div>
      ${k == null ? '<span class="pill">✓ Your stay</span>' : `<button class="btn sm" data-act="idea-stay-swap" data-i="${i}" data-k="${k}" ${swappingStay ? 'disabled' : ''}>Stay here</button>`}</div>`;
  return `<h3 class="small muted" style="margin:6px 0 0">Other places nearby</h3>
    <div class="stack" style="gap:0">${w.stay.placeholder ? '' : row(w.stay, null)}${w.others.map(row).join('')}</div>
    ${swappingStay ? '<span class="loading"><span class="spin"></span>Checking the drives…</span>' : ''}`;
}
let swappingStay = false;

// Where you'd sleep on a weekend idea, with a couple of other options nearby.
function stayCard(p, i) {
  const w = p.weekend, s = w.stay;
  return `<section class="card">
      <h2>${s.kind === 'camp' ? '⛺' : '🛏️'} Where you’ll stay</h2>
      ${s.placeholder ? `<p>No ${s.kind === 'camp' ? 'campgrounds' : 'hotels or motels'} are mapped near here. Save the plan and search nearby, or try Either for the kind of stay.</p>`
        : `<p><b>${esc(s.name)}</b><br><span class="small muted">${STAY_LABEL[s.kind]} · about ${money(s.cost)} a night</span></p>
      <div class="row wrap"><a class="pill line" href="${mapsDir(s)}" target="_blank" rel="noopener">Directions ↗</a>${s.website ? `<a class="pill line" href="${esc(s.website)}" target="_blank" rel="noopener">Website ↗</a>` : ''}</div>`}
      ${stayOptions(p, i)}
      <p class="note">Book ahead. Planerr can’t check if it has room. Prices are rough guesses.</p>
    </section>`;
}

function ideaDetail(i) {
  restoreIdeas();
  const p = ui.ideas?.plans?.[+i];
  if (!p) return `<div class="screen"><div class="empty">This plan isn’t available anymore. Generate new ideas to see more.<a class="btn" href="#/ideas">Back to ideas</a></div></div>`;
  const a = p.adv, main = a.stops.find(s => s.main);
  const slides = p.gallery || (a.research.photo?.img ? [{ img: a.research.photo.img, caption: main.name, credit: 'Wikipedia', page: a.research.photo.url }] : []);
  const stopsTotal = a.stops.reduce((t, s) => t + s.cost, 0), fuel = p.fuel ?? Math.max(0, p.cost - stopsTotal);
  const bud = p.tripBudget ?? a.budget; // a weekend's budget covers both days and the night
  return `<div class="screen">
    <div class="topbar"><a class="icon-btn" href="#/ideas" aria-label="Back to ideas">${I.back}</a><h1 style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Plan ${+i + 1}</h1><span class="pill line">${TYPES[a.type].e} ${TYPES[a.type].label}</span>${wishBtn(ideaWish(p).key, 'wish-idea', `data-i="${i}"`)}</div>

    <div class="carousel-wrap">
      ${slides.length ? `<div class="carousel" id="car" tabindex="0" aria-label="Photos of ${esc(main.name)}">${slides.map((s, k) => `
        <figure class="slide"><img src="${esc(s.img)}" alt="${esc(s.caption || main.name)}" ${k ? 'loading="lazy"' : ''}>
          <figcaption><span>${esc(s.caption || '')}</span>${s.credit ? `<small>${s.page ? `<a href="${esc(s.page)}" target="_blank" rel="noopener">${esc(s.credit)}</a>` : esc(s.credit)}</small>` : ''}</figcaption></figure>`).join('')}</div>
        ${slides.length > 1 ? `<button class="car-btn prev" data-act="car" data-d="-1" aria-label="Previous photo">‹</button><button class="car-btn next" data-act="car" data-d="1" aria-label="Next photo">›</button><span class="car-count" id="car-count">1 / ${slides.length}</span>` : ''}`
        : `<div class="hero flat">${sceneSVG(a.type)}</div>`}
    </div>
    ${!p.gallery ? '<span class="loading"><span class="spin"></span>Loading more photos…</span>' : slides.length > 1 ? '<p class="note" style="margin-top:-10px">Swipe for more photos.</p>' : ''}

    <div class="stack" style="gap:8px">
      <h1>${esc(a.title)}</h1>
      <div class="row wrap">${p.reasons.map(r => `<span class="pill line">${esc(r)}</span>`).join('')}</div>
    </div>
    ${ideaAlerts(p)}

    <section class="card">
      <h2>About ${esc(main.name)}</h2>
      <p>${esc(main.desc || `${TYPES[a.type].label} destination about ${fmtDur(p.drive)} from ${a.origin.label}.`)}</p>
      ${main.url ? `<a class="small" href="${esc(main.url)}" target="_blank" rel="noopener">Read more on Wikipedia ↗</a>` : ''}
    </section>

    ${TYPES[p.type]?.cat === 'hike' ? `<section class="card"><div class="card-head"><h2>Trails here</h2><span class="muted small">${p.trails ? p.trails.length + ' found' : ''}</span></div>
      ${!p.trails ? '<span class="loading"><span class="spin"></span>Finding trails…</span>' : p.trails.length ? `<div class="stack">${(a.dog ? dogFirst(p.trails) : p.trails).slice(0, 3).map(t => trailRow(t, { from: main.name })).join('')}</div>${trailNote}` : '<p class="muted small">No named trails are mapped right here. Check the park’s website for a trail map.</p>'}
    </section>` : ''}

    ${stopsCard(p, p.weekend ? `Day 1 · ${fmtDate(a.date, { weekday: 'long' })}` : 'Stop by stop')}
    ${p.weekend ? stayCard(p, i) + stopsCard(p.weekend.day2, `Day 2 · ${fmtDate(p.weekend.day2.adv.date, { weekday: 'long' })}`) : ''}

    <section class="card">
      <h2>Cost breakdown</h2>
      <div class="costs">
        ${[...a.stops, ...(p.weekend?.day2.adv.stops || [])].map(s => `<div><span>${esc(s.name)}</span><b>${s.cost ? money(s.cost) : 'Free'}</b></div>`).join('')}
        ${p.weekend ? `<div><span>Night at ${esc(p.weekend.stay.name)}</span><b>${money(p.weekend.stay.cost)}</b></div>` : ''}
        <div><span>${electric() ? 'Charging' : 'Fuel'}, round trip (${dist(p.km + (p.backKm ?? p.km) + (p.weekend ? p.weekend.day2.km + p.weekend.day2.backKm : 0))})</span><b>${money(fuel + (p.weekend?.day2.fuel || 0))}</b></div>
        <div class="total"><span>Estimated total</span><b>${money(p.cost)}</b></div>
        ${bud ? `<div class="${p.overBudget ? 'over' : 'under'}"><span>Your budget</span><b>${money(bud)} · ${p.overBudget ? money(p.cost - bud) + ' over' : money(bud - p.cost) + ' left'}</b></div>` : ''}
      </div>
      <p class="note">Prices are estimates for ${a.people + (a.familyMode ? state.family.kids.length : 0)} people. Check official sites for exact admission and menus.</p>
    </section>

    <div class="sticky-cta">${p.saved ? `<a class="btn dark" href="#/a/${a.id}">Saved · Open plan</a>` : `<button class="btn primary" data-act="idea-save" data-i="${i}">${p.weekend ? 'Save both days' : 'Save this plan'}</button>`}</div>
  </div>`;
}

function setupIdeaDetail(i) {
  restoreIdeas();
  const p = ui.ideas?.plans?.[+i];
  if (!p) return;
  loadIdeaExtras(p);
  const car = $('#car'), count = $('#car-count');
  if (car && count) car.addEventListener('scroll', () => { count.textContent = `${Math.round(car.scrollLeft / car.clientWidth) + 1} / ${car.children.length}`; }, { passive: true });
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act="car"]');
  if (!b) return;
  const car = $('#car');
  car?.scrollBy({ left: +b.dataset.d * car.clientWidth, behavior: 'smooth' });
});

function renderIdeasResults() {
  const box = $('#idea-results');
  if (box) box.innerHTML = ideasResultsHTML();
}

function ideasResultsHTML() {
  const run = ui.ideas, inp = ideaPrefs();
  if (!run) return '';
  if (run.status === 'running') {
    const order = ['places', 'drive', 'weather', 'access', ...(inp.weekend ? ['stay'] : []), 'food', 'photos', ...(run.step === 'fill' ? ['fill'] : [])], at = order.indexOf(run.step);
    return `<section class="card"><div class="drive-anim">${pip('happy', 'bob')}<div class="mini-road"></div></div><h2>Building your plans…</h2><div class="list">${order.map((s, i) => `<div class="li" style="grid-template-columns:28px 1fr">${i < at ? '<span class="pill good">✓</span>' : i === at ? '<span class="spin"></span>' : '<span class="muted">·</span>'}<span class="${i > at ? 'muted' : ''}">${STEP_LABELS[s](inp)}</span></div>`).join('')}</div></section>`;
  }
  if (run.status === 'error') return `<div class="alert warn"><span class="ic">⚠️</span><span>${esc(run.msg)}</span></div>`;
  return `<div class="section-title"><h2>${run.plans[0]?.weekend ? `3 weekends from ${fmtDate(inp.date, { weekday: 'long' })}` : `3 plans for ${fmtDate(inp.date, { weekday: 'long' })}`}</h2></div>
    ${run.note ? `<div class="alert info"><span class="ic">ℹ️</span><span>${esc(run.note)}</span></div>` : ''}
    ${run.plans.map(ideaCard).join('')}
    <button class="btn block" data-act="idea-shuffle">🎲 Show me 3 different plans</button>
    <p class="note">Places come from OpenStreetMap and Wikipedia. Drive times don’t include traffic. Saving a plan runs the full research: hours, tickets, alerts and gear.</p>`;
}

function ideasScreen() {
  restoreIdeas();
  const p = ideaPrefs(), kids = state.family.kids, likes = state.profile.likes || [];
  const di = Math.max(0, DRIVE_STEPS.indexOf(p.maxDrive));
  return `<div class="screen">
    <div class="topbar"><a class="icon-btn" href="#/" aria-label="Back">${I.back}</a><h1>Trip ideas</h1></div>
    <p class="muted" style="margin-top:-8px">Tell Planerr how far you'll drive and what you're into. It finds real places, checks the drive, weather and food, and builds 3 plans.</p>

    <section class="card">
      <div class="field"><span>Starting from</span>
        ${p.origin ? pickedHTML(p.origin, 'idea-origin-clear') : `${pickerHTML('idea-origin', 'Home address or town', '')}<button class="btn sm ghost" data-act="locate" data-target="idea" style="justify-self:start">◎ Use my location</button>`}
      </div>
      <div class="field">
        <span>Longest drive each way</span>
        <div class="drive-val"><b id="drive-out">${fmtDur(p.maxDrive)}</b></div>
        <input type="range" id="i-drive" min="0" max="${DRIVE_STEPS.length - 1}" step="1" value="${di}" data-if="maxDrive" aria-label="Longest drive each way">
        <div class="row small muted"><span>15m</span><span class="spacer"></span><span>4h</span></div>
      </div>
    </section>

    <section class="card">
      <label class="field"><span>Date</span><input type="date" id="i-date" data-if="date" value="${esc(p.date)}" min="${todayStr()}"></label>
      <div class="grid2">
        <label class="field"><span>Leave at</span><input type="time" id="i-start" data-if="start" value="${esc(p.start)}"></label>
        <label class="field"><span>Back by</span><input type="time" id="i-end" data-if="end" value="${esc(p.end)}"></label>
      </div>
    </section>

    <section class="card">
      <h2>What are you into?</h2>
      <div class="type-grid">${Object.entries(TYPES).map(([k, t]) => `<button class="type-opt ${p.types.includes(k) ? 'on' : ''}" data-act="idea-type" data-type="${k}" aria-pressed="${p.types.includes(k)}"><span class="e">${t.e}</span>${t.label}</button>`).join('')}</div>
    </section>

    <section class="card">
      <h2>Food you like</h2>
      <div class="chips">${LIKE_CUISINES.map(c => `<button class="chip ${likes.includes(c) ? 'on' : ''}" data-act="idea-like" data-c="${c}" aria-pressed="${likes.includes(c)}">${cuisineInfo(c)[1]} ${cuisineInfo(c)[0]}</button>`).join('')}</div>
      ${state.profile.diet.length ? `<p class="small muted">Also using your dietary needs: ${state.profile.diet.map(d => DIETS[d]).join(', ')}.</p>` : ''}
      <p class="note">Saved to your taste profile, along with your 👍 and 👎 on restaurants.</p>
    </section>

    <section class="card">
      <div class="grid2">
        <label class="field"><span>Adults</span><input type="number" id="i-people" min="1" data-if="people" value="${p.people}"></label>
        <label class="field"><span>${p.weekend ? 'Trip budget $' : 'Budget $'}</span><input type="number" id="i-budget" min="0" step="10" data-if="budget" value="${p.budget}"></label>
      </div>
      <label class="check" style="border:0"><input type="checkbox" id="i-weekend" data-if="weekend" ${p.weekend ? 'checked' : ''}><span>Make it a weekend 🏕️<small>Two days with a night away. Day 2 visits somewhere nearby, then heads home.</small></span></label>
      ${p.weekend ? `<div class="chips" role="group" aria-label="Where to stay">${Object.entries(STAY_PREFS).map(([k, l]) => `<button class="chip ${p.stay === k ? 'on' : ''}" data-act="idea-stay" data-k="${k}" aria-pressed="${p.stay === k}">${l}</button>`).join('')}</div>` : ''}
      <label class="check" style="border:0"><input type="checkbox" id="i-fresh" data-if="fresh" ${p.fresh ? 'checked' : ''}><span>Somewhere new<small>Skip places from your past adventures</small></span></label>
      <label class="check" style="border:0"><input type="checkbox" id="i-dog" data-if="dog" ${p.dog ? 'checked' : ''}><span>Bringing the dog 🐕<small>Skips national parks and indoor days, favors dog-friendly trails and patios</small></span></label>
      ${kids.length ? `<label class="check" style="border:0"><input type="checkbox" id="i-family" data-if="familyMode" ${p.familyMode ? 'checked' : ''}><span>Bring the kids<small>${kids.map(k => esc(k.name || 'Kid') + ' (' + k.age + ')').join(', ')}</small></span></label>` : ''}
    </section>

    <button class="btn primary block" data-act="idea-go" style="min-height:56px;font-size:1.08rem" ${ui.ideas?.status === 'running' ? 'disabled' : ''}>✨ Generate 3 plans</button>
    <div id="idea-results" class="stack" style="gap:16px">${ideasResultsHTML()}</div>
  </div>`;
}

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act^="idea-"]');
  if (!el) return;
  const p = ideaPrefs(), y = window.scrollY, rerender = () => { render(); window.scrollTo(0, y); };
  switch (el.dataset.act) {
    case 'idea-origin-clear': p.origin = null; save(); rerender(); return;
    case 'idea-stay': p.stay = el.dataset.k; save(); rerender(); return;
    case 'idea-type': { const t = el.dataset.type; p.types = p.types.includes(t) ? p.types.filter(x => x !== t) : [...p.types, t]; save(); rerender(); return; }
    case 'idea-like': {
      const c = el.dataset.c, likes = state.profile.likes = state.profile.likes || [];
      state.profile.likes = likes.includes(c) ? likes.filter(x => x !== c) : [...likes, c];
      save(); rerender(); return;
    }
    case 'idea-go': case 'idea-shuffle':
      $$('[data-act="idea-go"]').forEach(b => { b.disabled = true; });
      await generateIdeas(el.dataset.act === 'idea-shuffle');
      $$('[data-act="idea-go"]').forEach(b => { b.disabled = false; });
      return;
    case 'idea-stay-swap': {
      restoreIdeas();
      const plan = ui.ideas?.plans?.[+el.dataset.i];
      if (!plan?.weekend || plan.saved || swappingStay) return;
      swappingStay = true; rerender();
      try { await swapStay(plan, +el.dataset.k); save(); toast(`Staying at ${plan.weekend.stay.name}. Times and costs updated.`); }
      catch (err) { toast('Couldn’t check the drive to that stay. Try again in a moment.'); }
      swappingStay = false;
      if (parseRoute().view === 'idea') rerender();
      return;
    }
    case 'idea-save': {
      restoreIdeas();
      const plan = ui.ideas.plans[+el.dataset.i], adv = plan.adv;
      [adv, plan.weekend?.day2.adv].filter(Boolean).forEach(x => {
        if (state.adventures.some(a => a.id === x.id)) return;
        const copy = JSON.parse(JSON.stringify(x));
        if (x === adv && plan.trails) copy.research.trails = plan.trails;
        refreshPacking(copy); state.adventures.push(copy);
      });
      plan.saved = true; save();
      go('a/' + adv.id); toast(plan.weekend ? 'Both days saved. Researching hours, tickets and gear…' : 'Plan saved. Researching hours, tickets and gear…');
      return;
    }
  }
});

document.addEventListener('input', e => {
  const el = e.target, k = el.dataset.if;
  if (!k) return;
  const p = ideaPrefs();
  if (k === 'maxDrive') { p.maxDrive = DRIVE_STEPS[+el.value]; $('#drive-out').textContent = fmtDur(p.maxDrive); }
  else if (k === 'weekend') { p.weekend = el.checked; save(); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  else if (k === 'familyMode' || k === 'fresh' || k === 'dog') p[k] = el.checked;
  else if (k === 'people' || k === 'budget') p[k] = num(el.value, k === 'people' ? 1 : 0);
  else p[k] = el.value;
  save();
});
