// Openbaar: een bezoeker vraagt een moment aan. De server controleert zelf nog eens of het moment vrij is.

const { getVrijStore } = require('../lib/vrij-store')
const K = require('../lib/vrij-kern')
const T = require('../lib/vrij-tijd')

const KOP = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
const json = (statusCode, obj) => ({ statusCode, headers: KOP, body: JSON.stringify(obj) })
const STATUS = { INVOER: 400, NIET_GEVONDEN: 404, VERLOPEN: 410, BEZET: 409, TE_VEEL: 429, AGENDA_VEROUDERD: 503 }

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' }
  if ((event.body || '').length > 8000) return json(413, { error: 'Het bericht is te lang.' })
  let invoer
  try { invoer = JSON.parse(event.body || '{}') } catch (e) { return json(400, { error: 'Ongeldig verzoek.' }) }
  // Verborgen veld dat alleen robots invullen: doe alsof het gelukt is.
  if (invoer.website) return json(200, { ok: true })
  try {
    const store = getVrijStore()
    const nu = Date.now()
    const aanvraag = await K.maakAanvraag(store, {
      k: String(invoer.k || ''), naam: invoer.naam, email: invoer.email, bericht: invoer.bericht, datum: invoer.datum, start: invoer.start,
    }, nu)
    const mail = await K.mailAanvraagNaarEigenaar(store, aanvraag, nu)
    return json(200, { ok: true, aanvraag: { label: T.labelLang(aanvraag.datum), start: aanvraag.start, eind: aanvraag.eind, duurMin: aanvraag.duurMin }, mail: !!mail.verstuurd })
  } catch (err) {
    if (err.code && STATUS[err.code]) return json(STATUS[err.code], { error: err.message, veld: err.veld || null, code: err.code })
    console.error('vrij-aanvraag fout:', err)
    return json(500, { error: 'Er ging iets mis. Probeer het later opnieuw.' })
  }
}
