// De kern van de afspraaklink: instellingen, agenda's, uitnodigingen en aanvragen.
// Opslagsleutels in de Blobs-opslag "vrij":
//   instellingen            werkweek, pauze, minimale aanlooptijd, wachttijd en je agenda-bronnen (links versleuteld)
//   busy/<bronId>           laatst gelezen bezette tijd per agenda (alleen begin en einde)
//   uitnodiging/<token>     een uitnodiging (het token is ook het stuk achter /vrij/ in de link)
//   aanvraag/<id>           een aanvraag van een bezoeker

const T = require('./vrij-tijd')
const S = require('./vrij-slots')
const ICS = require('./vrij-ics')
const M = require('./vrij-mail')
const G = require('./vrij-google')
const { lijst, versleutel, ontsleutel, nieuwId, maakToken } = require('./vrij-store')

const VERS_MS = 5 * T.MIN          // zo oud mag de agenda zijn als iemand je link opent
const STRENG_MS = 60 * 1000        // zo oud mag hij zijn bij een aanvraag
const MAX_VEROUDERD_MS = 60 * T.MIN // ouder dan dit laten we niemand een moment reserveren

class Fout extends Error { constructor(code, bericht, extra) { super(bericht); this.code = code; Object.assign(this, extra || {}) } }

function standaardWeek() {
  const w = {}
  for (let d = 1; d <= 7; d++) w[d] = { aan: d <= 5, van: '09:00', tot: '17:00' }
  return w
}
const STANDAARD = () => ({ bronnen: [], week: standaardWeek(), bufferMin: 15, aanloopUren: 24, holdUren: 48 })

async function laadInstellingen(store) {
  const opgeslagen = (await store.get('instellingen', { type: 'json' })) || {}
  const d = STANDAARD()
  return { ...d, ...opgeslagen, week: { ...d.week, ...(opgeslagen.week || {}) }, bronnen: opgeslagen.bronnen || [] }
}
async function bewaarInstellingen(store, inst) { await store.setJSON('instellingen', inst) }

// ── Agenda's ───────────────────────────────────────────────────────────────────────────────
async function vernieuwBron(store, bron, nu) {
  const sleutel = 'busy/' + bron.id
  const oud = await store.get(sleutel, { type: 'json' })
  try {
    let iv
    if (bron.type === 'google') iv = await G.bezetteTijd(ontsleutel(bron.tokenEnc), nu - T.DAG, nu + 70 * T.DAG)
    else iv = ICS.bezetteTijd(await ICS.haalIcsOp(ontsleutel(bron.urlEnc)), nu - T.DAG, nu + 100 * T.DAG)
    const rec = { fetchedAt: nu, intervals: iv.map((x) => [x.s, x.e]), aantal: iv.length }
    await store.setJSON(sleutel, rec)
    return rec
  } catch (err) {
    const rec = { ...(oud || { fetchedAt: 0, intervals: [], aantal: 0 }), fout: err.message, foutOp: nu }
    await store.setJSON(sleutel, rec)
    return rec
  }
}

// Leest alle agenda's, ververst ze als ze te oud zijn en geeft de bezette tijd terug.
async function agendaBezet(store, inst, { nu, maxMs = VERS_MS, streng = false }) {
  const bronnen = await Promise.all(inst.bronnen.map(async (b) => {
    let rec = await store.get('busy/' + b.id, { type: 'json' })
    // Google geeft live antwoord, dus die lezen we vaak opnieuw. Een ICS-bestand ververst zelf traag.
    const grens = b.type === 'google' ? Math.min(maxMs, 60 * 1000) : maxMs
    if (!rec || nu - rec.fetchedAt > grens) rec = await vernieuwBron(store, b, nu)
    const leeftijd = rec.fetchedAt ? nu - rec.fetchedAt : Infinity
    return { b, rec, leeftijd }
  }))
  if (streng && bronnen.some((x) => x.leeftijd > MAX_VEROUDERD_MS)) {
    throw new Fout('AGENDA_VEROUDERD', 'De agenda kon niet worden ververst.')
  }
  const busy = []
  for (const x of bronnen) for (const [s, e] of x.rec.intervals || []) busy.push({ s, e })
  return {
    busy,
    bronnen: bronnen.map((x) => ({ id: x.b.id, naam: x.b.naam, laatst: x.rec.fetchedAt || null, aantal: x.rec.aantal || 0, fout: x.rec.fout && x.leeftijd > VERS_MS ? x.rec.fout : null })),
  }
}

