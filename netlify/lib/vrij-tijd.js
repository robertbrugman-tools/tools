// Tijdhulpjes voor de afspraaklink. Alles draait in Nederlandse tijd (Europe/Amsterdam),
// zonder extra bibliotheek: Intl rekent de zomer- en wintertijd voor ons uit.

const TZ = 'Europe/Amsterdam'
const MIN = 60 * 1000
const UUR = 60 * MIN
const DAG = 24 * UUR

const dtf = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

function onderdelen(epoch) {
  const p = {}
  for (const x of dtf.formatToParts(new Date(epoch))) p[x.type] = x.value
  return p
}

// Verschil tussen Nederlandse tijd en UTC op dit moment, in milliseconden.
function offsetMs(epoch) {
  const p = onderdelen(epoch)
  const alsUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return alsUtc - Math.floor(epoch / 1000) * 1000
}

// '2026-11-25' + '10:15' (Nederlandse tijd) naar epoch-milliseconden.
function lokaalNaarEpoch(datum, hhmm) {
  const [y, m, d] = datum.split('-').map(Number)
  const [h, mi] = hhmm.split(':').map(Number)
  const gok = Date.UTC(y, m - 1, d, h, mi)
  let e = gok - offsetMs(gok)
  e = gok - offsetMs(e) // tweede ronde voor de overgang van zomer- naar wintertijd
  return e
}

function pad(n) { return (n < 10 ? '0' : '') + n }

// epoch naar { datum: 'YYYY-MM-DD', tijd: 'HH:MM' } in Nederlandse tijd.
function epochNaarLokaal(epoch) {
  const p = onderdelen(epoch)
  return { datum: `${p.year}-${p.month}-${p.day}`, tijd: `${p.hour}:${p.minute}` }
}

function vandaag(nu) { return epochNaarLokaal(nu).datum }

function plusDagen(datum, n) {
  const [y, m, d] = datum.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

// 1 = maandag ... 7 = zondag
function dagVanWeek(datum) {
  const [y, m, d] = datum.split('-').map(Number)
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return w === 0 ? 7 : w
}

function datumsTussen(van, tot) {
  const uit = []
  let d = van
  for (let i = 0; i < 400 && d <= tot; i++) { uit.push(d); d = plusDagen(d, 1) }
  return uit
}

const DAGNAMEN = { 1: 'Ma', 2: 'Di', 3: 'Wo', 4: 'Do', 5: 'Vr', 6: 'Za', 7: 'Zo' }
const DAGNAMEN_LANG = { 1: 'Maandag', 2: 'Dinsdag', 3: 'Woensdag', 4: 'Donderdag', 5: 'Vrijdag', 6: 'Zaterdag', 7: 'Zondag' }
const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
const MAANDEN_LANG = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']

function labelKort(datum) { // 'Wo 25 nov'
  const [, m, d] = datum.split('-').map(Number)
  return `${DAGNAMEN[dagVanWeek(datum)]} ${d} ${MAANDEN[m - 1]}`
}
function labelLang(datum) { // 'Woensdag 25 november'
  const [, m, d] = datum.split('-').map(Number)
  return `${DAGNAMEN_LANG[dagVanWeek(datum)]} ${d} ${MAANDEN_LANG[m - 1]}`
}

function geldigeDatum(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}
function geldigeTijd(s) { return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s) }
function naarMin(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
function vanMin(min) { return `${pad(Math.floor(min / 60))}:${pad(min % 60)}` }

module.exports = {
  TZ, MIN, UUR, DAG, lokaalNaarEpoch, epochNaarLokaal, vandaag, plusDagen, dagVanWeek, datumsTussen,
  labelKort, labelLang, geldigeDatum, geldigeTijd, naarMin, vanMin, pad, DAGNAMEN,
}
