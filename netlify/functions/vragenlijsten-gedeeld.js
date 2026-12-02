// Alleen-lezen toegang via een persoonlijke link (bijv. voor de psycholoog), zonder account.
// De link bevat een lange willekeurige code; in de database staat alleen de SHA-256-hash daarvan.
// Een link werkt tot de eigenaar hem intrekt (revoked_at). Geeft alleen gegevens van die ene cliënt terug.
const crypto = require('crypto')
const DEFS = { ysq: require('../lib/vragenlijsten-ysq.json'), smi: require('../lib/vragenlijsten-smi.json') }
const HUB_URL = process.env.SUPABASE_URL || 'https://swrunlzeydmcskceqdju.supabase.co'

const json = (statusCode, obj) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }, body: JSON.stringify(obj) })

async function db(path, opts = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const res = await fetch(HUB_URL + path, { ...opts, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } })
  const text = await res.text()
  if (!res.ok) throw new Error('Database ' + res.status)
  return text ? JSON.parse(text) : null
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return json(500, { error: 'Server niet ingesteld.' })
  let token
  try { token = JSON.parse(event.body || '{}').token } catch (_) {}
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) return json(404, { error: 'Deze link werkt niet (meer).' })
  const hash = crypto.createHash('sha256').update(token).digest('hex')
  try {
    const links = await db(`/rest/v1/vl_links?select=id,client_id,client_name&token_hash=eq.${hash}&revoked_at=is.null`)
    const link = links && links[0]
    if (!link) return json(404, { error: 'Deze link werkt niet (meer). Vraag om een nieuwe link.' })
    await db(`/rest/v1/vl_links?id=eq.${link.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ last_used_at: new Date().toISOString() }) })
    const subs = await db(`/rest/v1/vl_submissions?select=id,user_id,slug,version,status,answers,source,started_at,completed_at,ai_text,ai_model,ai_created_at&user_id=eq.${link.client_id}&order=started_at.desc`)
    const set = await db(`/rest/v1/vl_settings?select=value&key=eq.ysq_cutoff`)
    // Van onafgeronde lijsten alleen de voortgang, niet de antwoorden zelf.
    const safe = subs.map((s) => s.status === 'completed' ? s : { ...s, answers: Object.fromEntries(Object.keys(s.answers || {}).map((k) => [k, 0])), ai_text: null })
    return json(200, { client: { id: link.client_id, name: link.client_name }, subs: safe, defs: DEFS, cutoff: set && set[0] ? Number(set[0].value) : null })
  } catch (e) {
    return json(502, { error: 'Er ging iets mis bij het ophalen. Probeer het later opnieuw.' })
  }
}
