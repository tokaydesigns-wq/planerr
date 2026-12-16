'use strict';
// What you really spent: entries on adv.spent = [{ id, amt, cat, note, stopId, at, paidBy }],
// compared with the estimate from budget(). Used on the live screen, the plan page, the recap and the share text.

// `fuel` reads as Charging in electric car mode; entries keep the same saved category either way.
const SPEND_CATS = { food: ['🍽️', 'Food'], tickets: ['🎟️', 'Tickets'], get fuel() { return electric() ? ['⚡', 'Charging'] : ['⛽', 'Fuel']; }, parking: ['🅿️', 'Parking'], shopping: ['🛍️', 'Shopping'], other: ['✨', 'Other'] };

const spentList = adv => Array.isArray(adv.spent) ? adv.spent : [];
const spentTotal = adv => spentList(adv).reduce((a, e) => a + num(e.amt), 0);

// The estimate split into the same categories as the entries. Food stops count as food, other stop costs as tickets.
function estimateByCat(adv) {
  const b = budget(adv), out = { food: b.food, tickets: 0, fuel: b.fuel, parking: 0, shopping: 0, other: 0 };
  adv.stops.forEach(s => { out[s.cat === 'food' ? 'food' : 'tickets'] += num(s.cost); });
  return out;
}
function spentByCat(adv) {
  const out = { food: 0, tickets: 0, fuel: 0, parking: 0, shopping: 0, other: 0 };
  spentList(adv).forEach(e => { out[SPEND_CATS[e.cat] ? e.cat : 'other'] += num(e.amt); });
  return out;
}

// One friendly line: how the real spend compares with the estimate.
function spendVerdict(adv) {
  const est = estimateByCat(adv), act = spentByCat(adv);
  const total = Object.values(est).reduce((a, n) => a + n, 0), real = spentTotal(adv), diff = Math.round(real) - Math.round(total);
  if (diff === 0) return 'Right on your estimate. Nicely planned!';
  if (diff < 0) return `${money(-diff)} under your estimate. Nice!`;
  const worst = Object.keys(act).sort((a, b) => (act[b] - est[b]) - (act[a] - est[a]))[0];
  return `${money(diff)} over your estimate${act[worst] - est[worst] > 0 ? `, mostly ${SPEND_CATS[worst][1].toLowerCase()}` : ''}.`;
}

// Short money amounts for plain text: $12.50 keeps its cents, $12 doesn't.
const moneyExact = n => { const c = Math.round(n * 100) / 100; return '$' + c.toLocaleString(undefined, c % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {}); };

// ---------- splitting costs ----------
// adv.split = { names: ['You', 'Sam', ...], kids: false }. names[i] is adult i (0 is you); blank means the default.
// An entry's paidBy is an adult's index (0 = you). Kids only get a share when split.kids is on.
const splitOf = adv => adv.split || { names: [], kids: false };
const splitKids = adv => adv.familyMode ? state.family.kids : [];
const adultName = (adv, i) => String(splitOf(adv).names[i] || '').trim() || (i ? `Person ${i + 1}` : 'You');
const isGroup = adv => adv.people > 1;
const payerOf = (adv, e) => Number.isInteger(e.paidBy) && e.paidBy < adv.people ? e.paidBy : 0;

// Everyone who shares the cost: adults, then kids if they're in. Each has a name and what they paid, in cents.
function splitPeople(adv) {
  const out = Array.from({ length: adv.people }, (_, i) => ({ name: adultName(adv, i), you: i === 0, paid: 0 }));
  spentList(adv).forEach(e => { out[payerOf(adv, e)].paid += Math.round(num(e.amt) * 100); });
  if (splitOf(adv).kids) splitKids(adv).forEach(k => out.push({ name: k.name || 'Kid', paid: 0 }));
  return out;
}

