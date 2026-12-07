// Badges on the You screen: milestones worked out from finished trips. Nothing is stored, so they
// always match the saved trips (delete a trip and its badge goes back to locked).

// Each badge counts qualifying trips. `n` is how many it takes; `key` (optional) counts distinct values
// instead of trips, e.g. each weekend trip is two plans that share adv.trip.id.
const BADGE_DEFS = [
  { e: '🎒', name: 'First adventure', n: 1, hint: () => 'Finish your first trip' },
  { e: '🖐️', name: 'High five', n: 5, hint: r => `Finish ${r} more trip${r === 1 ? '' : 's'}` },
  { e: '🏆', name: 'Ten-trip club', n: 10, hint: r => `Finish ${r} more trip${r === 1 ? '' : 's'}` },
  { e: '🏕️', name: 'Weekender', n: 1, test: a => a.trip, key: a => a.trip.id, hint: () => 'Finish a weekend trip' },
  { e: '🛏️', name: 'Weekend regular', n: 3, test: a => a.trip, key: a => a.trip.id, hint: r => `Finish ${r} more weekend trip${r === 1 ? '' : 's'}` },
  { e: '🥾', name: 'Trailblazer', n: 1, test: a => a.stops.some(s => s.cat === 'hike'), hint: () => 'Finish a trip with a hike stop' },
  { e: '🏔️', name: 'Sky high', n: 1, test: a => a.research?.access?.elev >= 3048, hint: () => 'Visit somewhere above 10,000 ft' },
  { e: '🐕', name: 'Good dog', n: 5, test: a => a.dog, hint: r => `Bring your dog on ${r} more trip${r === 1 ? '' : 's'}` },
  { e: '👨‍👩‍👧', name: 'Family day', n: 1, test: a => a.familyMode, hint: () => 'Finish a trip with family mode on' },
  { e: '🎨', name: 'Mix it up', n: 3, key: a => a.type, hint: r => `Try ${r} more kind${r === 1 ? '' : 's'} of day` },
  { e: '🚗', name: 'Long hauler', n: 1, test: a => schedule(a).km >= 160.9, hint: () => `Finish a trip with ${imperial() ? '100+ mi' : '160+ km'} of driving` },
  { e: '⭐', name: 'Perfect day', n: 1, test: a => a.rating === 5, hint: () => 'Give a trip 5 stars' },
  // Photos can be added after the trip, so this one has no earned date.
  { e: '📸', name: 'Shutterbug', n: 1, test: a => a.photoCount > 0, noDate: true, hint: () => 'Add photos to a finished trip' },
];

// Works out every badge from the finished, non-example trips, oldest first, so the trip that reaches
// the target gives the date earned.
function badgeList() {
  const done = state.adventures.filter(a => a.status === 'done' && !a.example).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  return BADGE_DEFS.map(b => {
    const seen = new Set();
    let count = 0, on = null;
    for (const a of done) {
      if (b.test && !b.test(a)) continue;
      if (b.key) { const k = b.key(a); if (seen.has(k)) continue; seen.add(k); }
      if (++count === b.n) on = a.date;
    }
    const got = count >= b.n;
    return { ...b, got, on: got && !b.noDate ? on : null, left: b.n - count };
  });
}

function badgesCard() {
  const list = badgeList(), got = list.filter(b => b.got).length;
  return `<section class="card">
    <div class="card-head"><h2>Badges</h2><span class="small muted">${got} of ${list.length} earned</span></div>
    <ul class="badges">${list.map(b => `<li class="badge ${b.got ? 'got' : ''}">
      <span class="badge-e" aria-hidden="true">${b.e}</span>
      <b>${b.name}</b>
      <small>${b.got ? (b.on ? fmtDate(b.on, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Earned') : esc(b.hint(b.left))}</small>
      ${b.got && !b.on ? '' : `<span class="sr-only">${b.got ? 'Earned' : 'Locked'}</span>`}
    </li>`).join('')}</ul>
  </section>`;
}
