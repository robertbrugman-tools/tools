// Leest een ICS-agenda (Google, Outlook, Apple, Proton) en geeft alleen de bezette tijdvakken terug.
// Titels, locaties en deelnemers worden nooit bewaard.

const ical = require('node-ical')
const T = require('./vrij-tijd')

const MAX_BYTES = 15 * 1024 * 1024

function normaliseerUrl(invoer) {
  let u = String(invoer || '').trim()
  if (/^webcal:\/\//i.test(u)) u = 'https://' + u.slice(9)
  let url
  try { url = new URL(u) } catch (e) { throw fout('ONGELDIG', 'Dit is geen geldige link.') }
  if (url.protocol !== 'https:') throw fout('ONGELDIG', 'De link moet met https:// of webcal:// beginnen.')
  const h = url.hostname.toLowerCase()
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^[\d.]+$/.test(h) || h.includes(':')) {
    throw fout('ONGELDIG', 'Deze link is niet toegestaan.')
  }
  return url.toString()
}

function fout(code, bericht) { const e = new Error(bericht); e.code = code; return e }

async function haalIcsOp(url, { timeoutMs = 10000 } = {}) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'text/calendar, text/plain, */*' } })
    if (!res.ok) throw fout('HTTP', `De agenda antwoordde met status ${res.status}.`)
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > MAX_BYTES) throw fout('TE_GROOT', 'De agenda is te groot om te lezen.')
    const tekst = buf.toString('utf8')
    if (!/BEGIN:VCALENDAR/i.test(tekst)) throw fout('GEEN_ICS', 'Dit lijkt geen agenda (ICS) te zijn.')
    return tekst
  } catch (err) {
    if (err.name === 'AbortError') throw fout('TIMEOUT', 'De agenda reageerde niet op tijd.')
    if (err.code) throw err
    throw fout('NETWERK', 'De agenda kon niet worden opgehaald.')
  } finally { clearTimeout(t) }
}

function isVrij(e) {
  const transp = String(e.transparency || '').toUpperCase()
  const status = String(e.status || '').toUpperCase()
  const ms = String(e['MICROSOFT-CDO-BUSYSTATUS'] || e['X-MICROSOFT-CDO-BUSYSTATUS'] || '').toUpperCase()
  return transp === 'TRANSPARENT' || status === 'CANCELLED' || ms === 'FREE'
}

// Hele-dag-afspraken hebben geen kloktijd. node-ical maakt er een lokale middernacht van,
// dus we lezen de datum met de lokale getters en zetten die om naar middernacht in Nederland.
function datumVanDateOnly(d) {
  return `${d.getFullYear()}-${T.pad(d.getMonth() + 1)}-${T.pad(d.getDate())}`
}

function naarInterval(start, einde, heleDag) {
  if (!(start instanceof Date) || isNaN(start)) return null
  if (heleDag) {
    const ds = datumVanDateOnly(start)
    const de = einde instanceof Date && !isNaN(einde) ? datumVanDateOnly(einde) : T.plusDagen(ds, 1)
    const s = T.lokaalNaarEpoch(ds, '00:00')
    let e = T.lokaalNaarEpoch(de > ds ? de : T.plusDagen(ds, 1), '00:00')
    if (e <= s) e = T.lokaalNaarEpoch(T.plusDagen(ds, 1), '00:00')
    return { s, e }
  }
  const s = start.getTime()
  let e = einde instanceof Date && !isNaN(einde) ? einde.getTime() : s + 30 * T.MIN
  if (e <= s) e = s + 30 * T.MIN
  return { s, e }
}

// Geeft [{ s, e }] (epoch ms) met alles wat tussen van en tot bezet is.
function bezetteTijd(tekst, van, tot) {
  const data = ical.sync.parseICS(tekst)
  const uit = []
  const binnen = (iv) => iv && iv.e > van && iv.s < tot
  for (const sleutel of Object.keys(data)) {
    const ev = data[sleutel]
    if (!ev || ev.type !== 'VEVENT') continue
    try {
      if (isVrij(ev)) continue
      const heleDag = ev.datetype === 'date'
      if (ev.rrule) {
        const inst = ical.expandRecurringEvent(ev, {
          from: new Date(van - T.DAG), to: new Date(tot + T.DAG), excludeExdates: true, includeOverrides: true,
        })
        for (const i of inst) {
          const bron = i.event || ev
          if (bron !== ev && isVrij(bron)) continue
          const iv = naarInterval(i.start, i.end, i.isFullDay === true || heleDag)
          if (binnen(iv)) uit.push(iv)
        }
      } else {
        const iv = naarInterval(ev.start, ev.end, heleDag)
        if (binnen(iv)) uit.push(iv)
      }
    } catch (e) { /* één kapotte afspraak mag de rest niet blokkeren */ }
  }
  return uit
}

module.exports = { normaliseerUrl, haalIcsOp, bezetteTijd }
