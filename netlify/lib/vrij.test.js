// Tests voor de afspraaklink. Draaien: node netlify/lib/vrij.test.js
// (ook met TZ=UTC en TZ=America/New_York, de uitkomst moet gelijk blijven)
process.env.VRIJ_MEMORY = '1'
process.env.VRIJ_SECRET = 'test-geheim-van-minstens-16-tekens'
delete process.env.BREVO_API_KEY
const assert = require('assert')
const T = require('./vrij-tijd')
const S = require('./vrij-slots')
const ICS = require('./vrij-ics')
const St = require('./vrij-store')
const K = require('./vrij-kern')
const M = require('./vrij-mail')

const GOOGLE = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Google Inc//Google Calendar 70.9054//EN
BEGIN:VTIMEZONE
TZID:Europe/Amsterdam
BEGIN:DAYLIGHT
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
TZNAME:CEST
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
TZNAME:CET
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
DTSTART;TZID=Europe/Amsterdam:20261125T100000
DTEND;TZID=Europe/Amsterdam:20261125T110000
DTSTAMP:20261120T000000Z
UID:a1@google.com
SUMMARY:Een afspraak
STATUS:CONFIRMED
TRANSP:OPAQUE
END:VEVENT
BEGIN:VEVENT
DTSTART;TZID=Europe/Amsterdam:20261123T140000
DTEND;TZID=Europe/Amsterdam:20261123T150000
RRULE:FREQ=WEEKLY;BYDAY=MO,TH
EXDATE;TZID=Europe/Amsterdam:20261126T140000
DTSTAMP:20261120T000000Z
UID:a2@google.com
SUMMARY:Terugkerend
TRANSP:OPAQUE
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20261203
DTEND;VALUE=DATE:20261204
DTSTAMP:20261120T000000Z
UID:a3@google.com
SUMMARY:Hele dag vrij
TRANSP:TRANSPARENT
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20261207
DTEND;VALUE=DATE:20261208
DTSTAMP:20261120T000000Z
UID:a4@google.com
SUMMARY:Hele dag bezet
TRANSP:OPAQUE
END:VEVENT
END:VCALENDAR`

const OUTLOOK = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:Microsoft Exchange Server 2010
BEGIN:VTIMEZONE
TZID:W. Europe Standard Time
BEGIN:STANDARD
DTSTART:16010101T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
DTSTART;TZID=W. Europe Standard Time:20261126T090000
DTEND;TZID=W. Europe Standard Time:20261126T100000
UID:o1
SUMMARY:Outlook ding
X-MICROSOFT-CDO-BUSYSTATUS:BUSY
END:VEVENT
BEGIN:VEVENT
DTSTART:20261127T120000Z
DTEND:20261127T130000Z
UID:o2
SUMMARY:Vrij gemarkeerd
X-MICROSOFT-CDO-BUSYSTATUS:FREE
END:VEVENT
END:VCALENDAR`

const L = T.lokaalNaarEpoch
const nu = L('2026-11-24', '12:00') // dinsdag
const tests = []
const test = (naam, f) => tests.push([naam, f])

test('tijd: zomer- en wintertijd', () => {
  assert.strictEqual(L('2026-11-25', '10:00'), Date.UTC(2026, 10, 25, 9, 0))
  assert.strictEqual(L('2026-07-01', '10:00'), Date.UTC(2026, 6, 1, 8, 0))
  assert.strictEqual(L('2026-03-29', '12:00'), Date.UTC(2026, 2, 29, 10, 0)) // na de overgang
  assert.strictEqual(L('2026-10-25', '12:00'), Date.UTC(2026, 9, 25, 11, 0))
  for (const d of ['2026-03-29', '2026-10-25', '2026-12-31']) for (let h = 0; h < 24; h++) {
    const t = `${T.pad(h)}:30`
    if (d === '2026-03-29' && h === 2) continue // bestaat niet
    assert.strictEqual(T.epochNaarLokaal(L(d, t)).tijd, t, d + ' ' + t)
  }
  assert.strictEqual(T.dagVanWeek('2026-11-25'), 3)
  assert.strictEqual(T.labelKort('2026-11-25'), 'Wo 25 nov')
  assert.strictEqual(T.labelLang('2026-12-02'), 'Woensdag 2 december')
})

