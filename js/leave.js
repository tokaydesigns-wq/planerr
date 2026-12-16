// ---------- Leave-time nudge: a "time to go" card on Home on the morning of a trip ----------
// Counts down to the planned leave time, suggests leaving earlier when a stop opens later or a weekend
// trailhead fills up, and once you're running late shows what that changes. Built from the plan's own
// schedule and research; nothing is sent anywhere. Updates itself every half minute while Home is open.

// The first real (not example) trip planned for today that hasn't started yet.
const todayTrip = () => state.adventures.find(a => a.status === 'planned' && !a.example && daysUntil(a.date) === 0);

// The same plan as if you left at `start` (minutes), so its times and hours checks can be compared.
const leavingAt = (adv, start) => schedule({ ...adv, start: `${Math.floor(start / 60)}:${start % 60}` });

// Stops that would be shut when you got there (or close before you finish) if you left at `start`.
function hoursTrouble(adv, start) {
  const sch = leavingAt(adv, start);
  return adv.stops.map((s, i) => {
    const oh = adv.research?.details?.[s.place?.osm]?.opening_hours;
    const h = oh && hoursOn(oh, adv.date), v = h && visitStatus(h, sch.rows[i].arrive, sch.rows[i].depart);
    return v === 'outside' || v === 'closes' ? { s, v, h, arrive: sch.rows[i].arrive } : null;
  }).filter(Boolean);
}

// A better leave time, if there's a clear one: wait for the first stop to open, or beat the weekend trailhead rush.
function leaveTip(adv) {
  const leave = toMin(adv.start), sch = schedule(adv), i = adv.stops.findIndex(s => s.place);
  if (i < 0) return '';
  const s = adv.stops[i], arrive = sch.rows[i].arrive;
  const oh = adv.research?.details?.[s.place.osm]?.opening_hours, h = oh && hoursOn(oh, adv.date);
  const opens = h?.status === 'open' && h.ranges ? Math.min(...h.ranges.map(r => r[0])) : null;
  if (opens != null && arrive < opens) return `<b>${esc(s.name)}</b> opens at ${fmtTime(opens)}, so you could leave as late as <b>${fmtTime(leave + opens - arrive)}</b>.`;
  const day = new Date(adv.date + 'T12:00').getDay();
  if (s.cat === 'hike' && (day === 0 || day === 6) && arrive > 9 * 60)
    return `Trailhead parking often fills by mid-morning on weekends. Leave by <b>${fmtTime(leave - (arrive - 8 * 60 - 30))}</b> to get there around 8:30.`;
  return '';
}

function leaveCard() {
  const adv = todayTrip();
  if (!adv) return '';
  const leave = toMin(adv.start), now = nowMin(), late = now - leave;
  const plan = schedule(adv);
  if (now > plan.home) return ''; // The day's plan is over; no point nagging.
  const first = adv.stops.find(s => s.place);
  const rows = [];
  if (late <= 0) {
    rows.push(['⏰', late > -90 ? `Leave in <b>${fmtDur(-late)}</b>, at ${fmtTime(leave)}${adv.origin ? ` from ${esc(adv.origin.label)}` : ''}.`
      : `Leave at <b>${fmtTime(leave)}</b>${adv.origin ? ` from ${esc(adv.origin.label)}` : ''}. That’s ${fmtDur(-late)} from now.`]);
    const tip = leaveTip(adv);
    if (tip) rows.push(['💡', tip]);
    if (first && plan.rows[0]) rows.push(['🚗', `You’d reach <b>${esc(first.name)}</b> around ${fmtTime(plan.rows[adv.stops.indexOf(first)].arrive)} and ${beHome(adv)} about ${fmtTime(plan.home)}.`]);
  } else if (late <= 10) {
    rows.push(['🚗', `Time to go! You planned to leave at ${fmtTime(leave)}.`]);
  } else {
    // Running late: replay the day from now and say what moves.
    const sch = leavingAt(adv, now);
    rows.push(['⏰', `You’re <b>${fmtDur(late)}</b> behind your ${fmtTime(leave)} start.`]);
    if (first) rows.push(['🚗', `Leaving now, you’d reach <b>${esc(first.name)}</b> around ${fmtTime(sch.rows[adv.stops.indexOf(first)].arrive)} and ${beHome(adv)} about <b>${fmtTime(sch.home)}</b>.`]);
    // Only the hours problems that being late causes, not ones the plan already had.
    const before = new Set(hoursTrouble(adv, leave).map(x => x.s.id));
    hoursTrouble(adv, now).filter(x => !before.has(x.s.id)).forEach(x => rows.push(['🕒', x.v === 'outside'
      ? `<b>${esc(x.s.name)}</b> would be shut when you got there (${fmtTime(x.arrive)}). Hours: ${esc(x.h.text)}.`
      : `<b>${esc(x.s.name)}</b> closes before you’d finish there. Hours: ${esc(x.h.text)}.`]));
    if (adv.end && sch.home > toMin(adv.end)) rows.push(['✂️', `That’s past your ${fmtTime(toMin(adv.end))} goal. Shorten or skip a stop with Edit stops.`]);
  }
  const gas = gasNudge(adv);
  if (gas) rows.push([gas.ic || '⛽', gas.t]);
  return `<section class="card evening" id="leave-card">
    <div><h2>🚐 Trip day!</h2><p class="small muted evening-trip">${esc(adv.title)}</p></div>
    <div class="list">${rows.map(([ic, t]) => `<div class="li" style="grid-template-columns:44px 1fr"><div class="ic" aria-hidden="true">${ic}</div><span>${t}</span></div>`).join('')}</div>
    <p class="small muted">Drive times don’t include traffic, so allow a few extra minutes on busy roads.</p>
    <div class="row"><a class="btn primary" style="flex:1" href="#/brief/${adv.id}">Start briefing</a>${late > 10 ? `<a class="btn" style="flex:1" href="#/edit/${adv.id}">Edit stops</a>` : `<a class="btn" style="flex:1" href="#/a/${adv.id}">See plan</a>`}</div>
  </section>`;
}

// Keep the countdown current while Home is open. Only the card is redrawn, so the rest of the screen stays put.
setInterval(() => {
  const el = document.getElementById('leave-card');
  if (!el) return;
  const html = leaveCard();
  if (!html) { el.remove(); return; }
  const t = document.createElement('template'); t.innerHTML = html.trim();
  if (t.content.firstChild.innerHTML !== el.innerHTML) el.replaceWith(t.content.firstChild);
}, 30000);
