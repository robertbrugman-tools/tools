// Openbaar (zonder inloggen): geeft de vrije blokken voor één uitnodiging, voor de bezoekerspagina.
// Stuurt nooit titels, agenda-links of namen van anderen mee, alleen blokken met begin en einde.

const { getVrijStore } = require('../lib/vrij-store')
const K = require('../lib/vrij-kern')
const S = require('../lib/vrij-slots')
const T = require('../lib/vrij-tijd')

const KOP = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
const json = (statusCode, obj) => ({ statusCode, headers: KOP, body: JSON.stringify(obj) })

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method Not Allowed' }
  const k = (event.queryStringParameters || {}).k || ''
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(k)) return json(404, { error: 'Deze link bestaat niet (meer).' })
  try {
    const store = getVrijStore()
    const uitnodiging = await store.get('uitnodiging/' + k, { type: 'json' })
    const nu = Date.now()
    if (!uitnodiging) return json(404, { error: 'Deze link bestaat niet (meer).' })
    if (uitnodiging.tot < T.vandaag(nu)) return json(410, { error: 'Deze uitnodiging is verlopen. Vraag Robert om een nieuwe link.' })
    const { dagen } = await K.beschikbaarheid(store, uitnodiging, { nu, streng: true })
    return json(200, {
      duurMin: uitnodiging.duurMin,
      dagen: dagen.filter((d) => d.blokken.length).map((d) => ({
        datum: d.datum, label: d.labelLang,
        blokken: d.blokken.map((b) => ({ van: b.van, tot: b.tot, vrij: S.vrijTekst(b.minuten), starts: S.starttijden(b, uitnodiging.duurMin) })),
      })),
    })
  } catch (err) {
    if (err.code === 'AGENDA_VEROUDERD') return json(503, { error: 'De agenda wordt even bijgewerkt. Probeer het over een paar minuten opnieuw.' })
    console.error('vrij-publiek fout:', err)
    return json(500, { error: 'Er ging iets mis. Probeer het later opnieuw.' })
  }
}
