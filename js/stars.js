'use strict';
// ---------- Stargazing: moon, darkness and clouds for trips that run past sunset ----------
// Shown on plans that end after sunset and on day 1 of a weekend trip (a night away).
// The sun and moon are worked out here with standard low-precision formulas (good to a few minutes);
// only the cloud cover comes from the network, in the same Open-Meteo request as the weather card.

const SKY_RAD = Math.PI / 180, SKY_TILT = 23.4397 * SKY_RAD;
const STAR_GEAR = 'Red flashlight, warm layers, a blanket';

// Days since noon on 1 Jan 2000 (UTC) for a time in milliseconds.
const skyDays = ms => ms / 864e5 - 10957.5;
const skyRA = (l, b) => Math.atan2(Math.sin(l) * Math.cos(SKY_TILT) - Math.tan(b) * Math.sin(SKY_TILT), Math.cos(l));
const skyDec = (l, b) => Math.asin(Math.sin(b) * Math.cos(SKY_TILT) + Math.cos(b) * Math.sin(SKY_TILT) * Math.sin(l));

// Where the sun is in the sky (right ascension and declination).
function skySun(d) {
  const M = SKY_RAD * (357.5291 + 0.98560028 * d);
  const C = SKY_RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + SKY_RAD * 102.9372 + Math.PI;
  return { ra: skyRA(L, 0), dec: skyDec(L, 0) };
}
// Where the moon is, plus its distance in km.
function skyMoon(d) {
  const L = SKY_RAD * (218.316 + 13.176396 * d), M = SKY_RAD * (134.963 + 13.064993 * d), F = SKY_RAD * (93.272 + 13.229350 * d);
  const l = L + SKY_RAD * 6.289 * Math.sin(M), b = SKY_RAD * 5.128 * Math.sin(F);
  return { ra: skyRA(l, b), dec: skyDec(l, b), dist: 385001 - 20905 * Math.cos(M) };
}
// Height above the horizon in degrees for something at (ra, dec), seen from lat/lon at time ms.
function skyAlt(body, ms, lat, lon) {
  const d = skyDays(ms), c = body(d), phi = lat * SKY_RAD;
  const H = SKY_RAD * (280.16 + 360.9856235 * d) + lon * SKY_RAD - c.ra;
  return Math.asin(Math.sin(phi) * Math.sin(c.dec) + Math.cos(phi) * Math.cos(c.dec) * Math.cos(H)) / SKY_RAD;
}

// How much of the moon is lit (0–1) and where it is in its cycle (0 new, .25 first quarter, .5 full, .75 last quarter).
function moonPhase(ms) {
  const d = skyDays(ms), s = skySun(d), m = skyMoon(d), sunKm = 149598000;
  const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
  const inc = Math.atan2(sunKm * Math.sin(phi), m.dist - sunKm * Math.cos(phi));
  const angle = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra), Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
  return { lit: (1 + Math.cos(inc)) / 2, cycle: 0.5 + 0.5 * inc * (angle < 0 ? -1 : 1) / Math.PI };
}
const MOON_NAMES = [[0.03, '🌑', 'New moon'], [0.22, '🌒', 'Waxing crescent'], [0.28, '🌓', 'First quarter'], [0.47, '🌔', 'Waxing gibbous'],
  [0.53, '🌕', 'Full moon'], [0.72, '🌖', 'Waning gibbous'], [0.78, '🌗', 'Last quarter'], [0.97, '🌘', 'Waning crescent'], [1.01, '🌑', 'New moon']];
// Named by how lit it is near new and full (it looks that way for a day or so either side), otherwise by the cycle.
const moonName = ph => ph.lit < 0.03 ? MOON_NAMES[0] : ph.lit > 0.97 ? MOON_NAMES[4] : MOON_NAMES.find(([top]) => ph.cycle < top);

// The night's numbers for a place and date. Times are minutes from midnight local time on the trip date,
// so the small hours of the next morning come out above 1440. `off` is the place's UTC offset in seconds.
function skyNight(place, date, off) {
  const [y, mo, dd] = date.split('-').map(Number);
  const at = min => Date.UTC(y, mo - 1, dd) + min * 6e4 - off * 1000;
  // Walk from noon to noon in 10-minute steps and note each time a body crosses a height.
  const sun = [], moon = [];
  for (let min = 720; min <= 2160; min += 10) {
    sun.push([min, skyAlt(skySun, at(min), place.lat, place.lon)]);
    moon.push([min, skyAlt(skyMoon, at(min), place.lat, place.lon)]);
  }
  const cross = (rows, h, rising) => {
    for (let i = 1; i < rows.length; i++) {
      const [m0, a0] = rows[i - 1], [m1, a1] = rows[i];
      if (rising ? a0 < h && a1 >= h : a0 >= h && a1 < h) return Math.round(m0 + (m1 - m0) * (h - a0) / (a1 - a0));
    }
    return null;
  };
  const dark = cross(sun, -18, false), dawn = dark != null ? cross(sun.filter(([m]) => m > dark), -18, true) : null;
  // The moon's centre at about +0.125° is when its top edge meets the horizon (allowing for parallax and refraction).
  const rise = cross(moon, 0.125, true), set = cross(moon, 0.125, false);
  // Is the moon up for most of the first four dark hours? That's when people actually look.
  const from = dark ?? cross(sun, -12, false) ?? 1320, look = moon.filter(([m]) => m >= from && m <= from + 240);
  const upShare = look.length ? look.filter(([, a]) => a > 0).length / look.length : 0;
  return { dark, dawn, rise, set, upShare, sunset: cross(sun, -0.833, false), phase: moonPhase(at(1320)) };
}