// Even shares to the cent (the first few people take any leftover cents, so it adds up exactly),
// then the payments: whoever owes most pays whoever is owed most, until everyone's even.
function settleUp(adv) {
  const people = splitPeople(adv), total = people.reduce((a, p) => a + p.paid, 0), n = people.length;
  people.forEach((p, i) => { p.share = Math.floor(total / n) + (i < total % n ? 1 : 0); p.bal = p.paid - p.share; });
  const owe = people.filter(p => p.bal < 0).map(p => ({ p, c: -p.bal })), get = people.filter(p => p.bal > 0).map(p => ({ p, c: p.bal }));
  const pays = [];
  while (owe.length && get.length) {
    owe.sort((a, b) => b.c - a.c); get.sort((a, b) => b.c - a.c);
    const c = Math.min(owe[0].c, get[0].c);
    pays.push({ from: owe[0].p, to: get[0].p, cents: c });
    owe[0].c -= c; get[0].c -= c;
    if (!owe[0].c) owe.shift();
    if (!get[0].c) get.shift();
  }
  return { people, total, pays };
}

const cents = c => moneyExact(c / 100);
// "Sam pays you $24.50", "You pay Sam $24.50" or "Sam pays Alex $24.50".
const payLine = x => `${x.from.name} ${x.from.you ? 'pay' : 'pays'} ${x.to.you ? 'you' : x.to.name} ${cents(x.cents)}`;

// Plain text for the Copy / Share button.
function settleText(adv) {
  const { people, total, pays } = settleUp(adv);
  return [`${adv.title || 'Our trip'}: settle up`, `Total ${cents(total)}, split ${people.length} ways.`,
    ...people.map(p => `${p.name}: paid ${cents(p.paid)}, share ${cents(p.share)}`), '',
    ...(pays.length ? pays.map(payLine) : ['All square. Nobody owes anything.'])].join('\n');
}

// Who's going (editable names), each person's share and the payments to even up.
function settleCard(adv) {
  const { people, total, pays } = settleUp(adv), kids = splitKids(adv), open = ui.spSplitNames === adv.id;
  const names = Array.from({ length: adv.people }, (_, i) => `<label class="field"><span>${i ? `Person ${i + 1}` : 'You'}</span><input type="text" maxlength="24" data-sp-name="${i}" placeholder="${i ? `Person ${i + 1}` : 'You'}" value="${esc(splitOf(adv).names[i] || '')}"></label>`).join('');
  return `<div class="sp-settle" id="sp-settle">
    <div class="card-head"><h3>Settle up</h3><button class="btn sm" data-act="sp-names">${open ? 'Done' : 'Edit names'}</button></div>
    ${open ? `<div class="sp-names">${names}</div>` : ''}
    ${kids.length ? `<label class="check"><input type="checkbox" data-sp-kids ${splitOf(adv).kids ? 'checked' : ''}><span>Kids get a share too<small>Off: only the adults split the cost.</small></span></label>` : ''}
    ${total ? `<div class="sp-people">${people.map(p => `<div class="sp-person"><b>${esc(p.name)}</b><span class="small muted">paid ${cents(p.paid)} · share ${cents(p.share)}</span></div>`).join('')}</div>
    <div class="sp-pays">${pays.length ? pays.map(x => `<p class="sp-pay">💸 ${esc(payLine(x))}</p>`).join('') : '<p class="sp-pay">✅ All square. Nobody owes anything.</p>'}</div>
    <button class="btn block" data-act="sp-settle-share">📋 Share settle up</button>` : '<p class="small muted">Log what each person paid and Planerr works out who owes who.</p>'}
  </div>`;
}

// Estimated vs actual: overall and per category, as simple bars.
function spendSummary(adv) {
  if (!spentList(adv).length) return '';
  const est = estimateByCat(adv), act = spentByCat(adv);
  const estTotal = Object.values(est).reduce((a, n) => a + n, 0), real = spentTotal(adv);
  const top = Math.max(1, ...Object.keys(act).map(k => Math.max(est[k], act[k])));
  const rows = Object.keys(SPEND_CATS).filter(k => est[k] >= 1 || act[k] > 0).map(k => `
    <div class="sp-row"><span class="sp-name">${SPEND_CATS[k][0]} ${SPEND_CATS[k][1]}</span><span class="sp-nums">${moneyExact(act[k])} <span class="muted">${est[k] >= 1 ? `of ~${money(est[k])}` : 'unplanned'}</span></span>
      <div class="sp-bars"><div class="sp-est" style="width:${est[k] / top * 100}%"></div><div class="sp-act ${act[k] > est[k] + 0.5 ? 'over' : ''}" style="width:${act[k] / top * 100}%"></div></div></div>`).join('');
  return `<section class="card sp-summary"><h2>Estimated vs actual</h2>
    <div class="grid2"><div><span class="label">Estimated</span><div class="wx-temp">${money(estTotal)}</div></div><div><span class="label">Actually spent</span><div class="wx-temp">${moneyExact(real)}</div></div></div>
    <p class="sp-verdict"><b>${spendVerdict(adv)}</b></p>
    <div class="sp-rows">${rows}</div>
    <p class="sp-key small muted"><span class="sp-dot est"></span> estimate <span class="sp-dot act"></span> actual</p>
  </section>`;
}