// ── Aanvragen ───────────────────────────────────────────────────────────────────────
function effectieveStatus(a, nu) { return a.status === 'wacht' && a.holdTot <= nu ? 'verlopen' : a.status }
const actief = (a, nu) => a.status === 'bevestigd' || (a.status === 'wacht' && a.holdTot > nu)

async function laadAanvragen(store) { return lijst(store, 'aanvraag/') }
function geblokkeerd(aanvragen, nu, negeerId) {
  return aanvragen.filter((a) => actief(a, nu) && a.id !== negeerId).map((a) => ({ s: a.s, e: a.e }))
}

// ── Beschikbaarheid ───────────────────────────────────────────────────────────────────────
async function beschikbaarheid(store, uitnodiging, { nu, maxMs = VERS_MS, streng = false, negeerWeg = false }) {
  const inst = await laadInstellingen(store)
  const [agenda, aanvragen] = await Promise.all([agendaBezet(store, inst, { nu, maxMs, streng }), laadAanvragen(store)])
  const dagen = S.berekenDagen(uitnodiging, {
    nu, bufferMin: inst.bufferMin, aanloopUren: inst.aanloopUren, negeerWeg,
    busy: agenda.busy, geblokkeerd: geblokkeerd(aanvragen, nu),
  })
  return { dagen, bronnen: agenda.bronnen, inst }
}

// ── Invoer controleren ───────────────────────────────────────────────────────────────
function tekst(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) }

function schoneUitnodiging(inv, nu) {
  if (!inv || typeof inv !== 'object') throw new Fout('INVOER', 'Geen uitnodiging ontvangen.')
  const duurMin = Number(inv.duurMin)
  if (!Number.isInteger(duurMin) || duurMin < 10 || duurMin > 240 || duurMin % 5 !== 0) throw new Fout('INVOER', 'Kies een duur tussen 10 en 240 minuten.')
  if (!T.geldigeDatum(inv.van) || !T.geldigeDatum(inv.tot)) throw new Fout('INVOER', 'Kies een begin- en einddatum.')
  if (inv.tot < inv.van) throw new Fout('INVOER', 'De einddatum ligt voor de begindatum.')
  if (inv.tot > T.plusDagen(T.vandaag(nu), 62)) throw new Fout('INVOER', 'Kies een periode van maximaal ongeveer twee maanden vooruit.')
  if (inv.tot < T.vandaag(nu)) throw new Fout('INVOER', 'De periode ligt in het verleden.')
  const week = {}
  for (const d of Object.keys(inv.week || {})) {
    const w = inv.week[d]
    if (!/^[1-7]$/.test(d) || !w) continue
    if (!T.geldigeTijd(w.van) || !T.geldigeTijd(w.tot) || T.naarMin(w.tot) <= T.naarMin(w.van)) throw new Fout('INVOER', 'Controleer de tijden: het einde moet na het begin liggen.')
    week[d] = { van: w.van, tot: w.tot }
  }
  const blok = (x) => {
    if (!x || !T.geldigeDatum(x.datum) || !T.geldigeTijd(x.van) || !T.geldigeTijd(x.tot) || T.naarMin(x.tot) <= T.naarMin(x.van)) throw new Fout('INVOER', 'Een extra of weggehaald moment klopt niet.')
    return { datum: x.datum, van: x.van, tot: x.tot }
  }
  const extra = (Array.isArray(inv.extra) ? inv.extra : []).slice(0, 40).map(blok)
  const weg = (Array.isArray(inv.weg) ? inv.weg : []).slice(0, 200).map(blok)
  return { naam: tekst(inv.naam, 80), duurMin, van: inv.van, tot: inv.tot, week, extra, weg }
}

