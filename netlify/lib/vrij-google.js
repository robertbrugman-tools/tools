// Koppeling met Google Agenda via inloggen (OAuth). Alleen het recht "vrij/bezet" (calendar.freebusy):
// we zien dus nooit titels, deelnemers of beschrijvingen, alleen wanneer je bezet bent.
// De vernieuwtoken staat versleuteld op de server en gaat nooit naar de browser.

const SCOPES = 'openid email https://www.googleapis.com/auth/calendar.freebusy'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'
const FREEBUSY_URL = 'https://www.googleapis.com/calendar/v3/freeBusy'

function fout(code, bericht) { const e = new Error(bericht); e.code = code; return e }

function beschikbaar() { return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) }

// Het adres waarop deze site nu draait (lokaal of live), voor de terugkeer-URL bij Google.
function basisUit(event) {
  const h = (event && event.headers) || {}
  const host = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim()
  if (!host) throw fout('INVOER', 'Kan het siteadres niet bepalen.')
  const lokaal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)
  return (lokaal ? 'http://' : 'https://') + host
}
const redirectUri = (basis) => basis + '/.netlify/functions/vrij-oauth-google'

function authUrl(basis, state) {
  const u = new URL(AUTH_URL)
  u.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID)
  u.searchParams.set('redirect_uri', redirectUri(basis))
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('scope', SCOPES)
  u.searchParams.set('access_type', 'offline')
  u.searchParams.set('prompt', 'consent select_account')
  u.searchParams.set('state', state)
  return u.toString()
}

async function http(url, opties, timeoutMs = 10000) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...opties, signal: ac.signal })
    const tekst = await res.text()
    let json = null
    try { json = JSON.parse(tekst) } catch (e) { /* geen json */ }
    return { ok: res.ok, status: res.status, json: json || {} }
  } catch (e) {
    throw fout('GOOGLE_NETWERK', e.name === 'AbortError' ? 'Google reageerde te langzaam.' : 'Geen verbinding met Google.')
  } finally { clearTimeout(t) }
}
const formulier = (o) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() })

// Code uit de terugkeer-URL inwisselen voor tokens en het adres van het account.
async function wissel(code, basis) {
  const r = await http(TOKEN_URL, formulier({
    code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri(basis), grant_type: 'authorization_code',
  }))
  if (!r.ok || !r.json.access_token) throw fout('GOOGLE_AUTH', 'Google weigerde de koppeling. Probeer het opnieuw.')
  if (!r.json.refresh_token) throw fout('GOOGLE_AUTH', 'Google gaf geen blijvende toegang. Verwijder "Afspraaklink" bij je Google-account onder Beveiliging, Apps met toegang, en probeer opnieuw.')
  const info = await http(USERINFO_URL, { headers: { Authorization: 'Bearer ' + r.json.access_token } })
  return { refreshToken: r.json.refresh_token, email: (info.json && info.json.email) || '' }
}

async function toegangsToken(refreshToken) {
  const r = await http(TOKEN_URL, formulier({
    refresh_token: refreshToken, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token',
  }))
  if (r.ok && r.json.access_token) return r.json.access_token
  if (r.json.error === 'invalid_grant') throw fout('GOOGLE_VERLOPEN', 'De koppeling met Google is verlopen of ingetrokken. Koppel opnieuw.')
  throw fout('GOOGLE_AUTH', 'Google gaf geen toegang (' + (r.json.error || r.status) + ').')
}

// Bezette tijd van de hoofdagenda tussen van en tot (epoch ms), als [{s,e}].
async function bezetteTijd(refreshToken, van, tot) {
  const token = await toegangsToken(refreshToken)
  const r = await http(FREEBUSY_URL, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeMin: new Date(van).toISOString(), timeMax: new Date(tot).toISOString(), items: [{ id: 'primary' }] }),
  })
  if (r.status === 401 || r.status === 403) throw fout('GOOGLE_AUTH', 'Google gaf geen toegang tot je agenda. Koppel opnieuw en vink het agenda-recht aan.')
  if (!r.ok) throw fout('GOOGLE_AUTH', 'Google kon je agenda niet lezen (' + r.status + ').')
  const cal = (r.json.calendars && r.json.calendars.primary) || {}
  if (cal.errors && cal.errors.length) throw fout('GOOGLE_AUTH', 'Google kon je agenda niet lezen (' + cal.errors[0].reason + ').')
  return (cal.busy || []).map((b) => ({ s: Date.parse(b.start), e: Date.parse(b.end) })).filter((x) => Number.isFinite(x.s) && Number.isFinite(x.e) && x.e > x.s)
}

module.exports = { beschikbaar, basisUit, authUrl, wissel, bezetteTijd, redirectUri }