// The add / edit form, open when ui.spend matches this trip. Values live in ui.spend so a re-render keeps them.
function spendForm(adv) {
  const f = ui.spend;
  const stops = adv.stops.map(s => `<option value="${s.id}" ${f.stopId === s.id ? 'selected' : ''}>${esc(s.name || 'Stop')}</option>`).join('');
  return `<div class="sp-form" id="sp-form">
    <label class="field"><span>Amount</span><input type="text" inputmode="decimal" id="sp-amt" placeholder="0.00" autocomplete="off" value="${esc(f.amt)}"></label>
    <div class="chips" role="radiogroup" aria-label="Category">${Object.entries(SPEND_CATS).map(([k, [e, l]]) => `<button type="button" class="chip ${f.cat === k ? 'on' : ''}" role="radio" aria-checked="${f.cat === k}" data-act="sp-cat" data-cat="${k}">${e} ${l}</button>`).join('')}</div>
    <label class="field"><span>Note (optional)</span><input type="text" id="sp-note" maxlength="80" placeholder="Lunch at the boardwalk" value="${esc(f.note)}"></label>
    ${isGroup(adv) ? `<label class="field"><span>Paid by</span><select id="sp-paid">${Array.from({ length: adv.people }, (_, i) => `<option value="${i}" ${f.paidBy === i ? 'selected' : ''}>${esc(adultName(adv, i))}</option>`).join('')}</select></label>` : ''}
    ${adv.stops.length ? `<label class="field"><span>Which stop? (optional)</span><select id="sp-stop"><option value="">Not tied to a stop</option>${stops}</select></label>` : ''}
    <div class="row"><button class="btn primary" style="flex:1" data-act="sp-save">${f.id ? 'Save changes' : 'Add spend'}</button><button class="btn" data-act="sp-cancel">Cancel</button></div>
  </div>`;
}

// The spending card: running total, entries and the add form.
function spendCard(adv) {
  const list = spentList(adv), est = Math.round(budget(adv).total), open = ui.spend?.advId === adv.id;
  const stopName = id => adv.stops.find(s => s.id === id)?.name;
  return `<section class="card" id="spend">
    <div class="card-head"><h2>What you spent</h2>${open ? '' : '<button class="btn sm" data-act="sp-new">＋ Add spend</button>'}</div>
    <p class="sp-total"><b>${moneyExact(spentTotal(adv))}</b> spent of ~${money(est)} estimated</p>
    ${open ? spendForm(adv) : ''}
    ${list.length ? `<div class="list">${list.map(e => `<div class="li" style="grid-template-columns:44px 1fr auto"><div class="ic">${SPEND_CATS[e.cat]?.[0] || '✨'}</div><div class="main"><b>${moneyExact(num(e.amt))} · ${SPEND_CATS[e.cat]?.[1] || 'Other'}</b><span class="small muted">${esc([isGroup(adv) && `Paid by ${adultName(adv, payerOf(adv, e))}`, e.note, stopName(e.stopId)].filter(Boolean).join(' · ')) || '&nbsp;'}</span></div>
        <div class="acts"><button class="icon-btn" data-act="sp-edit" data-eid="${e.id}" aria-label="Edit">✎</button><button class="icon-btn" data-act="sp-del" data-eid="${e.id}" aria-label="Delete" style="color:var(--bad)">🗑</button></div></div>`).join('')}</div>`
      : open ? '' : '<p class="small muted">Nothing logged yet. Tap “Add spend” whenever you pay for something.</p>'}
    ${isGroup(adv) ? settleCard(adv) : ''}
  </section>`;
}

