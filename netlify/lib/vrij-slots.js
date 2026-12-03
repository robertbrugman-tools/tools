// Rekent uit wanneer je vrij bent. Zuivere functies, zonder opslag of netwerk, zodat ze goed te testen zijn.
//
// Vrij = werkweek van de uitnodiging + extra momenten
//        min bezette tijd uit je agenda's (met pauze eromheen)
//        min lopende en bevestigde aanvragen (met pauze eromheen)
//        min momenten die je zelf hebt weggehaald
//        min alles wat te kort van tevoren is.

const T = require('./vrij-tijd')

const STAP = 15 * T.MIN

function samenvoegen(lijst) {
  const s = lijst.filter((x) => x.e > x.s).sort((a, b) => a.s - b.s)
  const uit = []
  for (const x of s) {
    const l = uit[uit.length - 1]
    if (l && x.s <= l.e) l.e = Math.max(l.e, x.e)
    else uit.push({ s: x.s, e: x.e })
  }
  return uit
}

function aftrekken(vrij, weg) {
  const w = samenvoegen(weg)
  const uit = []
  for (const v of vrij) {
    let s = v.s
    for (const x of w) {
      if (x.e <= s) continue
      if (x.s >= v.e) break
      if (x.s > s) uit.push({ s, e: x.s })
      s = Math.max(s, x.e)
      if (s >= v.e) break
    }
    if (s < v.e) uit.push({ s, e: v.e })
  }
  return uit
}

function rondBinnen(iv) {
  const s = Math.ceil(iv.s / STAP) * STAP
  const e = Math.floor(iv.e / STAP) * STAP
  return { s, e }
}

function uitbreiden(lijst, ms) { return lijst.map((x) => ({ s: x.s - ms, e: x.e + ms })) }

function wegNaarIntervals(weg) {
  return (weg || []).map((w) => ({ s: T.lokaalNaarEpoch(w.datum, w.van), e: T.lokaalNaarEpoch(w.datum, w.tot) }))
}

// uitnodiging: { van, tot (datums), duurMin, week: { '1': {van,tot} }, extra: [{datum,van,tot}], weg: [{datum,van,tot}] }
// opties: { nu, bufferMin, aanloopUren, busy: [{s,e}], geblokkeerd: [{s,e}], negeerWeg }
function berekenDagen(uitnodiging, opties) {
  const nu = opties.nu
  const duur = uitnodiging.duurMin * T.MIN
  const buffer = (opties.bufferMin || 0) * T.MIN
  const vroegst = nu + (opties.aanloopUren || 0) * T.UUR
  const start = uitnodiging.van > T.vandaag(nu) ? uitnodiging.van : T.vandaag(nu)
  const einde = uitnodiging.tot
  const bezet = uitbreiden(opties.busy || [], buffer).concat(uitbreiden(opties.geblokkeerd || [], buffer))
  const weg = opties.negeerWeg ? [] : wegNaarIntervals(uitnodiging.weg)
  const extra = uitnodiging.extra || []
  const dagen = []

  for (const datum of T.datumsTussen(start, einde)) {
    const basis = []
    const dag = uitnodiging.week && uitnodiging.week[String(T.dagVanWeek(datum))]
    if (dag) basis.push({ s: T.lokaalNaarEpoch(datum, dag.van), e: T.lokaalNaarEpoch(datum, dag.tot) })
    const extraVandaag = []
    for (const x of extra) {
      if (x.datum === datum) {
        const iv = { s: T.lokaalNaarEpoch(datum, x.van), e: T.lokaalNaarEpoch(datum, x.tot) }
        basis.push(iv); extraVandaag.push(iv)
      }
    }
    let vrij = samenvoegen(basis)
    vrij = aftrekken(vrij, [{ s: -Infinity, e: vroegst }])
    vrij = aftrekken(vrij, bezet)
    vrij = aftrekken(vrij, weg)
    const blokken = []
    for (const iv of vrij) {
      const r = rondBinnen(iv)
      if (r.e - r.s < duur) continue
      const van = T.epochNaarLokaal(r.s).tijd
      const tot = T.epochNaarLokaal(r.e).tijd
      blokken.push({
        s: r.s, e: r.e, van, tot, minuten: Math.round((r.e - r.s) / T.MIN),
        extra: extraVandaag.some((x) => x.s < r.e && x.e > r.s),
      })
    }
    dagen.push({ datum, label: T.labelKort(datum), labelLang: T.labelLang(datum), blokken })
  }
  return dagen
}

// Mogelijke starttijden in een blok, om het kwartier.
function starttijden(blok, duurMin) {
  const uit = []
  for (let s = blok.s; s + duurMin * T.MIN <= blok.e; s += STAP) uit.push(T.epochNaarLokaal(s).tijd)
  return uit
}

// Past dit moment nog helemaal in een vrij blok?
function isVrij(dagen, datum, start, duurMin) {
  const dag = dagen.find((d) => d.datum === datum)
  if (!dag) return false
  const s = T.lokaalNaarEpoch(datum, start)
  const e = s + duurMin * T.MIN
  if (s % STAP !== 0) return false
  return dag.blokken.some((b) => s >= b.s && e <= b.e)
}

// "3 uur vrij", "1,5 uur vrij"
function vrijTekst(minuten) {
  if (minuten % 60 === 0) return `${minuten / 60} uur vrij`
  if (minuten < 60) return `${minuten} minuten vrij`
  return `${String(minuten / 60).replace('.', ',')} uur vrij`
}

module.exports = { samenvoegen, aftrekken, berekenDagen, starttijden, isVrij, vrijTekst, wegNaarIntervals }
