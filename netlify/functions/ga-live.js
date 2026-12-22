// Realtime Analytics voor de tegel, de pagina /bezoekers/ en de menubalk-app.
//   GET                                -> koppeling, gekozen property en een tijdelijke leessleutel voor Google
//   POST { actie: 'kies', property }   -> property kiezen (geldt voor tegel en menubalk)
//   POST { actie: 'inwisselen', code } -> menubalk-app ruilt een eenmalige code voor een eigen sleutel
//   POST { actie: 'google-start' | 'menubalk-code' | 'menubalk-weg' | 'ontkoppel' }
// Toegang: alleen de beheerder. De menubalk-app mag met zijn eigen sleutel alleen lezen en een property kiezen.

const { json, requireAdmin } = require('../lib/hub-admin')
const GA = require('../lib/ga-kern')

exports.handler = async (event) => {
  if (!['GET', 'POST'].includes(event.httpMethod)) return json(405, { error: 'Methode niet toegestaan.' })
  let p = {}
  if (event.httpMethod === 'POST') {
    try { p = JSON.parse(event.body || '{}') || {} } catch (e) { return json(400, { error: 'Ongeldige aanvraag.' }) }
  }
  const nu = Date.now()
  try {
    if (p.actie === 'inwisselen') return json(200, { sleutel: await GA.wisselMenubalkCode(p.code, nu) })

    const sleutel = String(event.headers.authorization || event.headers.Authorization || '').replace(/^Bearer\s+/i, '')
    const menubalk = sleutel.startsWith('gam_')
    if (menubalk) {
      if (!(await GA.isMenubalk(sleutel))) return json(401, { error: 'Deze menubalk is niet meer gekoppeld.' })
    } else {
      const { denied } = await requireAdmin(event)
      if (denied) return denied
    }

    if (event.httpMethod === 'GET') return json(200, await GA.toestand(nu))
    if (p.actie === 'kies') { await GA.kies(p.property); return json(200, { ok: true }) }
    if (menubalk) return json(403, { error: 'Dit kan alleen op de site.' })

    switch (p.actie) {
      case 'google-start':
        if (!GA.beschikbaar()) return json(503, { error: 'De Google-gegevens ontbreken in Netlify.' })
        return json(200, { url: GA.authUrl(GA.basisUit(event), nu) })
      case 'menubalk-code': return json(200, { code: GA.menubalkCode(nu) })
      case 'menubalk-weg': await GA.vergeetMenubalken(); return json(200, { ok: true })
      case 'ontkoppel': await GA.ontkoppel(); return json(200, { ok: true })
      default: return json(400, { error: 'Onbekende actie.' })
    }
  } catch (err) {
    const status = { INVOER: 400, CODE: 400, VERLOPEN: 409, GOOGLE: 502 }[err.code]
    if (status) return json(status, { error: err.message, code: err.code })
    console.error('ga-live fout:', err.message)
    return json(500, { error: 'Er ging iets mis op de server.' })
  }
}