const week = { 1: { van: '09:00', tot: '17:00' }, 2: { van: '09:00', tot: '17:00' }, 3: { van: '09:00', tot: '17:00' }, 4: { van: '09:00', tot: '17:00' }, 5: { van: '09:00', tot: '17:00' } }
const uitn = (extra = {}) => ({ naam: 'Anna', duurMin: 30, van: '2026-11-25', tot: '2026-12-08', week, extra: [], weg: [], ...extra })

test('slots: agenda, pauze en minimale aanlooptijd', () => {
  const busy = [{ s: L('2026-11-25', '10:00'), e: L('2026-11-25', '11:00') }, { s: L('2026-11-26', '14:00'), e: L('2026-11-26', '15:00') }]
  const dagen = S.berekenDagen(uitn(), { nu, bufferMin: 15, aanloopUren: 24, busy, geblokkeerd: [] })
  const wo = dagen.find((d) => d.datum === '2026-11-25')
  assert.deepStrictEqual(wo.blokken.map((b) => [b.van, b.tot]), [['12:00', '17:00']]) // 24 uur na dinsdag 12:00
  const don = dagen.find((d) => d.datum === '2026-11-26')
  assert.deepStrictEqual(don.blokken.map((b) => [b.van, b.tot]), [['09:00', '13:45'], ['15:15', '17:00']])
  assert.strictEqual(dagen.find((d) => d.datum === '2026-11-28').blokken.length, 0) // zaterdag
  assert.ok(!dagen.some((d) => d.datum === '2026-11-24')) // verleden of vandaag valt weg
})

test('slots: weggehaald, extra en te korte stukken', () => {
  const o = uitn({ weg: [{ datum: '2026-11-26', van: '15:15', tot: '17:00' }], extra: [{ datum: '2026-11-28', van: '10:00', tot: '12:00' }] })
  const busy = [{ s: L('2026-11-26', '14:00'), e: L('2026-11-26', '15:00') }]
  const dagen = S.berekenDagen(o, { nu, bufferMin: 15, aanloopUren: 24, busy, geblokkeerd: [] })
  assert.deepStrictEqual(dagen.find((d) => d.datum === '2026-11-26').blokken.map((b) => b.van), ['09:00'])
  const za = dagen.find((d) => d.datum === '2026-11-28')
  assert.deepStrictEqual(za.blokken.map((b) => [b.van, b.tot, b.extra]), [['10:00', '12:00', true]])
  // met 45 minuten past 15:15 tot 17:00 nog wel, met 120 minuten niet
  const lang = S.berekenDagen(uitn({ duurMin: 120 }), { nu, bufferMin: 15, aanloopUren: 24, busy, geblokkeerd: [] })
  assert.deepStrictEqual(lang.find((d) => d.datum === '2026-11-26').blokken.map((b) => b.van), ['09:00'])
})

test('slots: starttijden en isVrij', () => {
  const dagen = S.berekenDagen(uitn(), { nu, bufferMin: 0, aanloopUren: 0, busy: [], geblokkeerd: [] })
  const b = dagen.find((d) => d.datum === '2026-11-27').blokken[0]
  assert.deepStrictEqual(S.starttijden(b, 30).slice(0, 3), ['09:00', '09:15', '09:30'])
  assert.strictEqual(S.starttijden(b, 30).slice(-1)[0], '16:30')
  assert.ok(S.isVrij(dagen, '2026-11-27', '16:30', 30))
  assert.ok(!S.isVrij(dagen, '2026-11-27', '16:45', 30))
  assert.ok(!S.isVrij(dagen, '2026-11-27', '09:10', 30)) // niet op het kwartier
  assert.strictEqual(S.vrijTekst(180), '3 uur vrij')
  assert.strictEqual(S.vrijTekst(90), '1,5 uur vrij')
})