function schoneAanvraagInvoer(i) {
  const naam = tekst(i.naam, 80)
  const email = tekst(i.email, 120).toLowerCase()
  const bericht = String(i.bericht || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 1000)
  if (!naam) throw new Fout('INVOER', 'Vul je naam in.', { veld: 'naam' })
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Fout('INVOER', 'Vul een geldig e-mailadres in.', { veld: 'email' })
  if (!T.geldigeDatum(i.datum) || !T.geldigeTijd(i.start)) throw new Fout('INVOER', 'Kies een moment.')
  return { naam, email, bericht, datum: i.datum, start: i.start }
}

// ── Aanvraag doen ───────────────────────────────────────────────────────────────
async function maakAanvraag(store, { k, ...invoer }, nu) {
  const uitnodiging = await store.get('uitnodiging/' + String(k || ''), { type: 'json' })
  if (!uitnodiging) throw new Fout('NIET_GEVONDEN', 'Deze link bestaat niet (meer).')
  if (uitnodiging.tot < T.vandaag(nu)) throw new Fout('VERLOPEN', 'Deze uitnodiging is verlopen.')
  const i = schoneAanvraagInvoer(invoer)

  const { dagen, inst } = await beschikbaarheid(store, uitnodiging, { nu, maxMs: STRENG_MS, streng: true })
  if (!S.isVrij(dagen, i.datum, i.start, uitnodiging.duurMin)) throw new Fout('BEZET', 'Dit moment is net vergeven. Kies een ander moment.')

  const bestaand = await laadAanvragen(store)
  const open = bestaand.filter((a) => a.status === 'wacht' && a.holdTot > nu)
  if (open.length >= 25 || open.filter((a) => a.email === i.email).length >= 3) throw new Fout('TE_VEEL', 'Er staan al te veel aanvragen open. Probeer het later opnieuw.')

  const s = T.lokaalNaarEpoch(i.datum, i.start)
  const e = s + uitnodiging.duurMin * T.MIN
  const aanvraag = {
    id: nieuwId(), uitnodigingId: k, uitnodigingNaam: uitnodiging.naam || '', ...i,
    eind: T.epochNaarLokaal(e).tijd, s, e, duurMin: uitnodiging.duurMin,
    status: 'wacht', gemaaktOp: nu, holdTot: nu + inst.holdUren * T.UUR,
  }
  await store.setJSON('aanvraag/' + aanvraag.id, aanvraag)

  // Twee mensen tegelijk? Wie eerder aan de beurt was, houdt het moment.
  const nuLijst = await laadAanvragen(store)
  const eerder = nuLijst.find((a) => a.id !== aanvraag.id && actief(a, nu) && a.s < e && a.e > s && (a.gemaaktOp < aanvraag.gemaaktOp || (a.gemaaktOp === aanvraag.gemaaktOp && a.id < aanvraag.id)))
  if (eerder) {
    await store.delete('aanvraag/' + aanvraag.id)
    throw new Fout('BEZET', 'Dit moment is net vergeven. Kies een ander moment.')
  }
  return aanvraag
}

function linksVoor(aanvraag, nu) {
  const token = maakToken({ r: aanvraag.id, exp: aanvraag.holdTot + 14 * T.DAG })
  const basis = M.siteUrl() + '/vrij-antwoord/?t=' + encodeURIComponent(token)
  return { token, bevestig: basis + '&a=bevestig', wijsAf: basis + '&a=afwijzen', voorstel: M.voorstelLink(aanvraag) }
}

async function mailAanvraagNaarEigenaar(store, aanvraag, nu) {
  if (!M.mailActief()) return { overgeslagen: true }
  try {
    const m = M.mailVerzoek(aanvraag, linksVoor(aanvraag, nu))
    await M.verstuur({ aan: { email: M.EIGENAAR_MAIL() }, onderwerp: m.onderwerp, html: m.html, tekst: m.tekst, replyTo: { email: aanvraag.email, naam: aanvraag.naam } })
    return { verstuurd: true }
  } catch (err) {
    aanvraag.mailFout = true
    await store.setJSON('aanvraag/' + aanvraag.id, aanvraag)
    console.error('vrij: mail naar eigenaar mislukt:', err.message)
    return { fout: true }
  }
}

