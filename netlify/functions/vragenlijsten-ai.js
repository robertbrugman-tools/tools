// AI-duiding van een afgeronde vragenlijst.
// Aanbieder via env var VL_AI_PROVIDER: anthropic | mistral | mock (leeg = uitgeschakeld).
//   anthropic: SUMMARIZE_ANTHROPIC_KEY of ANTHROPIC_API_KEY (zelfde sleutel als Linkbeheer/Respyre)
//   mistral:   MISTRAL_API_KEY
//   VL_AI_MODEL overschrijft het standaardmodel.
// Alleen scores en vraagteksten gaan mee, geen naam, e-mail of datum.
// Lezen en wegschrijven gebeurt met het token van de gebruiker, dus de database-rechten (RLS) gelden.
const { checkAccess } = require('../lib/hub-auth')
const { score } = require('../../vragenlijsten/scoring.js')
const DEFS = { ysq: require('../lib/vragenlijsten-ysq.json'), smi: require('../lib/vragenlijsten-smi.json') }

const HUB_URL = 'https://swrunlzeydmcskceqdju.supabase.co'
const HUB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN3cnVubHpleWRtY3NrY2VxZGp1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzczNjE2MDgsImV4cCI6MjA5MjkzNzYwOH0.V7haNdFPFJuvJJTbjhiUzKrWG8trW4UeRIJveAhFOgs'
const DEFAULT_MODEL = { anthropic: 'claude-sonnet-5', mistral: 'mistral-large-latest', mock: 'mock' }

const json = (statusCode, obj) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) })

function config() {
  const provider = (process.env.VL_AI_PROVIDER || '').trim().toLowerCase()
  if (!DEFAULT_MODEL[provider]) return null
  const key = provider === 'anthropic' ? (process.env.SUMMARIZE_ANTHROPIC_KEY || process.env.ANTHROPIC_API_KEY)
    : provider === 'mistral' ? process.env.MISTRAL_API_KEY : 'mock'
  if (!key) return null
  return { provider, key, model: process.env.VL_AI_MODEL || DEFAULT_MODEL[provider] }
}

const SYSTEM = `Je helpt een cliënt in schematherapie om de uitslag van een vragenlijst te begrijpen. Schrijf in helder, warm en zakelijk Nederlands, in de je-vorm.
Regels:
- Je stelt geen diagnose en doet geen uitspraken over stoornissen. Je beschrijft wat de scores kunnen betekenen, in voorzichtige termen ("kan wijzen op", "lijkt").
- Baseer je uitsluitend op de gegeven scores en uitspraken. Verzin niets.
- Leg bij elk opvallend schema of elke opvallende modus kort uit wat het inhoudt en hoe het zich in het dagelijks leven kan laten zien.
- Benoem ook wat relatief laag scoort of gunstig is.
- Sluit af met 3 tot 5 concrete vragen die de cliënt kan meenemen naar de psycholoog.
- Als uitspraken over jezelf pijn doen of anderen schade toebrengen hoog scoren, benoem dat rustig en raad aan dit met de psycholoog te bespreken; bij acute nood: 113 of 0800-0113 (113 Zelfmoordpreventie).
- Gebruik geen gedachtestreepjes en geen markdown-opmaak met sterretjes of hekjes. Gebruik korte tussenkopjes op een eigen regel en houd het onder de 500 woorden.`

function buildPrompt(q, r) {
  const text = new Map(q.items.map((i) => [i.n, i.text]))
  const label = new Map(q.scale.map((o) => [o.value, o.label]))
  const L = [`Vragenlijst: ${q.title}`, `Antwoordschaal: ${q.scale.map((o) => `${o.value} = ${o.label}`).join('; ')}`]
  L.push(r.type === 'ysq'
    ? `Scoring: per schema het gemiddelde (1 tot 6; volgens de handleiding zijn gemiddelden boven 2,5 relevant) en het aantal antwoorden van ${r.cutoff} of hoger.`
    : 'Scoring: per modus het gemiddelde (1 tot 6) en het aantal antwoorden 5 of 6. Voor Blije kind en Gezonde volwassene is hoger gunstig; voor de andere modi is hoger ongunstig.')
  L.push('', 'Resultaten per schaal (van hoog naar laag gemiddelde):')
  for (const s of [...r.scales].sort((a, b) => b.mean - a.mean)) {
    L.push(`- ${s.name}${s.positive ? ' (gezonde modus)' : ''}: gemiddelde ${s.mean.toFixed(2)}, ${s.highCount} van ${s.itemCount} hoog`)
  }
  const high = r.scales.flatMap((s) => s.items.filter((i) => i.value >= 4).map((i) => ({ ...i, scale: s.name })))
  if (high.length) {
    L.push('', 'Uitspraken met antwoord 4 of hoger:')
    for (const h of high.sort((a, b) => b.value - a.value).slice(0, 40)) L.push(`- [${h.scale}] "${text.get(h.n)}" → ${h.value} (${label.get(h.value)})`)
  }
  L.push('', 'Schrijf nu de duiding.')
  return L.join('\n')
}

