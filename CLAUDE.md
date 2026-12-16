# Planerr: notes for Claude

Planerr is a phone web app (installable PWA) for planning day-trip adventures. It's live at
https://tokaydesigns-wq.github.io/planerr/ and GitHub Pages deploys it straight from `main`,
so **anything merged to `main` goes live within a minute or two.**

The owner isn't a developer. Write to them in plain language, show what changed (screenshots
help), and say clearly what you did and didn't test.

## Working rules

- **Never push to `main`.** Work on a branch and open a pull request for the owner to review.
- **Free sources only, no API keys.** The app has no server and every file is public, so a key
  would be exposed. Paid services (Google Places, AI chat) were offered and declined for now.
- No build step and no frameworks. Plain HTML, CSS and JavaScript, loaded as classic scripts.
- Match the surrounding code: short functions, a comment above anything non-obvious, the same
  naming and density. Keep user-facing text short, friendly and specific.
- Test at phone width before calling anything done (see Testing).

## How the app is put together

`index.html` loads the scripts in this order. They share globals, so order matters for anything
that runs at load time:

| File | What's in it |
| --- | --- |
| `config.js` | Supabase settings for the community feed (blank, so the feed is off) |
| `js/core.js` | Helpers, constants (`TYPES`, `CATS`, `CUISINES`, `DIETS`, `AGE_BANDS`), saved state, schedule/budget/alerts, opening-hours parser `hoursOn` |
| `js/services.js` | All network calls (`API.*`), the `nominatim()` queue, `research(adv)` that fills `adv.research`, community feed |
| `js/closures.js` | Closure checks: `closedInfo(tags, date)`, `seasonRisk(elev, date)`, `API.access` (roads in, elevation, snow), "It's closed" reports |
| `js/art.js` | Cartoon SVG art: Pip the camper-van mascot, home banner, scene decorations |
| `js/ui.js` | Router, every screen function, the main click handler (`data-act`) |
| `js/ideas.js` | Trip-idea generator (Wikidata candidates → drive → weather → closures → food → photos) and the plan detail page |
| `js/chat.js` | "Plan with Pip" chat: keyword parser `parseTrip()` that fills the trip-idea settings |
| `js/trails.js` | Recommended trails for hikes (`API.trails`, `trailsCard`) |
| `js/gas.js` | Last gas and restroom stops on long drives (`gasCard`, `adv.research.gas`) |
| `js/charge.js` | Electric car mode, the "I drive an electric car" setting on You (`electric()`, `state.profile.electric`, `evCost`): chargers along long drives (`chargeCard`, `adv.research.charge`) and charging costs. gas.js hands over to it when the setting is on |
| `js/tides.js` | Tide times at coastal stops and the low-tide nudge (`tideCard`, `tideAlerts`, `adv.research.tides`) |
| `js/fires.js` | Active wildfires near a plan's stops or drive, for trips in the next 10 days (`firesCard`, `fireAlerts`, `adv.research.fires`, refreshed after 6 hours) |
| `js/avalanche.js` | Avalanche danger at mountain stops, for winter trips in the next 10 days (`avalancheCard`, `avAlerts`, `adv.research.avalanche`, refreshed after 2 hours). Feed times are UTC. Missing data must never read as safe |
| `js/badges.js` | Badges on You, worked out from finished trips (`BADGE_DEFS`, `badgesCard`). Nothing stored |
| `js/year.js` | "Year in review" on You: a year's trips, driving, top day, most common kind and badges, with a text to share (`yearStats`, `yearCard`, `yearText`). Nothing stored. Uses `badgeList` |
| `js/stars.js` | "Stargazing tonight" on evening and weekend-night plans: moon phase and rise/set, darkness, clouds (`skyReport`, `starsCard`). No network calls of its own |
| `js/golden.js` | Golden and blue hour times (`goldenTimes`, `goldenLine` in the weather card) and the viewpoint arrival tip (`goldenAlerts`). Uses the sun math in stars.js |
| `js/wildlife.js` | "Wildlife you might see" near outdoor stops in the trip's month, and the family scavenger hunt (`wildCard`, `adv.research.wildlife`, ticks in `adv.hunt`) |
| `js/bestday.js` | "A better day?" on plans in the next two weeks: scores every forecast day for the trip type and offers a one-tap move (`bestCard`, `adv.research.best`, refreshed after 6 hours). Off for weekend trips |
| `js/photos.js` | Trip photo albums per stop, stored in IndexedDB, plus the full-screen viewer |
| `styles.css` | Everything visual. Colors are tokens on `:root` with dark-mode overrides |
| `sw.js` | Offline cache |

- **Routing:** `#/home`, `#/ideas`, `#/idea/N`, `#/chat`, `#/new`, `#/edit/ID`, `#/a/ID` (plan),
  `#/brief/ID`, `#/live/ID`, `#/rate/ID`, `#/explore`, `#/family`, `#/you`. `render()` rebuilds `#app`.
- **Clicks:** elements carry `data-act="..."`. ui.js has the main switch. ideas.js (`idea-*`),
  chat.js (`chat-*`), photos.js (`ph-*`), trails.js and closures.js have their own listeners.
- **Saved data:** one object in `localStorage['planerr.app.v1']`. When you add a field, give it a
  default in `loadState()` (core.js) so older saved data still works. Photos are in IndexedDB
  (`planerr-photos`), not localStorage.

## Data sources (all free, no keys)

- Photon (photon.komoot.io): place search, trail names
- Nominatim (nominatim.openstreetmap.org): restaurants, opening hours, trail shapes, road tags.
  **Max 1 request a second**. Always go through `nominatim(params, path)` in services.js, which queues.
- OSRM (router.project-osrm.org): drive times and routes
- Open-Meteo: weather, snow depth, elevation, and the marine API (sea level, used to tell if a stop is on the ocean)
- NOAA CO-OPS (api.tidesandcurrents.noaa.gov): tide predictions from the nearest US station
- NIFC WFIGS on ArcGIS (services3.arcgis.com, `WFIGS_Incident_Locations_Current`): active US wildfires, one box query per plan
- avalanche.org (api.avalanche.org, `map-layer`): US avalanche forecast zones and danger ratings, Colorado included. Always name and link the avalanche center, and don't show a rating past its end time
- iNaturalist (api.inaturalist.org): species spotted near outdoor stops. Show only Creative Commons photos, with credits
- Wikipedia and Wikidata: photos, descriptions, trip-idea candidates
- Overpass: often overloaded, so it's only a backup (and for family spots)
- OpenStreetMap tiles (tile.openstreetmap.org): the adventure map on You. Light use only, and keep the © OpenStreetMap credit

## Adding or changing files

- New script: add it to `index.html` **and** to `SHELL` in `sw.js`.
- Any release: bump `CACHE` in `sw.js` (`planerr-vN`) so phones pick up the new version.

## Testing

```bash
python -m http.server 8123
```

Open http://localhost:8123 and check:

- Phone width (375px), light **and** dark mode, no sideways scrolling
  (`document.documentElement.scrollWidth` should equal the window width).
- The screens you touched, plus a quick pass over Home, Trip ideas (generate from a real town),
  a plan page, and the browser console for errors.
- A 504 or timeout from Overpass in the console is expected. The app falls back.
- If you can't run a browser, say so in the PR instead of claiming it works.

## Commits and pull requests

- One topic per PR, with a short title in plain words.
- In the PR description: what changed, why, how you tested it, and anything left undone.
