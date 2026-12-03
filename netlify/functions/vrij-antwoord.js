// Openbaar maar beveiligd met een ondertekende link: jij bevestigt of wijst een aanvraag af.
// Een link in een mail doet nooit zelf iets (mailscanners openen links). Pas een klik op een knop beslist.

const { getVrijStore, leesToken } = require('../lib/vrij-store')
const K = require('../lib/vrij-kern')
const M = require('../lib/vrij-mail')
const T = require('../lib/vrij-tijd')

const KOP = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
const json = (statusCode, obj) => ({ statusCode, headers: KOP, body: JSON.stringify(obj) })

function openbaar(a, nu) {
  return {
    naam: a.naam, email: a.email, bericht: a.bericht, label: T.labelLang(a.datum), start: a.start, eind: a.eind,
    duurMin: a.duurMin, uitnodigingNaam: a.uitnodigingNaam, status: K.effectieveStatus(a, nu), voorstel: M.voorstelLink(a),
  }
}

exports.handler = async (event) => {
  const nu = Date.now()
  try {
    const store = getVrijStore()
    const params = event.queryStringParameters || {}
    let body = {}
    if (event.httpMethod === 'POST') {
      try { body = JSON.parse(event.body || '{}') } catch (e) { return json(400, { error: 'Ongeldig verzoek.' }) }
    } else if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method Not Allowed' }

    const token = leesToken(event.httpMethod === 'POST' ? body.t : params.t, nu)
    if (!token) return json(401, { error: 'Deze link is ongeldig of verlopen. Open de afspraak via je beheerscherm.' })
    const aanvraag = await store.get('aanvraag/' + token.r, { type: 'json' })
    if (!aanvraag) return json(404, { error: 'Deze aanvraag bestaat niet meer.' })

    if (event.httpMethod === 'GET' && params.ics === '1') {
      if (aanvraag.status === 'afgewezen') return json(404, { error: 'Deze aanvraag is afgewezen.' })
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="afspraak.ics"', 'Cache-Control': 'no-store' },
        body: M.icsVoorAanvraag(aanvraag, nu),
      }
    }
    if (event.httpMethod === 'GET') {
      const out = openbaar(aanvraag, nu)
      if (aanvraag.status === 'wacht') out.conflict = await K.conflicten(store, aanvraag, nu)
      return json(200, out)
    }
    if (body.besluit !== 'bevestigen' && body.besluit !== 'afwijzen') return json(400, { error: 'Onbekende keuze.' })
    const r = await K.beslis(store, aanvraag.id, body.besluit, { nu, forceer: body.forceer === true })
    return json(200, { status: r.status, al: !!r.al, conflict: r.conflict || null, mailFout: !!(r.mail && r.mail.fout), aanvraag: openbaar(r.aanvraag, nu) })
  } catch (err) {
    if (err.code === 'NIET_GEVONDEN') return json(404, { error: err.message })
    console.error('vrij-antwoord fout:', err)
    return json(500, { error: 'Er ging iets mis. Probeer het opnieuw.' })
  }
}