async function callAi(cfg, prompt, r) {
  if (cfg.provider === 'mock') {
    const top = r.scales.filter((s) => !s.positive).sort((a, b) => b.mean - a.mean).slice(0, 3)
    return `Testduiding (geen echte AI)\n\nDe drie hoogste schalen zijn: ${top.map((s) => `${s.name} (${s.mean.toFixed(2)})`).join(', ')}.\n\nVragen voor je psycholoog\n1. Herken je jezelf hierin?\n2. In welke situaties merk je dit het meest?`
  }
  if (cfg.provider === 'mistral') {
    const res = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
      body: JSON.stringify({ model: cfg.model, temperature: 0.3, max_tokens: 1500, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }] }),
    })
    if (!res.ok) throw new Error(`Mistral gaf een fout (${res.status})`)
    const j = await res.json()
    return String(j.choices?.[0]?.message?.content || '').trim()
  }
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: cfg.model, max_tokens: 1500, system: SYSTEM, messages: [{ role: 'user', content: prompt }] }),
  })
  if (!res.ok) throw new Error(`Anthropic gaf een fout (${res.status})`)
  const j = await res.json()
  return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim()
}

exports.handler = async (event) => {
  if (event.httpMethod === 'GET') return json(200, { enabled: !!config() })
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' }
  const denied = await checkAccess(event, 'vragenlijsten')
  if (denied) return denied
  const cfg = config()
  if (!cfg) return json(503, { error: 'AI-duiding is nog niet ingesteld (VL_AI_PROVIDER).' })

  const token = (event.headers.authorization || event.headers.Authorization || '').replace(/^Bearer\s+/i, '')
  const H = { apikey: HUB_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  let id
  try { id = JSON.parse(event.body || '{}').id } catch (_) {}
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) return json(400, { error: 'Ongeldig verzoek' })

  const me = await (await fetch(`${HUB_URL}/auth/v1/user`, { headers: H })).json()
  const rows = await (await fetch(`${HUB_URL}/rest/v1/vl_submissions?select=id,user_id,slug,status,answers&id=eq.${id}`, { headers: H })).json()
  const sub = Array.isArray(rows) ? rows[0] : null
  // Alleen de cliënt zelf vraagt een duiding aan; een psycholoog kan hem daarna lezen.
  if (!sub || sub.user_id !== me.id) return json(404, { error: 'Niet gevonden' })
  if (sub.status !== 'completed') return json(400, { error: 'Rond de vragenlijst eerst af' })

  const set = await (await fetch(`${HUB_URL}/rest/v1/vl_settings?select=value&key=eq.ysq_cutoff`, { headers: H })).json()
  const cutoff = Number(Array.isArray(set) && set[0] ? set[0].value : NaN)
  const q = DEFS[sub.slug]
  const r = score(q, sub.answers, Number.isInteger(cutoff) ? cutoff : undefined)

  try {
    const text = await callAi(cfg, buildPrompt(q, r), r)
    if (!text) throw new Error('Lege reactie van de AI')
    const created = new Date().toISOString()
    const up = await fetch(`${HUB_URL}/rest/v1/vl_submissions?id=eq.${id}`, {
      method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' },
      body: JSON.stringify({ ai_text: text, ai_model: cfg.model, ai_created_at: created }),
    })
    if (!up.ok) throw new Error('Opslaan van de duiding mislukt (' + up.status + ')')
    return json(200, { text, model: cfg.model, created_at: created })
  } catch (e) {
    return json(502, { error: e.message })
  }
}
