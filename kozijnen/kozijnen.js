'use strict'
// Effect van de kozijnen op de warmtevraag. Elke maand na de plaatsing wordt vergeleken met dezelfde
// kalendermaand in eerdere jaren, bij gelijke buitentemperatuur (rechte lijn door de oude dagen van die maand).
const PLAATSING = '2026-06-15', MAANDEN = ['', 'januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
const $ = id => document.getElementById(id)
const f = (x, n = 0) => (x == null || !isFinite(x) ? '–' : x.toLocaleString('nl-NL', { minimumFractionDigits: n, maximumFractionDigits: n }))
const pct = x => (Math.round(x * 100) > 0 ? '+' : Math.round(x * 100) < 0 ? '−' : '') + Math.abs(Math.round(x * 100)) + '%'
const maand = d => +d.d.slice(5, 7), dag = d => +d.d.slice(8), winter = d => { const j = +d.d.slice(0, 4) - (maand(d) < 7 ? 1 : 0); return j + '/' + String(j + 1).slice(2) }
const som = (X, k) => X.reduce((a, d) => a + d[k], 0), gem = (X, k) => { const Y = X.filter(d => d[k] !== null); return Y.length ? som(Y, k) / Y.length : null }

// r: [uur, warmte pomp Wh, stroom Wh, warmte ketel Wh, gas, buiten, binnen, ingesteld, ...]
function perDag(rijen) {
  const ams = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' }), m = new Map(), nu = ams.format(Date.now())
  const g = l => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null)
  for (const r of rijen) {
    const d = ams.format(r[0] * 3600000), x = m.get(d) || { d, n: 0, warmte: 0, t: [], i: [], s: [] }
    x.n++; x.warmte += (r[1] + r[3]) / 1000
    if (r[5] !== null) x.t.push(r[5]); if (r[6] !== null) x.i.push(r[6]); if (r[7] !== null) x.s.push(r[7])
    m.set(d, x)
  }
  return [...m.values()].filter(x => x.d < nu && x.d >= '2023-09-01' && x.n >= 23 && x.t.length >= 20).map(x => ({ d: x.d, warmte: x.warmte, buiten: g(x.t), binnen: g(x.i), ingesteld: g(x.s) }))
}
function lijn(X) {
  const mx = som(X, 'buiten') / X.length, my = som(X, 'warmte') / X.length; let a = 0, b = 0
  for (const d of X) { a += (d.buiten - mx) ** 2; b += (d.buiten - mx) * (d.warmte - my) }
  const h = a ? b / a : 0; return t => Math.max(0, my + h * (t - mx))
}
const verwacht = (oud, nieuw) => { const l = lijn(oud); return nieuw.reduce((s, d) => s + l(d.buiten), 0) }
// paren: [[oude dagen, nieuwe dagen], ...] per kalendermaand
const effect = paren => { let w = 0, v = 0; for (const [o, n] of paren) { w += som(n, 'warmte'); v += verwacht(o, n) } return { w, v, e: w / v - 1 } }
let zaad = 7
const kans = () => { zaad = zaad + 0x6D2B79F5 | 0; let t = Math.imul(zaad ^ zaad >>> 15, 1 | zaad); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const trek = X => X.map(() => X[Math.floor(kans() * X.length)])
function bereik(paren) { const u = []; for (let i = 0; i < 1500; i++) u.push(effect(paren.map(([o, n]) => [trek(o), trek(n)])).e); u.sort((a, b) => a - b); return [u[37], u[1462]] }

let grafiek, keuze
function toon(D) {
  const na = D.filter(d => d.d >= PLAATSING && (maand(d) >= 10 || maand(d) <= 4)), delen = []
  for (const s of [...new Set(na.map(d => d.d.slice(0, 7)))]) {
    const n = na.filter(d => d.d.startsWith(s)), m = maand(n[0]), laatste = Math.max(...n.map(dag))
    const o = D.filter(d => d.d < PLAATSING && maand(d) === m && dag(d) <= laatste)
    if (n.length >= 7 && o.length >= 20) delen.push({ s, m, n, o, naam: MAANDEN[m] + ' ' + s.slice(0, 4), laatste })
  }
  $('stand').textContent = 'Bijgewerkt t/m ' + D[D.length - 1].d.split('-').reverse().join('-') + '.'
  if (!delen.length) { $('zin').textContent = 'Er zijn nog te weinig stookdagen.'; return }
  const paren = delen.map(x => [x.o, x.n]), t = effect(paren), b = bereik(paren), zeker = b[1] < 0
  $('groot').textContent = pct(t.e); $('groot').classList.toggle('onzeker', !zeker)
  $('zin').textContent = zeker ? `Het huis heeft ongeveer ${Math.abs(Math.round(t.e * 100))}% minder warmte nodig.` : 'Het verschil is nog niet zeker.'
  $('marge').textContent = `Waarschijnlijk tussen ${pct(b[1])} en ${pct(b[0])}. Sinds oktober 2026 scheelt dat ongeveer ${f(Math.round((t.v - t.w) / 10) * 10)} kWh warmte.`
  $('maanden').innerHTML = '<tr><th>Maand</th><th>Verschil</th><th>Marge</th><th>Verwacht</th><th>Werkelijk</th><th>Buiten</th><th>Dagen</th></tr>' + delen.map(x => {
    const e = effect([[x.o, x.n]]), g = bereik([[x.o, x.n]])
    return `<tr><td>${x.naam}</td><td class="sterk">${pct(e.e)}</td><td>${pct(g[1])} tot ${pct(g[0])}</td><td>${f(e.v)} kWh</td><td>${f(e.w)} kWh</td><td>${f(gem(x.n, 'buiten'), 1)}°</td><td>${x.n.length}</td></tr>`
  }).join('')

  // Controle: elke oude winter tegen de andere oude winters, zelfde maanden en dagen.
  const kal = [...new Map(delen.map(x => [x.m, x])).values()], oud = kal.flatMap(x => x.o), rij = (naam, X, e, nu) =>
    `<tr${nu ? ' class="nu"' : ''}><td>${naam}</td><td>${pct(e)}</td><td>${f(gem(X, 'ingesteld'), 1)}°</td><td>${f(gem(X, 'binnen'), 1)}°</td><td>${f(gem(X, 'buiten'), 1)}°</td></tr>`
  const winters = [...new Set(oud.map(winter))].sort()
  $('controle').innerHTML = '<tr><th>Winter</th><th>Afwijking</th><th>Thermostaat</th><th>Binnen</th><th>Buiten</th></tr>' + winters.map(w => {
    const p = kal.map(x => [x.o.filter(d => winter(d) !== w), x.o.filter(d => winter(d) === w)]).filter(([o, n]) => o.length > 9 && n.length)
    return rij(w, oud.filter(d => winter(d) === w), effect(p).e)
  }).join('') + rij('Na de kozijnen', delen.flatMap(x => x.n), t.e, true)

  keuze = keuze || delen[delen.length - 1].s
  $('kies').innerHTML = delen.map(x => `<button data-s="${x.s}" aria-pressed="${x.s === keuze}">${x.naam}</button>`).join('')
  $('kies').querySelectorAll('button').forEach(k => { k.onclick = () => { keuze = k.dataset.s; $('kies').querySelectorAll('button').forEach(z => z.setAttribute('aria-pressed', z === k)); teken(delen.find(x => x.s === keuze)) } })
  teken(delen.find(x => x.s === keuze))
}
function teken(x) {
  const reeks = (X, label, c) => {
    const l = lijn(X), t = X.map(d => d.buiten), a = Math.min(...t), z = Math.max(...t), P = Array.from({ length: 25 }, (_, i) => a + (z - a) * i / 24)
    return [{ type: 'scatter', label, data: X.map(d => ({ x: d.buiten, y: d.warmte, d: d.d })), backgroundColor: c + 'b0', pointRadius: 4 }, { type: 'line', label: 'lijn', data: P.map(q => ({ x: q, y: l(q) })), borderColor: c, borderWidth: 2.5, pointRadius: 0, pointHitRadius: 0 }]
  }
  if (grafiek) grafiek.destroy()
  Chart.defaults.locale = 'nl-NL'; Chart.defaults.color = '#5d686d'
  grafiek = new Chart($('grafiek'), { data: { datasets: [...reeks(x.o, 'Vóór de kozijnen, ' + MAANDEN[x.m], '#c9782f'), ...reeks(x.n, 'Na de kozijnen, ' + x.naam, '#0f7a6c')] },
    options: { responsive: true, maintainAspectRatio: false, animation: false,
      scales: { x: { type: 'linear', title: { display: true, text: 'Buitentemperatuur (°C)' }, grid: { color: '#eeeee9' } }, y: { beginAtZero: true, title: { display: true, text: 'Warmte per dag (kWh)' }, grid: { color: '#eeeee9' } } },
      plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxHeight: 8, padding: 16, filter: i => i.text !== 'lijn' } },
        tooltip: { filter: i => i.dataset.type === 'scatter', callbacks: { label: c => c.raw.d.split('-').reverse().join('-') + ': ' + f(c.raw.y, 1) + ' kWh bij ' + f(c.raw.x, 1) + '°' } } } } })
}

;(async () => {
  const sb = supabase.createClient(QUATT_DB.url, QUATT_DB.sleutel), { data: { session } } = await sb.auth.getSession()
  if (!session) { $('login').hidden = false; return }
  const { data, error } = await sb.rpc('quatt_uren_lees', { p_vanaf: 0 }), D = Array.isArray(data) ? perDag(data) : []
  if (error || !D.length) {
    $('loginTekst').textContent = error && error.message === 'Geen toegang' ? 'Dit account heeft geen toegang tot deze gegevens.' : 'De gegevens zijn nu niet beschikbaar. Probeer het later opnieuw.'
    $('login').hidden = false; return
  }
  $('inhoud').hidden = false; toon(D)
})()