// The place's UTC offset: from the forecast when there is one, otherwise this phone's for that date.
const skyOffset = adv => wxDay(adv)?.utc_offset_seconds ?? -new Date(adv.date + 'T12:00').getTimezoneOffset() * 60;
// Where you'll be after dark: tonight's stay on a weekend day 1, otherwise the main stop.
const skyPlace = adv => adv.finish || mainStop(adv)?.place || located(adv).at(-1)?.place || adv.origin || null;

// Does this plan get a stargazing card? Night away, or the day ends after sunset.
function skyWanted(adv) {
  if (!adv.date || adv.status === 'done' || !skyPlace(adv)) return false;
  if (adv.trip?.day === 1) return true;
  const ss = sunsetMin(adv) ?? skyNight(skyPlace(adv), adv.date, skyOffset(adv)).sunset;
  return ss != null && schedule(adv).home > ss;
}

// Average evening cloud cover (%) from the forecast, from about dark until 11 PM. Null without one.
function skyClouds(adv, from) {
  const cc = wxDay(adv)?.hourly?.cloud_cover;
  if (!cc) return null;
  const start = Math.min(Math.max(Math.floor((from ?? 1260) / 60), 18), 22);
  const v = cc.slice(start, 24).filter(x => x != null);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

// The whole picture for a plan: numbers, a one-line verdict and whether the night looks good.
function skyReport(adv) {
  if (!skyWanted(adv)) return null;
  const place = skyPlace(adv), n = skyNight(place, adv.date, skyOffset(adv));
  const clouds = skyClouds(adv, n.dark), lit = Math.round(n.phase.lit * 100);
  const bright = n.phase.lit >= 0.5 && n.upShare > 0.5;
  const after = n.dark != null ? ` after ${fmtTime(n.dark)}` : '';
  let verdict, good = false;
  if (clouds != null && clouds >= 70) verdict = 'Cloudy, so stars are unlikely.';
  else if (bright) verdict = n.set != null && n.set > (n.dark ?? 1260) && n.set < 1800 ? `Bright moon until it sets at ${fmtTime(n.set)}, then darker skies.` : 'Bright moon tonight, so only the brightest stars.';
  else if (clouds != null && clouds >= 35) verdict = `Some clouds tonight, but gaps may show stars${after}.`;
  else {
    good = true;
    const moon = n.phase.lit < 0.1 ? 'new moon' : n.upShare <= 0.5 ? 'the moon out of the way' : 'a thin moon';
    verdict = `Great night for stars: ${moon}${clouds != null ? ' and clear skies' : ''}${after}.`;
  }
  return { place, n, clouds, lit, verdict, good };
}

// A glow tip when tonight is near a big city: the start is a city within ~40 km, or the place is a city itself.
function skyGlow(adv, place) {
  if (place.kind === 'city') return `${esc(place.label)} is a city, so its lights hide fainter stars. A short drive out helps.`;
  const o = adv.origin;
  if (o?.kind === 'city' && haversine(o, place) < 40) return `You're close to ${esc(o.label)}, so city glow may wash out the sky that way. Face away from it.`;
  return '';
}

// Gear for a good night out. Read by gearList (core.js) so it joins the packing list.
const starGear = adv => skyReport(adv)?.good ? [STAR_GEAR] : [];

function starsCard(adv) {
  const r = skyReport(adv);
  if (!r) return '';
  const { n } = r, [, icon, name] = moonName(n.phase);
  // Only moonrise and moonset between sunset and dawn matter tonight.
  const night = t => t != null && t >= (n.sunset ?? 1020) - 30 && t <= (n.dawn ?? 1800);
  const moonTimes = [night(n.rise) ? `rises ${fmtTime(n.rise)}` : '', night(n.set) ? `sets ${fmtTime(n.set)}` : ''].filter(Boolean).join(' · ')
    || (n.upShare === 0 ? 'stays down all evening' : n.upShare === 1 ? 'is up all evening' : '');
  const home = schedule(adv).home, glow = skyGlow(adv, r.place);
  const rows = [
    [icon, `<b>${name}</b>, ${r.lit}% lit${moonTimes ? `<small>Moon ${moonTimes}</small>` : ''}`],
    ['🌌', n.dark != null ? `<b>Dark from ${fmtTime(n.dark)}</b><small>${!adv.trip && home < n.dark ? `You're due back at ${fmtTime(home)}, so look up once you're home.` : 'When the sky is fully dark and the most stars show.'}</small>`
      : '<b>It won’t get fully dark tonight</b><small>Summer twilight lasts all night this far north. The brightest stars still show.</small>'],
    ['☁️', r.clouds != null ? `<b>${r.clouds}% cloud cover</b> in the evening` : `<b>Cloud forecast not ready</b><small>${daysUntil(adv.date) > 15 ? 'It shows up about 16 days before.' : 'Check again closer to the day.'}</small>`],
    glow ? ['🏙️', glow] : null,
    r.good ? ['🎒', `<b>Bring:</b> ${STAR_GEAR.toLowerCase()}.`] : null,
  ].filter(Boolean);
  return `<section class="card" id="stars">
    <div class="card-head"><h2>Stargazing tonight</h2><span class="muted small">${esc(r.place.label)}</span></div>
    <p class="sky-verdict ${r.good ? 'good' : ''}">${r.verdict}</p>
    <div class="list">${rows.map(([ic, t]) => `<div class="li sky-row"><div class="ic" aria-hidden="true">${ic}</div><span>${t}</span></div>`).join('')}</div>
  </section>`;
}
