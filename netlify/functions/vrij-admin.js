// Beheer van de afspraaklink. Alleen voor de admin of een hub-gebruiker met het recht 'afspraken'.
//   GET   -> alles voor het beheerscherm (instellingen, uitnodigingen, aanvragen)
//   POST  -> { actie, ... } zie de switch hieronder

const { checkAccess } = require('../lib/hub-auth')
const { getVrijStore, lijst, versleutel, nieuwId } = require('../lib/vrij-store')
const K = require('../lib/vrij-kern')
const S = require('../lib/vrij-slots')
const T = require('../lib/vrij-tijd')
const M = require('../lib/vrij-mail')
const ICS = require('../lib/vrij-ics')
const G = require('../lib/vrij-google')
const { maakToken } = require('../lib/vrij-store')

const APP_KEY = 'afspraken'
const json = (statusCode, obj) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) })

function openbareInstellingen(inst) {
  return {
    week: inst.week, bufferMin: inst.bufferMin, aanloopUren: inst.aanloopUren, holdUren: inst.holdUren,
    bronnen: inst.bronnen.map((b) => ({ id: b.id, naam: b.naam })),
  }
}

async function volledigeStand(store, nu) {
  const inst = await K.laadInstellingen(store)
  const uitnodigingen = (await lijst(store, 'uitnodiging/')).sort((a, b) => (b.gemaakt || 0) - (a.gemaakt || 0))
  const aanvragen = (await K.laadAanvragen(store))
    .map((a) => ({ ...a, status: K.effectieveStatus(a, nu), voorstel: M.voorstelLink(a), label: T.labelLang(a.datum) }))
    .sort((a, b) => b.gemaaktOp - a.gemaaktOp).slice(0, 100)
  const bronnen = []
  for (const b of inst.bronnen) {
    const rec = (await store.get('busy/' + b.id, { type: 'json' })) || {}
    bronnen.push({ id: b.id, naam: b.naam, type: b.type || 'ics', email: b.email || null, laatst: rec.fetchedAt || null, aantal: rec.aantal || 0, fout: rec.fout || null })
  }
  return {
    nu, siteUrl: M.siteUrl(), mailActief: M.mailActief(), googleBeschikbaar: G.beschikbaar(), eigenaarMail: M.EIGENAAR_MAIL(),
    instellingen: { ...openbareInstellingen(inst), bronnen }, uitnodigingen, aanvragen,
  }
}

