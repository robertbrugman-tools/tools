// Realtime Analytics: koppeling met Google, gekozen property en gekoppelde menubalk-apps.
// De site en de menubalk krijgen alleen een tijdelijke toegangssleutel (max. 1 uur, alleen lezen) en halen
// de cijfers daarmee zelf bij Google op. Zo kost verversen geen Netlify-credits.
// Eigen Google-app (GA_GOOGLE_CLIENT_ID en GA_GOOGLE_CLIENT_SECRET), los van die van de Afspraaklink.
// Opslag en versleuteling lopen wel via vrij-store. Eigen sleutels beginnen met "ga/".

const crypto = require('crypto')
const { getVrijStore, versleutel, ontsleutel, maakToken, leesToken } = require('./vrij-store')
const { basisUit } = require('./vrij-google')

const RECHT = 'https://www.googleapis.com/auth/analytics.readonly'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const KOPPELING = 'ga/koppeling'
const KEUZE = 'ga/keuze'
const APPARAAT = 'ga/apparaat/'

function fout(code, bericht) { const e = new Error(bericht); e.code = code; return e }

const beschikbaar = () => !!(process.env.GA_GOOGLE_CLIENT_ID && process.env.GA_GOOGLE_CLIENT_SECRET)
const redirectUri = (basis) => basis + '/.netlify/functions/ga-oauth'

function authUrl(basis, nu) {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  u.search = new URLSearchParams({
    client_id: process.env.GA_GOOGLE_CLIENT_ID, redirect_uri: redirectUri(basis), response_type: 'code',
    scope: 'openid email ' + RECHT, access_type: 'offline', prompt: 'consent select_account',
    state: maakToken({ r: 'ga-koppel', exp: nu + 10 * 60e3 }),
  })
  return u.toString()
}

async function vraagToken(velden) {
  let res
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({ client_id: process.env.GA_GOOGLE_CLIENT_ID, client_secret: process.env.GA_GOOGLE_CLIENT_SECRET, ...velden }),
    })
  } catch (e) { throw fout('GOOGLE', 'Geen verbinding met Google.') }
  const json = await res.json().catch(() => ({}))
  if (res.ok && json.access_token) return json
  if (json.error === 'invalid_grant') throw fout('VERLOPEN', 'De koppeling met Google is verlopen. Koppel opnieuw.')
  throw fout('GOOGLE', `Google gaf geen toegang (${json.error || res.status}).`)
}

// Na het inloggen bij Google: code inwisselen en de blijvende toegang versleuteld bewaren.
async function rondKoppelingAf(code, basis) {
  const t = await vraagToken({ code, grant_type: 'authorization_code', redirect_uri: redirectUri(basis) })
  if (!String(t.scope || '').split(' ').includes(RECHT)) throw fout('GOOGLE', 'Vink bij Google het vakje voor Analytics aan en probeer het opnieuw.')
  if (!t.refresh_token) throw fout('GOOGLE', 'Google gaf geen blijvende toegang. Probeer het opnieuw.')
  let email = ''
  try { email = JSON.parse(Buffer.from(String(t.id_token).split('.')[1], 'base64url')).email || '' } catch (e) { /* alleen voor weergave */ }
  await getVrijStore().setJSON(KOPPELING, { email, tokenEnc: versleutel(t.refresh_token) })
}

let bewaard = null // { bron, token, tot }: hergebruik zolang deze server leeft

async function toegang(koppeling, nu) {
  if (!bewaard || bewaard.bron !== koppeling.tokenEnc || bewaard.tot - nu < 15 * 60e3) {
    const t = await vraagToken({ refresh_token: ontsleutel(koppeling.tokenEnc), grant_type: 'refresh_token' })
    bewaard = { bron: koppeling.tokenEnc, token: t.access_token, tot: nu + (t.expires_in - 60) * 1000 }
  }
  return { token: bewaard.token, geldigSeconden: Math.floor((bewaard.tot - nu) / 1000) }
}

async function toestand(nu) {
  const store = getVrijStore()
  const [koppeling, keuze] = await Promise.all([store.get(KOPPELING, { type: 'json' }), store.get(KEUZE, { type: 'json' })])
  if (!koppeling) return { gekoppeld: false }
  return { gekoppeld: true, email: koppeling.email, keuze: keuze || null, ...(await toegang(koppeling, nu)) }
}

async function kies(p) {
  const tekst = (v) => String(v || '').slice(0, 120)
  if (!p || !/^properties\/\d+$/.test(p.id)) throw fout('INVOER', 'Onbekende property.')
  await getVrijStore().setJSON(KEUZE, { id: p.id, name: tekst(p.name), account: tekst(p.account) })
}

async function ontkoppel() {
  const store = getVrijStore()
  const koppeling = await store.get(KOPPELING, { type: 'json' })
  await Promise.all([store.delete(KOPPELING), store.delete(KEUZE)])
  bewaard = null
  // Ook bij Google intrekken. Lukt dat niet, dan is de sleutel hier in elk geval weg.
  if (koppeling) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', signal: AbortSignal.timeout(5000), body: new URLSearchParams({ token: ontsleutel(koppeling.tokenEnc) }) })
    } catch (e) { console.error('ga intrekken mislukt:', e.message) }
  }
}

// ── Menubalk ──────────────────────────────────────────────────────────────
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex')

const menubalkCode = (nu) => maakToken({ r: 'ga-menubalk', exp: nu + 2 * 60e3 })

async function wisselMenubalkCode(code, nu) {
  const p = leesToken(code, nu)
  if (!p || p.r !== 'ga-menubalk') throw fout('CODE', 'De koppelcode is verlopen. Klik opnieuw op Koppel menubalk.')
  const sleutel = 'gam_' + crypto.randomBytes(32).toString('base64url')
  await getVrijStore().setJSON(APPARAAT + hash(sleutel), { sinds: new Date(nu).toISOString() })
  return sleutel
}

async function isMenubalk(sleutel) {
  return /^gam_[\w-]{43}$/.test(sleutel) && !!(await getVrijStore().get(APPARAAT + hash(sleutel), { type: 'json' }))
}

async function vergeetMenubalken() {
  const store = getVrijStore()
  const { blobs } = await store.list({ prefix: APPARAAT })
  await Promise.all(blobs.map((b) => store.delete(b.key)))
}

module.exports = { beschikbaar, basisUit, authUrl, rondKoppelingAf, toestand, kies, ontkoppel, menubalkCode, wisselMenubalkCode, isMenubalk, vergeetMenubalken }