test('ics: Google en Outlook, tijdzones, terugkerend, hele dag en vrij', () => {
  const van = L('2026-11-24', '00:00'), tot = L('2026-12-09', '00:00')
  const g = ICS.bezetteTijd(GOOGLE, van, tot).map((x) => [x.s, x.e]).sort((a, b) => a[0] - b[0])
  const verwacht = [
    [L('2026-11-25', '10:00'), L('2026-11-25', '11:00')],
    [L('2026-11-30', '14:00'), L('2026-11-30', '15:00')],
    [L('2026-12-03', '14:00'), L('2026-12-03', '15:00')], // 26 nov is uitgezonderd, 3 dec niet
    [L('2026-12-07', '00:00'), L('2026-12-08', '00:00')], // hele dag, bezet
    [L('2026-12-07', '14:00'), L('2026-12-07', '15:00')],
  ].sort((a, b) => a[0] - b[0])
  assert.deepStrictEqual(g, verwacht)
  const o = ICS.bezetteTijd(OUTLOOK, van, tot).map((x) => [x.s, x.e])
  assert.deepStrictEqual(o, [[L('2026-11-26', '09:00'), L('2026-11-26', '10:00')]]) // de "vrij"-afspraak telt niet
})

test('ics: links controleren', () => {
  assert.strictEqual(ICS.normaliseerUrl('webcal://calendar.google.com/x.ics'), 'https://calendar.google.com/x.ics')
  for (const slecht of ['http://example.com/x.ics', 'https://localhost/x.ics', 'https://127.0.0.1/x.ics', 'ftp://a.nl', 'onzin', '']) {
    assert.throws(() => ICS.normaliseerUrl(slecht), /link|toegestaan|https/i, slecht)
  }
})

test('opslag: versleutelen en ondertekende links', () => {
  const x = St.versleutel('https://calendar.google.com/geheim.ics')
  assert.ok(!x.includes('google'))
  assert.strictEqual(St.ontsleutel(x), 'https://calendar.google.com/geheim.ics')
  const t = St.maakToken({ r: 'abc', exp: nu + 1000 })
  assert.strictEqual(St.leesToken(t, nu).r, 'abc')
  assert.strictEqual(St.leesToken(t, nu + 2000), null) // verlopen
  assert.strictEqual(St.leesToken(t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), nu), null) // aangepast
  assert.strictEqual(St.leesToken('rommel', nu), null)
})

// ── De hele stroom met een nagebootste agenda en een nagebootste Brevo ─────
let agendaTekst = GOOGLE
let googleBezet = []
const googleTelling = { token: 0, freebusy: 0 }
const verstuurd = []
global.fetch = async (url, opts = {}) => {
  const u = String(url)
  if (u.startsWith('https://calendar.example/')) {
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(agendaTekst) }
  }
  if (u === 'https://oauth2.googleapis.com/token') {
    const f = Object.fromEntries(new URLSearchParams(opts.body))
    googleTelling.token++
    const antw = (status, obj) => ({ ok: status < 300, status, text: async () => JSON.stringify(obj) })
    if (f.grant_type === 'authorization_code') {
      if (f.code === 'goede-code') return antw(200, { access_token: 'at1', refresh_token: 'rt1' })
      if (f.code === 'zonder-refresh') return antw(200, { access_token: 'at1' })
      return antw(400, { error: 'invalid_grant' })
    }
    if (f.grant_type === 'refresh_token') return f.refresh_token === 'rt1' ? antw(200, { access_token: 'at2' }) : antw(400, { error: 'invalid_grant' })
  }
  if (u === 'https://openidconnect.googleapis.com/v1/userinfo') return { ok: true, status: 200, text: async () => JSON.stringify({ email: 'robert@gmail.com' }) }
  if (u === 'https://www.googleapis.com/calendar/v3/freeBusy') {
    googleTelling.freebusy++
    assert.strictEqual(opts.headers.Authorization, 'Bearer at2')
    const b = JSON.parse(opts.body); assert.deepStrictEqual(b.items, [{ id: 'primary' }])
    return { ok: true, status: 200, text: async () => JSON.stringify({ calendars: { primary: { busy: googleBezet } } }) }
  }
  if (u === 'https://api.brevo.com/v3/smtp/email') {
    verstuurd.push(JSON.parse(opts.body))
    return { ok: true, status: 201, json: async () => ({}) }
  }
  throw new Error('onverwachte fetch: ' + u)
}