// Weergave voor het beheerscherm: ook de weggehaalde blokken, met een vlag.
async function voorbeeld(store, uitnodiging, nu) {
  const inst = await K.laadInstellingen(store)
  const agenda = await K.agendaBezet(store, inst, { nu })
  const aanvragen = await K.laadAanvragen(store)
  const geblokkeerd = aanvragen.filter((a) => a.status === 'bevestigd' || (a.status === 'wacht' && a.holdTot > nu)).map((a) => ({ s: a.s, e: a.e }))
  const opties = { nu, bufferMin: inst.bufferMin, aanloopUren: inst.aanloopUren, busy: agenda.busy, geblokkeerd }
  const alles = S.berekenDagen(uitnodiging, { ...opties, negeerWeg: true })
  const echt = S.berekenDagen(uitnodiging, { ...opties, negeerWeg: false })
  const dagen = alles.map((d) => {
    const over = echt.find((x) => x.datum === d.datum).blokken
    return {
      datum: d.datum, label: d.label,
      blokken: d.blokken.map((b) => ({ van: b.van, tot: b.tot, vrij: S.vrijTekst(b.minuten), extra: b.extra, weg: !over.some((o) => o.s < b.e && o.e > b.s) })),
    }
  })
  return { dagen, bronnen: agenda.bronnen }
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' }
  const denied = await checkAccess(event, APP_KEY)
  if (denied) return denied
  const nu = Date.now()
  try {
    const store = getVrijStore()
    if (event.httpMethod === 'GET') return json(200, await volledigeStand(store, nu))

    let b
    try { b = JSON.parse(event.body || '{}') } catch (e) { return json(400, { error: 'Ongeldig verzoek.' }) }

    switch (b.actie) {
      case 'bron-toevoegen': {
        const url = ICS.normaliseerUrl(String(b.url || '').trim())
        const naam = K.tekst(b.naam, 60) || 'Agenda'
        const inst = await K.laadInstellingen(store)
        if (inst.bronnen.length >= 6) return json(400, { error: 'Er zijn al zes agenda\'s gekoppeld.' })
        const bron = { id: nieuwId().slice(0, 8), naam, urlEnc: versleutel(url) }
        // Eerst proberen: een link die niet werkt slaan we niet op.
        const proef = await K.vernieuwBron(store, bron, nu)
        if (proef.fout) { await store.delete('busy/' + bron.id); return json(400, { error: 'Deze link werkt niet: ' + proef.fout }) }
        inst.bronnen.push(bron)
        await K.bewaarInstellingen(store, inst)
        return json(200, { ok: true, aantal: proef.aantal })
      }
      case 'google-start': {
        if (!G.beschikbaar()) return json(400, { error: 'De Google-koppeling is nog niet ingesteld: GOOGLE_CLIENT_ID en GOOGLE_CLIENT_SECRET ontbreken.' })
        const state = maakToken({ r: 'google-koppel', exp: nu + 10 * 60 * 1000 })
        return json(200, { url: G.authUrl(G.basisUit(event), state) })
      }
      case 'bron-verwijderen': {
        const inst = await K.laadInstellingen(store)
        inst.bronnen = inst.bronnen.filter((x) => x.id !== b.id)
        await K.bewaarInstellingen(store, inst)
        await store.delete('busy/' + String(b.id))
        return json(200, { ok: true })
      }
      case 'bron-verversen': {
        const inst = await K.laadInstellingen(store)
        for (const bron of inst.bronnen) await K.vernieuwBron(store, bron, nu)
        return json(200, { ok: true })
      }
      case 'instellingen-opslaan': {
        const inst = await K.laadInstellingen(store)
        const w = b.week || {}
        for (let d = 1; d <= 7; d++) {
          const x = w[d]
          if (!x) continue
          if (!T.geldigeTijd(x.van) || !T.geldigeTijd(x.tot) || T.naarMin(x.tot) <= T.naarMin(x.van)) return json(400, { error: 'Controleer de tijden in je standaardweek.' })
          inst.week[d] = { aan: !!x.aan, van: x.van, tot: x.tot }
        }
        const getal = (v, min, max, std) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : std }
        inst.bufferMin = getal(b.bufferMin, 0, 120, inst.bufferMin)
        inst.aanloopUren = getal(b.aanloopUren, 0, 240, inst.aanloopUren)
        inst.holdUren = getal(b.holdUren, 1, 168, inst.holdUren)
        await K.bewaarInstellingen(store, inst)
        return json(200, { ok: true })
      }
      case 'voorbeeld': {
        const u = K.schoneUitnodiging(b.uitnodiging, nu)
        return json(200, await voorbeeld(store, u, nu))
      }
      case 'uitnodiging-opslaan': {
        const u = K.schoneUitnodiging(b.uitnodiging, nu)
        const id = /^[A-Za-z0-9_-]{6,40}$/.test(String(b.id || '')) && await store.get('uitnodiging/' + b.id, { type: 'json' }) ? b.id : nieuwId()
        const oud = await store.get('uitnodiging/' + id, { type: 'json' })
        const rec = { ...u, id, gemaakt: oud ? oud.gemaakt : nu, bijgewerkt: nu }
        await store.setJSON('uitnodiging/' + id, rec)
        return json(200, { ok: true, uitnodiging: rec, link: `${M.siteUrl()}/vrij/${id}` })
      }
      case 'uitnodiging-verwijderen': {
        await store.delete('uitnodiging/' + String(b.id))
        return json(200, { ok: true })
      }
      case 'aanvraag-antwoord': {
        if (b.besluit !== 'bevestigen' && b.besluit !== 'afwijzen') return json(400, { error: 'Onbekende keuze.' })
        const r = await K.beslis(store, String(b.id), b.besluit, { nu, forceer: b.forceer === true })
        return json(200, { status: r.status, conflict: r.conflict || null, mailFout: !!(r.mail && r.mail.fout), al: !!r.al })
      }
      default:
        return json(400, { error: 'Onbekende actie.' })
    }
  } catch (err) {
    if (err.code && err.message) return json(err.code === 'NIET_GEVONDEN' ? 404 : 400, { error: err.message })
    console.error('vrij-admin fout:', err)
    return json(500, { error: 'Er ging iets mis. Probeer het opnieuw.', detail: process.env.NETLIFY_DEV === 'true' ? String((err && err.message) || err) : undefined })
  }
}
