'use strict';
// ---------- Golden hour: soft light for photos after sunrise and before sunset ----------
// Golden hour is when the sun is between about -4° and +6°; blue hour is just before and after it (-6° to -4°).
// Worked out on the phone with the sun math in stars.js (skyAlt, skySun, skyOffset). No network calls.

// Stops worth timing for the light: sights whose name sounds like a view, or anything the map tags as a viewpoint.
const GOLD_VIEW = /viewpoint|overlook|vista|\bpoint\b|bridge|falls|\barch(es)?\b|lake|peak|\bviews?\b|lookout|summit/i;
const goldSpot = (adv, s) => {
  const tags = adv.research?.details?.[s.place?.osm];
  return !!s.place && (tags?.tourism === 'viewpoint' || (s.cat === 'sight' && GOLD_VIEW.test(s.name || '')));
};

// The day's windows for a place, in minutes from local midnight. A window is null when the sun never crosses
// those heights that day (far north in summer or winter).
function goldenTimes(place, date, off) {
  const [y, mo, dd] = date.split('-').map(Number);
  const at = min => Date.UTC(y, mo - 1, dd) + min * 6e4 - off * 1000;
  const sun = [];
  for (let min = 0; min <= 1440; min += 5) sun.push([min, skyAlt(skySun, at(min), place.lat, place.lon)]);
  // Every time the sun passes height h, going up (morning) or down (evening).
  const cross = (h, rising) => {
    for (let i = 1; i < sun.length; i++) {
      const [m0, a0] = sun[i - 1], [m1, a1] = sun[i];
      if (rising ? a0 < h && a1 >= h : a0 >= h && a1 < h) return Math.round(m0 + (m1 - m0) * (h - a0) / (a1 - a0));
    }
    return null;
  };
  const win = (a, b) => a != null && b != null && a < b ? [a, b] : null;
  return {
    amBlue: win(cross(-6, true), cross(-4, true)), am: win(cross(-4, true), cross(6, true)),
    pm: win(cross(6, false), cross(-4, false)), pmBlue: win(cross(-4, false), cross(-6, false)),
  };
}

// "4:12–4:51 PM", dropping the first AM/PM when both ends share it.
function goldRange([a, b]) {
  const x = fmtTime(a), y = fmtTime(b);
  return x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)}–${y}` : `${x}–${y}`;
}
const goldOf = (adv, place) => goldenTimes(place, adv.date, skyOffset(adv));

// A line or two under sunrise and sunset in the weather card. Blank without a date or place.
function goldenLine(adv) {
  const place = mainStop(adv)?.place || located(adv).at(-1)?.place || adv.origin;
  if (!adv.date || !place) return '';
  const g = goldOf(adv, place), both = (a, b) => [a, b].filter(Boolean).map(goldRange).join(' and ');
  const gold = both(g.am, g.pm), blue = both(g.amBlue, g.pmBlue);
  if (!gold) return '';
  return `<p class="small muted gold-line">📷 <b>Golden hour</b> ${gold}${blue ? `<br>🔵 <b>Blue hour</b> ${blue}` : ''}</p>`;
}

// A tip for a view stop that just misses golden light when the plan could reach it.
// Skipped when it's out of reach: too early for the start time, or more than 2 hours from the visit.
function goldenAlerts(adv) {
  if (!adv.date || adv.status === 'done') return [];
  const sch = schedule(adv), start = toMin(adv.start);
  let best = null, drive = 0;
  adv.stops.forEach((s, i) => {
    const r = sch.rows[i];
    drive += r.drive;  // the soonest you could reach this stop is the drives before it, skipping the stays
    if (!goldSpot(adv, s)) return;
    const g = goldOf(adv, s.place);
    for (const w of [g.am, g.pm]) {
      if (!w) continue;
      if (r.arrive < w[1] && r.depart > w[0]) return;  // already there in golden light
      const gap = r.depart <= w[0] ? w[0] - r.depart : r.arrive - w[1];
      if (gap > 120 || start + drive > w[1] - 15) continue;  // too far off, or can't get there in time
      if (!best || gap < best.gap) best = { s, w, gap };
    }
  });
  if (!best) return [];
  const by = Math.floor(best.w[0] / 5) * 5;
  return [{ lv: 'info', ic: '📷', t: `Arrive at <b>${esc(best.s.name)}</b> by ${fmtTime(by)} for golden light (until ${fmtTime(best.w[1])}).` }];
}
