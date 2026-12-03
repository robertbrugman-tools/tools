// Terugkeerpunt van Google na het inloggen. Wordt door de browser geopend, dus zonder Hub-login.
// Veilig door het ondertekende "state": dat geeft alleen de beheerscherm-actie "google-start" uit, en is 10 minuten geldig.

const { getVrijStore, leesToken, versleutel, nieuwId } = require('../lib/vrij-store')
const K = require('../lib/vrij-kern')
const G = require('../lib/vrij-google')
const T = require('../lib/vrij-tijd')

const terug = (basis, q) => ({ statusCode: 302, headers: { Location: `${basis}/afspraken/?${q}`, 'Cache-Control': 'no-store' }, body: '' })

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method Not Allowed' }
  let basis
  try { basis = G.basisUit(event) } catch (e) { return { statusCode: 400, body: 'Onbekend adres' } }
  const q = event.queryStringParameters || {}
  const nu = Date.now()
  if (q.error) return terug(basis, 'google=geweigerd')
  const state = leesToken(q.state || '', nu)
  if (!state || state.r !== 'google-koppel' || !q.code) return terug(basis, 'google=fout&reden=' + encodeURIComponent('De koppeling is verlopen. Probeer het opnieuw.'))
  try {
    const { refreshToken, email } = await G.wissel(String(q.code), basis)
    const store = getVrijStore()
    const inst = await K.laadInstellingen(store)
    const bestaand = inst.bronnen.find((b) => b.type === 'google' && email && b.email === email)
    if (!bestaand && inst.bronnen.length >= 6) return terug(basis, 'google=fout&reden=' + encodeURIComponent('Er zijn al zes agenda\'s gekoppeld.'))
    const bron = bestaand || { id: nieuwId().slice(0, 8), naam: email || 'Google-agenda', type: 'google', email }
    bron.tokenEnc = versleutel(refreshToken)
    // Eerst proberen: slaat alleen op als lezen echt lukt.
    const proef = await K.vernieuwBron(store, bron, nu)
    if (proef.fout) { await store.delete('busy/' + bron.id); return terug(basis, 'google=fout&reden=' + encodeURIComponent(proef.fout)) }
    if (!bestaand) inst.bronnen.push(bron)
    await K.bewaarInstellingen(store, inst)
    return terug(basis, 'google=ok&n=' + proef.aantal)
  } catch (err) {
    if (err.code && String(err.code).startsWith('GOOGLE')) return terug(basis, 'google=fout&reden=' + encodeURIComponent(err.message))
    console.error('vrij-oauth-google fout:', err)
    return terug(basis, 'google=fout&reden=' + encodeURIComponent('Er ging iets mis. Probeer het opnieuw.'))
  }
}
