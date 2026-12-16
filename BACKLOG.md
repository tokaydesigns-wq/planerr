# Planerr to-do list

Add ideas anywhere in **Inbox**: a sentence is enough. The nightly agent picks the top unchecked
item from **Up next** (or a bug it found), does it on a branch, opens a pull request and moves the
item to **In review**. Merge the pull request to put it live, then tick it off under **Done**.

Tags: `[bug]` something broken · `[feature]` new section or ability · `[polish]` looks or wording ·
`[needs-owner]` needs an account, a decision or something only the owner can do (the agent skips these).

## Inbox

- (add new ideas here)

## Up next

## In review

- [ ] Thunderstorm warnings for hikes and other outdoor stops
- [ ] Split costs on group trips: who paid, settle up, share it
- [ ] Stargazing card for evening trips and weekend nights (moon, darkness, clouds)
- [ ] Tide times for coastal stops, with a low-tide nudge for tide pools
- [ ] Wind and gust warnings for exposed hikes and water stops
- [ ] Wildfire warnings near a plan's stops or drive
- [ ] Golden hour times in the weather card, and a nudge to reach viewpoints in golden light
- [ ] Wildlife you might see at outdoor stops, with a kids' scavenger hunt in family mode

## Needs the owner

- [ ] `[needs-owner]` Google "temporarily closed" status and in-app Google reviews need a Google Cloud account with billing (Places API). Declined for now.
- [ ] `[needs-owner]` Pip as a real AI chat needs a paid AI account and a small server to hold the key. Declined for now; Pip stays keyword-based.

## Known limits (not bugs)

- Reports count phones, not people: someone who clears their browser data can report the same post again.
- Free map data misses some closures. For example, Brainard Lake Road (to Mount Audubon) isn't tagged as seasonal, so the elevation check is what catches it.
- Trail lengths count pieces within about 4 miles of the stop; a trail that runs off that area gets one wider lookup (up to about 12 miles), for the first 3 such trails only.
- Photos live on the phone; they're only backed up when you use Export backup on the You page.

## Done

- [x] Electric car mode: chargers on long drives instead of gas, and charging costs (#55)
- [x] Avalanche danger ratings on winter mountain trips (#54)
- [x] A better day? Suggest moving a plan when another day's forecast is clearly better (#53)
- [x] Year in review on the You screen, with a message to share (#52)
- [x] Wildlife you might see at outdoor stops, with a kids' scavenger hunt in family mode (#51)
- [x] Golden hour times in the weather card, and a nudge to reach viewpoints in golden light (#50)
- [x] Wildfire warnings near a plan's stops or drive (#49)
- [x] Wind and gust warnings for exposed hikes and water stops (#48)
- [x] Tide times for coastal stops, with a low-tide nudge for tide pools (#47)
- [x] Stargazing card for evening trips and weekend nights (moon, darkness, clouds) (#46)
- [x] Split costs on group trips: who paid, settle up, share it (#45)
- [x] Thunderstorm warnings for hikes and other outdoor stops (#44)
- [x] Fill short days: trip ideas add a nearby park or garden (#43)
- [x] Badges on the You screen (#42)
- [x] Gas reminder on trip day (#41)
- [x] Gas and restrooms on long drives (#40)
- [x] Swap the night's stay on a weekend idea (#39)
- [x] Adventure map: route lines for each trip (#38)
- [x] Always bring list (#37)
- [x] Weekend trips: two-day ideas with a night away (#36)
- [x] Trip day! leave-time card on Home (#35)
- [x] Bringing the dog: dog-friendly trip ideas and plan warnings (#34)
- [x] Your adventure map on the You screen (#33)
- [x] Air quality and smoke warnings on plans (#32)
- [x] Ready for tomorrow? card on Home the day before a trip (#31)
- [x] Share Planerr button (#30)
- [x] Want to go list: save trip ideas and Explore posts for later (#29)
- [x] Feedback box on the You screen (#28)
- [x] Anonymous visitor count, with an off switch (#27)
- [x] Easier with screen readers, keyboards and big text (#26)
- [x] Short welcome for first-time users (#25)
- [x] Log what you really spent and compare it with the estimate (#24)
- [x] Rain plan B: indoor swaps on wet-forecast days (#23)
- [x] Trip ideas faster, especially repeat searches (#22)
- [x] Send a plan to family as a link (#21)
- [x] Tools to review reported community posts (#20)
- [x] Backups: last backup date, a Home reminder, and fuller restore (#19)
- [x] Add to calendar button on plan pages (#18)
- [x] Trip recap: Share and Print buttons, and a Recap link on past adventure cards (#16)
- [x] "Somewhere new" skips places from your past adventures (#15)
- [x] Favor well-known places in trip ideas (#13)
- [x] Check the road in for every stop, not just the main one (#14)
- [x] Report button on Explore posts (hidden for everyone after 3 reports)
- [x] Backup file includes trip photos
- [x] Trip recap: one scrolling story per finished adventure
- [x] Community feed switched on (Supabase): shared adventures show on Explore
- [x] Wider lunch search: about 9 km out before falling back to "Lunch near…"
- [x] Pip understands more phrasings and asks one follow-up question (dog, not too hot, somewhere new, backup plans)
- [x] Count the whole trail: trails that run past the ~4 mile search area get one wider lookup
- [x] Mark out-and-back trails (Trails, second slice)
- [x] Show which trails are loops (first slice of the Trails item)
- [x] Trip ideas about twice as fast (25 s → about 11 s)
- [x] Google reviews button on restaurants and trails
- [x] Cartoon art (Pip), home banner, polished look
- [x] Restaurants from Nominatim (Overpass kept as backup)
- [x] Plan with Pip chat
- [x] Recommended trails for hikes
- [x] Trip photo albums per stop
- [x] Closure checks: roads in, snowed-in peaks, seasonal restaurants, "It's closed" reports