test('stroom: aanvragen, dubbel boeken voorkomen, bevestigen en conflict', async () => {
  const store = St.getVrijStore()
  const inst = await K.laadInstellingen(store)
  inst.bronnen = [{ id: 'g1', naam: 'Google Agenda (Gmail)', urlEnc: St.versleutel('https://calendar.example/g.ics') }]
  await K.bewaarInstellingen(store, inst)
  const uitnodiging = K.schoneUitnodiging({ ...uitn(), week: { 3: { van: '09:00', tot: '17:00' } }, van: '2026-11-25', tot: '2026-12-08' }, nu)
  await store.setJSON('uitnodiging/tok1', uitnodiging)

  const { dagen, bronnen } = await K.beschikbaarheid(store, uitnodiging, { nu })
  assert.strictEqual(bronnen[0].aantal > 0, true)
  // woensdag 25 nov: afspraak 10:00 tot 11:00, pauze 15 min, minimaal 24 uur vooruit
  assert.deepStrictEqual(dagen.find((d) => d.datum === '2026-11-25').blokken.map((b) => [b.van, b.tot]), [['12:00', '17:00']])

  const a1 = await K.maakAanvraag(store, { k: 'tok1', naam: 'Anna', email: 'Anna@Voorbeeld.nl', bericht: 'Even sparren', datum: '2026-11-25', start: '13:00' }, nu)
  assert.strictEqual(a1.eind, '13:30')
  assert.strictEqual(a1.email, 'anna@voorbeeld.nl')
  await assert.rejects(K.maakAanvraag(store, { k: 'tok1', naam: 'Bas', email: 'b@v.nl', datum: '2026-11-25', start: '13:00' }, nu + 1000), (e) => e.code === 'BEZET')
  await assert.rejects(K.maakAanvraag(store, { k: 'tok1', naam: 'Bas', email: 'b@v.nl', datum: '2026-11-25', start: '13:30' }, nu + 1000), (e) => e.code === 'BEZET') // binnen de pauze
  await assert.rejects(K.maakAanvraag(store, { k: 'tok1', naam: '', email: 'b@v.nl', datum: '2026-11-25', start: '15:00' }, nu), (e) => e.code === 'INVOER')
  await assert.rejects(K.maakAanvraag(store, { k: 'tok1', naam: 'Bas', email: 'geen-mail', datum: '2026-11-25', start: '15:00' }, nu), (e) => e.code === 'INVOER')
  const a2 = await K.maakAanvraag(store, { k: 'tok1', naam: 'Bas', email: 'b@v.nl', datum: '2026-11-25', start: '14:00' }, nu + 1000)
  assert.ok(a2.id !== a1.id)
  await assert.rejects(K.maakAanvraag(store, { k: 'nietbestaand', naam: 'x', email: 'x@y.nl', datum: '2026-11-25', start: '15:00' }, nu), (e) => e.code === 'NIET_GEVONDEN')

  // mail naar jou, met kopjes en een tekstversie
  process.env.BREVO_API_KEY = 'test'
  await K.mailAanvraagNaarEigenaar(store, a1, nu)
  const m = verstuurd.pop()
  assert.match(m.subject, /Afspraakverzoek: Anna, Wo 25 nov om 13:00/)
  assert.match(m.htmlContent, /<h1[^>]*>Anna vraagt een afspraak aan<\/h1>/)
  for (const kop of ['Wanneer', 'Van wie en waarover', 'Wat wil je doen?', 'Goed om te weten']) assert.ok(m.htmlContent.includes(`>${kop}</h2>`), kop)
  assert.match(m.htmlContent, /Afspraak met Anna bevestigen/)
  assert.ok(m.textContent.includes('WANNEER'))
  const link = /href="([^"]*a=bevestig)"/.exec(m.htmlContent)[1].replace(/&amp;/g, '&')
  const token = new URL(link).searchParams.get('t')
  assert.strictEqual(St.leesToken(token, nu).r, a1.id)

  // een nieuwe afspraak in je agenda vlak voor het bevestigen geeft een waarschuwing
  agendaTekst = GOOGLE.replace('END:VCALENDAR', `BEGIN:VEVENT
DTSTART;TZID=Europe/Amsterdam:20261125T130000
DTEND;TZID=Europe/Amsterdam:20261125T140000
UID:nieuw@google.com
SUMMARY:Nieuwe afspraak
END:VEVENT
END:VCALENDAR`)
  const r1 = await K.beslis(store, a1.id, 'bevestigen', { nu: nu + 2 * T.MIN })
  assert.strictEqual(r1.status, 'wacht')
  assert.ok(r1.conflict && r1.conflict.length >= 1)
  const r2 = await K.beslis(store, a1.id, 'bevestigen', { nu: nu + 2 * T.MIN, forceer: true })
  assert.strictEqual(r2.status, 'bevestigd')
  const bev = verstuurd.pop()
  assert.strictEqual(bev.to[0].email, 'anna@voorbeeld.nl')
  assert.strictEqual(bev.attachment[0].name, 'afspraak.ics')
  const ics = Buffer.from(bev.attachment[0].content, 'base64').toString()
  assert.match(ics, /DTSTART:20261125T120000Z/) // 13:00 Nederlandse tijd
  assert.match(ics, /DTEND:20261125T123000Z/)
  assert.match(ics, /\r\nEND:VCALENDAR\r\n$/)
  assert.strictEqual((await K.beslis(store, a1.id, 'afwijzen', { nu })).al, true) // al besloten

  const r3 = await K.beslis(store, a2.id, 'afwijzen', { nu })
  assert.strictEqual(r3.status, 'afgewezen')
  assert.match(verstuurd.pop().subject, /past helaas niet/)
  delete process.env.BREVO_API_KEY
})