// ── Controle op conflicten vlak voor het bevestigen ───────────────────────────────────────
async function conflicten(store, aanvraag, nu) {
  const inst = await laadInstellingen(store)
  const reden = []
  let agenda
  try { agenda = await agendaBezet(store, inst, { nu, maxMs: STRENG_MS, streng: false }) } catch (e) { agenda = { busy: [], bronnen: [] } }
  const buf = inst.bufferMin * T.MIN
  if (agenda.busy.some((b) => b.s < aanvraag.e + buf && b.e > aanvraag.s - buf)) reden.push('In je agenda staat inmiddels iets op of vlak bij dit moment.')
  if (agenda.bronnen.some((b) => b.fout)) reden.push('Een agenda kon niet worden ververst, dus de controle is mogelijk niet compleet.')
  const anderen = (await laadAanvragen(store)).filter((a) => a.id !== aanvraag.id && actief(a, nu) && a.s < aanvraag.e + buf && a.e > aanvraag.s - buf)
  if (anderen.length) reden.push('Er is al een andere aanvraag of afspraak op of vlak bij dit moment.')
  return reden
}

// ── Bevestigen of afwijzen ───────────────────────────────────────────────────────────────
async function beslis(store, id, besluit, { nu, forceer = false }) {
  const aanvraag = await store.get('aanvraag/' + id, { type: 'json' })
  if (!aanvraag) throw new Fout('NIET_GEVONDEN', 'Deze aanvraag bestaat niet (meer).')
  if (aanvraag.status !== 'wacht') return { aanvraag, status: aanvraag.status, al: true }

  if (besluit === 'afwijzen') {
    aanvraag.status = 'afgewezen'; aanvraag.besloten = nu
    await store.setJSON('aanvraag/' + id, aanvraag)
    let mail = null
    try {
      const uitn = await store.get('uitnodiging/' + aanvraag.uitnodigingId, { type: 'json' })
      const nieuw = uitn && uitn.tot >= T.vandaag(nu) ? `${M.siteUrl()}/vrij/${aanvraag.uitnodigingId}` : null
      const m = M.mailAfgewezen(aanvraag, nieuw)
      mail = await M.verstuur({ aan: { email: aanvraag.email, naam: aanvraag.naam }, onderwerp: m.onderwerp, html: m.html, tekst: m.tekst, replyTo: { email: M.EIGENAAR_MAIL(), naam: 'Robert Brugman' }, afzenderNaam: 'Robert Brugman' })
    } catch (err) { console.error('vrij: afwijsmail mislukt:', err.message); mail = { fout: true } }
    return { aanvraag, status: 'afgewezen', mail }
  }

  if (besluit === 'bevestigen') {
    if (!forceer) {
      const reden = await conflicten(store, aanvraag, nu)
      if (reden.length) return { aanvraag, status: 'wacht', conflict: reden }
    }
    aanvraag.status = 'bevestigd'; aanvraag.besloten = nu
    await store.setJSON('aanvraag/' + id, aanvraag)
    let mail = null
    try {
      const m = M.mailBevestigd(aanvraag)
      mail = await M.verstuur({
        aan: { email: aanvraag.email, naam: aanvraag.naam }, onderwerp: m.onderwerp, html: m.html, tekst: m.tekst,
        replyTo: { email: M.EIGENAAR_MAIL(), naam: 'Robert Brugman' }, afzenderNaam: 'Robert Brugman',
        bijlagen: [{ naam: 'afspraak.ics', inhoud: M.icsVoorAanvraag(aanvraag, nu) }],
      })
    } catch (err) { console.error('vrij: bevestigingsmail mislukt:', err.message); mail = { fout: true } }
    return { aanvraag, status: 'bevestigd', mail }
  }
  throw new Fout('INVOER', 'Onbekende keuze.')
}

module.exports = {
  Fout, G, VERS_MS, laadInstellingen, bewaarInstellingen, vernieuwBron, agendaBezet, laadAanvragen, effectieveStatus,
  beschikbaarheid, schoneUitnodiging, maakAanvraag, mailAanvraagNaarEigenaar, conflicten, beslis, linksVoor, tekst,
}
