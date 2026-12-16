'use strict';
// "Year in review" on the You screen: a year's finished trips summed up, with a text version to share.
// Like the badges, it's all worked out from the saved trips each time and nothing is stored.

const yearDone = () => state.adventures.filter(a => a.status === 'done' && !a.example && a.date);
const tripYear = a => a.date.slice(0, 4);
const thisYear = () => todayStr().slice(0, 4);
const tripCount = n => `${n} trip${n === 1 ? '' : 's'}`;

// This year, plus every other year with a finished trip, newest first.
const yearChoices = () => [...new Set([thisYear(), ...yearDone().map(tripYear)])].sort().reverse();
// The year being looked at. Falls back to this year if its last trip was deleted.
const yearPicked = () => yearChoices().includes(ui.year) ? ui.year : thisYear();

// Trips, driving and ratings are counted the same way as the totals at the top of You.
function yearStats(year) {
  const trips = yearDone().filter(a => tripYear(a) === year);
  const routes = trips.map(schedule).filter(s => s.routed);
  // The best day: highest rating, and the latest one if a few tie.
  const rated = trips.filter(a => a.rating).sort((a, b) => b.rating - a.rating || b.date.localeCompare(a.date));
  const kinds = {}; trips.forEach(a => { if (TYPES[a.type]) kinds[a.type] = (kinds[a.type] || 0) + 1; });
  const most = Math.max(0, ...Object.values(kinds));
  return {
    year, count: trips.length, km: routes.reduce((n, s) => n + s.km, 0), routed: routes.length,
    best: rated[0] || null, ties: rated.filter(a => a.rating === rated[0].rating).length - 1,
    kinds: Object.keys(kinds).filter(k => kinds[k] === most), most,
    // A badge belongs to the year of the trip that reached its target. Shutterbug has no date, so it's never here.
    badges: badgeList().filter(b => b.on && b.on.slice(0, 4) === year),
  };
}

// The kind of day done most: one winner, a two or three way tie, or no favorite at all.
function yearKind(y) {
  const names = y.kinds.map(k => TYPES[k].label);
  if (!names.length) return null;
  if (names.length > 3) return { e: '🎨', t: 'A bit of everything', s: 'No single favorite' };
  if (names.length > 1) return { e: TYPES[y.kinds[0]].e, t: names.join(', '), s: `Tied at ${tripCount(y.most)} each` };
  return { e: TYPES[y.kinds[0]].e, t: names[0], s: y.count === 1 ? 'Your kind of day' : `Your most common day: ${y.most} of ${tripCount(y.count)}` };
}

function yearCheer(y) {
  const now = y.year === thisYear();
  if (y.count === 1) return now ? 'One down. Where to next?' : 'One trip, and it counts!';
  if (y.count < 5) return now ? 'Off to a good start!' : 'Some good days out!';
  return y.count < 12 ? 'You got out there!' : 'My wheels are still spinning!';
}

function yearCard() {
  const years = yearChoices(), y = yearStats(yearPicked()), now = y.year === thisYear(), kind = yearKind(y);
  const row = (e, t, s) => `<li><span class="yr-e" aria-hidden="true">${e}</span><div><b>${t}</b>${s ? `<small>${s}</small>` : ''}</div></li>`;
  const picker = years.length > 1 ? `<div class="chips" role="group" aria-label="Year">${years.map(v => `<button class="chip ${v === y.year ? 'on' : ''}" data-act="yr-pick" data-y="${esc(v)}">${esc(v)}</button>`).join('')}</div>` : '';
  const body = !y.count ? pipNote(`<p class="small muted">No finished trips in ${esc(y.year)} yet. Rate a trip when you get home and it lands here.</p>`, 'sleepy') : `
    <div class="yr-top">${pip('wink', 'bob')}<div><b class="yr-big">${tripCount(y.count)}</b><span>${yearCheer(y)}</span></div></div>
    <ul class="yr-rows">
      ${y.km ? row('🚗', `${dist(y.km)} of driving`, y.routed < y.count ? `From the planned routes of ${y.routed} of ${tripCount(y.count)}` : 'From your planned routes') : ''}
      ${y.best ? row('⭐', `<a href="#/a/${esc(y.best.id)}">${esc(y.best.title || 'Your top day')}</a>`, `Top-rated day: ${y.best.rating} of 5 stars, ${fmtDate(y.best.date, { month: 'short', day: 'numeric' })}${y.ties ? ` (${y.ties} more tied)` : ''}`) : row('⭐', 'No ratings yet', 'Rate a trip to crown your best day')}
      ${kind ? row(kind.e, kind.t, kind.s) : ''}
      ${y.badges.length ? row('🏅', `${y.badges.length} badge${y.badges.length === 1 ? '' : 's'} earned`, y.badges.map(b => `${b.e}&nbsp;${b.name.replace(/ /g, '&nbsp;')}`).join(' · ')) : ''}
    </ul>
    <button class="btn block" data-act="yr-share">📨 Share my ${esc(y.year)}</button>`;
  return `<section class="card" id="year">
    <div class="card-head"><h2>Year in review</h2><span class="small muted">${esc(y.year)}${now ? ' so far' : ''}</span></div>
    ${picker}${body}
  </section>`;
}

// What gets shared: totals only. Trip titles stay out because they usually name the place.
function yearText(y) {
  const kind = yearKind(y);
  return [`My ${y.year} in day trips${y.year === thisYear() ? ' so far' : ''} 🚐`, `🗓️ ${tripCount(y.count)}`,
    y.km && `🚗 ${dist(y.km)} of driving`,
    y.best && `⭐ Top-rated day: ${y.best.rating} of 5 stars${TYPES[y.best.type] ? ` (${TYPES[y.best.type].label})` : ''}`,
    kind && `${kind.e} ${y.kinds.length > 3 ? kind.t : `Most common: ${kind.t}`}`,
    y.badges.length && `🏅 Badges earned: ${y.badges.map(b => b.name).join(', ')}`,
    'Planned with Planerr'].filter(Boolean).join('\n');
}

// The phone's share sheet, or a copy if there isn't one or it won't open.
async function shareYear() {
  const y = yearStats(yearPicked()), text = yearText(y);
  if (navigator.share) {
    try { await navigator.share({ title: `My ${y.year} in day trips`, text }); return; }
    catch (err) { if (err.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into a message.'); }
  catch (err) { toast('Couldn’t share that. Try again.'); }
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="yr-"]');
  if (!el) return;
  if (el.dataset.act === 'yr-pick') { ui.year = el.dataset.y; rerenderKeep(); }
  else if (el.dataset.act === 'yr-share') shareYear();
});