// Plain-text lines for the shared recap.
function spendText(adv) {
  if (!spentList(adv).length) return [];
  const act = spentByCat(adv);
  const parts = Object.keys(SPEND_CATS).filter(k => act[k] > 0).map(k => `${SPEND_CATS[k][1].toLowerCase()} ${moneyExact(act[k])}`);
  return [`Spent ${moneyExact(spentTotal(adv))} (estimated ${money(budget(adv).total)}): ${parts.join(', ')}. ${spendVerdict(adv)}`];
}

// Copy what's typed into ui.spend so a re-render (picking a category) doesn't lose it.
function captureSpend() {
  if (!ui.spend || !$('#sp-amt')) return;
  ui.spend.amt = $('#sp-amt').value; ui.spend.note = $('#sp-note').value; ui.spend.stopId = $('#sp-stop')?.value || '';
  if ($('#sp-paid')) ui.spend.paidBy = +$('#sp-paid').value;
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="sp-"]');
  if (!el) return;
  const { id } = parseRoute(), adv = id && advById(id);
  if (!adv) return;
  const redraw = () => rerenderKeep();
  const act = el.dataset.act;
  if (act === 'sp-new') {
    const cur = adv.stops.find(s => !s.done);
    ui.spend = { advId: adv.id, id: null, amt: '', cat: 'food', note: '', stopId: cur?.id || '', paidBy: 0 };
    redraw(); $('#sp-amt')?.focus();
  } else if (act === 'sp-edit') {
    const x = spentList(adv).find(s => s.id === el.dataset.eid); if (!x) return;
    ui.spend = { advId: adv.id, id: x.id, amt: String(x.amt), cat: x.cat, note: x.note || '', stopId: x.stopId || '', paidBy: payerOf(adv, x) };
    redraw(); $('#spend')?.scrollIntoView({ block: 'center' });
  } else if (act === 'sp-cat') {
    captureSpend(); ui.spend.cat = el.dataset.cat; redraw();
  } else if (act === 'sp-cancel') {
    ui.spend = null; redraw();
  } else if (act === 'sp-del') {
    if (!confirm('Delete this spend entry?')) return;
    adv.spent = spentList(adv).filter(s => s.id !== el.dataset.eid);
    if (ui.spend?.id === el.dataset.eid) ui.spend = null;
    save(); redraw(); toast('Deleted');
  } else if (act === 'sp-save') {
    captureSpend();
    const amt = Math.round(num(String(ui.spend.amt).replace(',', '.')) * 100) / 100;
    if (!amt) { toast('Type how much you spent.'); $('#sp-amt')?.focus(); return; }
    const entry = { amt, cat: ui.spend.cat, note: ui.spend.note.trim(), stopId: ui.spend.stopId || '', paidBy: ui.spend.paidBy || 0 };
    adv.spent = spentList(adv);
    if (ui.spend.id) Object.assign(adv.spent.find(s => s.id === ui.spend.id) || {}, entry);
    else adv.spent.push({ id: uid(), ...entry, at: Date.now() });
    ui.spend = null; save(); redraw(); toast('Saved');
  } else if (act === 'sp-names') {
    ui.spSplitNames = ui.spSplitNames === adv.id ? null : adv.id; redraw();
  } else if (act === 'sp-settle-share') shareSettle(adv);
});

async function shareSettle(adv) {
  const text = settleText(adv);
  try {
    if (navigator.share) await navigator.share({ title: adv.title || 'Settle up', text });
    else { await navigator.clipboard.writeText(text); toast('Copied. Paste it into a message.'); }
  } catch (err) { if (err.name !== 'AbortError') toast('Couldn’t share that. Try again.'); }
}

// Names and the kids toggle save as soon as they change.
document.addEventListener('change', e => {
  const t = e.target;
  if (!t.matches('[data-sp-name], [data-sp-kids]')) return;
  const adv = advById(parseRoute().id); if (!adv) return;
  adv.split = { ...splitOf(adv), names: [...splitOf(adv).names] };
  if (t.matches('[data-sp-kids]')) adv.split.kids = t.checked;
  else adv.split.names[+t.dataset.spName] = t.value.trim();
  save(); rerenderKeep();
});
