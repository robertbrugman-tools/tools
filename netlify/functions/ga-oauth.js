// Terugkeerpunt van Google na het inloggen voor Realtime Analytics. De browser opent dit zonder Hub-login.
// Veilig door het ondertekende "state": dat geeft alleen ga-live (beheerder) uit en is 10 minuten geldig.

const { leesToken } = require('../lib/vrij-store')
const GA = require('../lib/ga-kern')

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method Not Allowed' }
  let basis
  try { basis = GA.basisUit(event) } catch (e) { return { statusCode: 400, body: 'Onbekend adres' } }
  const terug = (melding) => ({
    statusCode: 302, body: '',
    headers: { Location: `${basis}/bezoekers/${melding ? '?fout=' + encodeURIComponent(melding) : ''}`, 'Cache-Control': 'no-store' },
  })
  const q = event.queryStringParameters || {}
  if (q.error) return terug('Je hebt de koppeling bij Google geannuleerd.')
  const state = leesToken(q.state || '', Date.now())
  if (!state || state.r !== 'ga-koppel' || !q.code) return terug('De koppeling is verlopen. Probeer het opnieuw.')
  try {
    await GA.rondKoppelingAf(String(q.code), basis)
    return terug()
  } catch (err) {
    if (err.code === 'GOOGLE') return terug(err.message)
    if (err.code === 'VERLOPEN') return terug('Google weigerde de koppeling. Probeer het opnieuw.')
    console.error('ga-oauth fout:', err.message)
    return terug('Er ging iets mis. Probeer het opnieuw.')
  }
}
