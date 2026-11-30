// Geeft de vragenlijst-definitie (vragen, schaal, indeling) alleen aan ingelogde hub-gebruikers
// met het recht 'vragenlijsten'. De vraagteksten zijn beschermd materiaal en staan daarom
// niet als los bestand op de site.
const { checkAccess } = require('../lib/hub-auth')
const DEFS = { ysq: require('../lib/vragenlijsten-ysq.json'), smi: require('../lib/vragenlijsten-smi.json') }

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method Not Allowed' }
  const denied = await checkAccess(event, 'vragenlijsten')
  if (denied) return denied
  const slug = (event.queryStringParameters || {}).slug
  const body = slug ? DEFS[slug] : DEFS
  if (!body) return { statusCode: 404, body: 'Onbekende vragenlijst' }
  return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=3600' }, body: JSON.stringify(body) }
}