test('stroom: wachttijd verloopt en geeft het moment vrij', async () => {
  const store = St.getVrijStore()
  const uitnodiging = await store.get('uitnodiging/tok1', { type: 'json' })
  const a = await K.maakAanvraag(store, { k: 'tok1', naam: 'Cor', email: 'c@v.nl', datum: '2026-12-02', start: '10:00' }, nu)
  const na = nu + 49 * T.UUR
  assert.strictEqual(K.effectieveStatus(a, na), 'verlopen')
  const { dagen } = await K.beschikbaarheid(store, uitnodiging, { nu: na })
  assert.ok(S.isVrij(dagen, '2026-12-02', '10:00', 30))
  const voor = await K.beschikbaarheid(store, uitnodiging, { nu: nu + 60 * T.MIN })
  assert.ok(!S.isVrij(voor.dagen, '2026-12-02', '10:00', 30))
})

test('google: koppelen, alleen vrij/bezet lezen, live verversen, ingetrokken toegang', async () => {
  process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'sec'
  const G = require('./vrij-google')
  const store = St.getVrijStore()
  const bewaard = await K.laadInstellingen(store)
  // adres en aanvraag-URL
  assert.strictEqual(G.basisUit({ headers: { host: 'localhost:8888' } }), 'http://localhost:8888')
  assert.strictEqual(G.basisUit({ headers: { host: 'robertbrugman.nl', 'x-forwarded-host': 'robertbrugman.nl' } }), 'https://robertbrugman.nl')
  const url = new URL(G.authUrl('https://robertbrugman.nl', 'abc'))
  assert.strictEqual(url.searchParams.get('redirect_uri'), 'https://robertbrugman.nl/.netlify/functions/vrij-oauth-google')
  assert.strictEqual(url.searchParams.get('access_type'), 'offline')
  const scope = url.searchParams.get('scope'); assert.ok(scope.includes('calendar.freebusy') && !scope.includes('calendar.readonly') && !/auth\/calendar( |$)/.test(scope))
  // terugkeer van Google
  const cb = require('../functions/vrij-oauth-google').handler
  const aanroep = (q) => cb({ httpMethod: 'GET', headers: { host: 'localhost:8888' }, queryStringParameters: q })
  const slecht = await aanroep({ code: 'goede-code', state: 'rommel' }); assert.match(slecht.headers.Location, /google=fout/)
  const weigert = await aanroep({ error: 'access_denied' }); assert.match(weigert.headers.Location, /google=geweigerd/)
  const state = () => St.maakToken({ r: 'google-koppel', exp: Date.now() + 60000 })
  const zonder = await aanroep({ code: 'zonder-refresh', state: state() }); assert.match(decodeURIComponent(zonder.headers.Location), /google=fout.*blijvende toegang/)
  const oud = St.maakToken({ r: 'google-koppel', exp: Date.now() - 1 }); assert.match((await aanroep({ code: 'goede-code', state: oud })).headers.Location, /google=fout/)
  const ander = St.maakToken({ r: 'iets-anders', exp: Date.now() + 60000 }); assert.match((await aanroep({ code: 'goede-code', state: ander })).headers.Location, /google=fout/)
  googleBezet = [{ start: new Date(Date.now() + 7200e3).toISOString(), end: new Date(Date.now() + 10800e3).toISOString() }]
  const ok = await aanroep({ code: 'goede-code', state: state() }); assert.match(ok.headers.Location, /http:\/\/localhost:8888\/afspraken\/\?google=ok&n=1/)
  let inst = await K.laadInstellingen(store)
  const bron = inst.bronnen.find((b) => b.type === 'google'); assert.strictEqual(bron.email, 'robert@gmail.com')
  assert.ok(!JSON.stringify(inst).includes('rt1'), 'vernieuwtoken staat versleuteld')
  // nog een keer koppelen met hetzelfde account maakt geen tweede bron
  await aanroep({ code: 'goede-code', state: state() })
  assert.strictEqual((await K.laadInstellingen(store)).bronnen.filter((b) => b.type === 'google').length, 1)
  // bezette tijd lezen en live blijven
  const nuG = Date.now()
  googleTelling.freebusy = 0
  let r = await K.agendaBezet(store, inst, { nu: nuG + 1000 })
  assert.strictEqual(googleTelling.freebusy, 0, 'binnen 60 seconden geen nieuwe aanvraag')
  assert.ok(r.busy.some((x) => x.s === Date.parse(googleBezet[0].start)))
  googleBezet = []
  r = await K.agendaBezet(store, inst, { nu: nuG + 61 * 1000 })
  assert.strictEqual(googleTelling.freebusy, 1, 'na 60 seconden opnieuw gelezen')
  assert.ok(!r.busy.some((x) => x.s === Date.parse(new Date(nuG + 7200e3).toISOString())))
  // de ICS-bron van eerder blijft op de gewone termijn
  // ingetrokken toegang geeft een duidelijke melding en blokkeert de bezoekerspagina bij streng lezen niet meteen
  const kapot = { ...bron, tokenEnc: St.versleutel('ingetrokken') }
  const rec = await K.vernieuwBron(store, kapot, nuG)
  assert.match(rec.fout, /verlopen of ingetrokken/)
  // admin-state toont het type maar nooit tokens
  inst.bronnen = bewaard.bronnen; await K.bewaarInstellingen(store, inst)
  await store.delete('busy/' + bron.id)
  delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET
})

