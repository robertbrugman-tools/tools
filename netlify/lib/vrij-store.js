// Opslag (Netlify Blobs), versleuteling van agenda-links en ondertekende links voor bevestigen.
// Alleen op de server. De agenda-links komen nooit in de browser.

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const SITE_ID = '3811d4ae-1d5e-43ce-b299-bfa15db5a988'

// Geheugenopslag voor tests, met dezelfde werking als Blobs.
function geheugenStore() {
  const m = new Map()
  return {
    async get(key, opts) { const v = m.get(key); if (v === undefined) return null; return opts && opts.type === 'json' ? JSON.parse(v) : v },
    async setJSON(key, obj) { m.set(key, JSON.stringify(obj)) },
    async set(key, v) { m.set(key, String(v)) },
    async delete(key) { m.delete(key) },
    async list({ prefix = '' } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) } },
  }
}
// Lokaal testen (netlify dev): gewone bestanden in .netlify/vrij-lokaal. Raakt de echte opslag nooit aan.
function bestandStore(map) {
  fs.mkdirSync(map, { recursive: true })
  const pad = (k) => path.join(map, encodeURIComponent(k) + '.json')
  return {
    async get(key, opts) { try { const t = fs.readFileSync(pad(key), 'utf8'); return opts && opts.type === 'json' ? JSON.parse(t) : t } catch (e) { return null } },
    async setJSON(key, obj) { fs.writeFileSync(pad(key), JSON.stringify(obj)) },
    async set(key, v) { fs.writeFileSync(pad(key), JSON.stringify(String(v))) },
    async delete(key) { try { fs.unlinkSync(pad(key)) } catch (e) { /* bestond niet */ } },
    async list({ prefix = '' } = {}) { return { blobs: fs.readdirSync(map).filter((f) => f.endsWith('.json')).map((f) => decodeURIComponent(f.slice(0, -5))).filter((k) => k.startsWith(prefix)).map((key) => ({ key })) } },
  }
}
let geheugen

function getVrijStore() {
  if (process.env.VRIJ_MEMORY) return geheugen || (geheugen = geheugenStore())
  if (process.env.NETLIFY_DEV === 'true') return bestandStore(path.join(process.cwd(), '.netlify', 'vrij-lokaal'))
  const { getStore } = require('@netlify/blobs')
  return getStore({ name: 'vrij', siteID: SITE_ID, token: process.env.BLOBS_AUTH_TOKEN })
}

async function lijst(store, prefix) {
  const { blobs } = await store.list({ prefix })
  const items = await Promise.all(blobs.map((b) => store.get(b.key, { type: 'json' })))
  return items.filter(Boolean)
}

function geheim() {
  const s = process.env.VRIJ_SECRET
  // Lokaal testen (netlify dev) mag zonder echte sleutel: daar staat alleen testdata in de lokale opslag.
  if ((!s || s.length < 16) && process.env.NETLIFY_DEV === 'true') return 'lokale-testsleutel-alleen-voor-netlify-dev'
  if (!s || s.length < 16) {
    const e = new Error('VRIJ_SECRET is niet (of te kort) ingesteld in Netlify.')
    e.code = 'NO_SECRET'
    throw e
  }
  return s
}
function sleutel() { return crypto.createHash('sha256').update('vrij-enc:' + geheim()).digest() }

function versleutel(tekst) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', sleutel(), iv)
  const ct = Buffer.concat([c.update(String(tekst), 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
}
function ontsleutel(b64) {
  const buf = Buffer.from(b64, 'base64')
  const d = crypto.createDecipheriv('aes-256-gcm', sleutel(), buf.subarray(0, 12))
  d.setAuthTag(buf.subarray(12, 28))
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8')
}

function b64u(buf) { return Buffer.from(buf).toString('base64url') }
function handtekening(deel) { return crypto.createHmac('sha256', 'vrij-sign:' + geheim()).update(deel).digest() }

// Ondertekende link-token: { r: aanvraag-id, exp: epoch ms }
function maakToken(payload) {
  const deel = b64u(JSON.stringify(payload))
  return deel + '.' + b64u(handtekening(deel))
}
function leesToken(token, nu) {
  if (typeof token !== 'string' || token.length > 600 || !token.includes('.')) return null
  const [deel, sig] = token.split('.')
  const goed = handtekening(deel)
  let gegeven
  try { gegeven = Buffer.from(sig, 'base64url') } catch (e) { return null }
  if (gegeven.length !== goed.length || !crypto.timingSafeEqual(gegeven, goed)) return null
  try {
    const p = JSON.parse(Buffer.from(deel, 'base64url').toString('utf8'))
    if (!p || typeof p.r !== 'string' || typeof p.exp !== 'number' || p.exp < nu) return null
    return p
  } catch (e) { return null }
}

function nieuwId() { return crypto.randomBytes(8).toString('base64url') }

module.exports = { getVrijStore, lijst, versleutel, ontsleutel, maakToken, leesToken, nieuwId }