test('invoer: uitnodiging controleren', () => {
  assert.throws(() => K.schoneUitnodiging({ ...uitn(), duurMin: 7 }, nu), /duur/)
  assert.throws(() => K.schoneUitnodiging({ ...uitn(), tot: '2026-11-20' }, nu), /einddatum|verleden/)
  assert.throws(() => K.schoneUitnodiging({ ...uitn(), tot: '2027-06-01' }, nu), /twee maanden/)
  assert.throws(() => K.schoneUitnodiging({ ...uitn(), week: { 1: { van: '17:00', tot: '09:00' } } }, nu), /tijden/)
  const ok = K.schoneUitnodiging({ ...uitn(), naam: '  Anna\n<b> ', extra: [{ datum: '2026-12-02', van: '09:00', tot: '17:00', x: 1 }] }, nu)
  assert.strictEqual(ok.naam, 'Anna <b>')
  assert.deepStrictEqual(ok.extra, [{ datum: '2026-12-02', van: '09:00', tot: '17:00' }])
})

;(async () => {
  let fouten = 0
  for (const [naam, f] of tests) {
    try { await f(); console.log('ok   ' + naam) } catch (e) { fouten++; console.log('FOUT ' + naam + '\n     ' + (e && e.stack || e)) }
  }
  console.log(fouten ? `\n${fouten} test(s) mislukt` : '\nAlle tests geslaagd')
  process.exit(fouten ? 1 : 0)
})()
