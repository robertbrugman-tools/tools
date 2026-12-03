// Mails voor de afspraaklink (via Brevo) en het agendabestand (.ics) voor de bezoeker en voor jou.
// Zonder BREVO_API_KEY wordt er niets verstuurd; de aanvraag staat dan gewoon in je beheerscherm.

const T = require('./vrij-tijd')

const EIGENAAR_MAIL = () => process.env.VRIJ_MAIL_TO || 'robert@circe-advies.nl'
const AFZENDER_MAIL = () => process.env.VRIJ_MAIL_FROM || 'noreply@robertbrugman.nl'

function mailActief() { return !!process.env.BREVO_API_KEY }
function siteUrl() { return (process.env.VRIJ_SITE_URL || process.env.URL || 'https://robertbrugman.nl').replace(/\/$/, '') }

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
// Voor onderwerpregels en koppen: geen regeleinden of stuurtekens.
function schoon(s, max = 120) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

async function verstuur({ aan, onderwerp, html, tekst, replyTo, bijlagen, afzenderNaam }) {
  if (!mailActief()) {
    if (process.env.NETLIFY_DEV === 'true') console.log('\n[vrij] Lokaal: mail niet verstuurd (geen BREVO_API_KEY).\nAan: ' + aan.email + '\nOnderwerp: ' + onderwerp + '\n' + tekst + '\n')
    return { overgeslagen: true }
  }
  const body = {
    sender: { name: afzenderNaam || 'Mijn vrije tijd', email: AFZENDER_MAIL() },
    to: [{ email: aan.email, name: aan.naam || undefined }],
    subject: onderwerp,
    htmlContent: html,
    textContent: tekst,
  }
  if (replyTo) body.replyTo = { email: replyTo.email, name: replyTo.naam || undefined }
  if (bijlagen && bijlagen.length) body.attachment = bijlagen.map((b) => ({ name: b.naam, content: Buffer.from(b.inhoud, 'utf8').toString('base64') }))
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const e = new Error(`Brevo antwoordde met status ${res.status}.`)
    e.code = 'MAIL'
    throw e
  }
  return { verstuurd: true }
}

// ── Agendabestand ───────────────────────────────────────────────────────────────────────
function icsTekst(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n') }
function icsUtc(epoch) {
  const d = new Date(epoch)
  return `${d.getUTCFullYear()}${T.pad(d.getUTCMonth() + 1)}${T.pad(d.getUTCDate())}T${T.pad(d.getUTCHours())}${T.pad(d.getUTCMinutes())}${T.pad(d.getUTCSeconds())}Z`
}
function vouw(regel) {
  const uit = []
  let r = regel
  while (r.length > 74) { uit.push(r.slice(0, 74)); r = ' ' + r.slice(74) }
  uit.push(r)
  return uit.join('\r\n')
}
function maakIcs({ id, s, e, titel, beschrijving, nu }) {
  const regels = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//robertbrugman.nl//afspraaklink//NL', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${id}@robertbrugman.nl`,
    `DTSTAMP:${icsUtc(nu || Date.now())}`,
    `DTSTART:${icsUtc(s)}`,
    `DTEND:${icsUtc(e)}`,
    `SUMMARY:${icsTekst(titel)}`,
    beschrijving ? `DESCRIPTION:${icsTekst(beschrijving)}` : null,
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean)
  return regels.map(vouw).join('\r\n') + '\r\n'
}
function icsVoorAanvraag(a, nu) {
  const wie = schoon(a.naam, 80)
  return maakIcs({
    id: a.id, s: a.s, e: a.e, nu,
    titel: `Gesprek met ${wie}`,
    beschrijving: `Gesprek van ${a.duurMin} minuten tussen Robert Brugman en ${wie}.`,
  })
}

// ── Opmaak ───────────────────────────────────────────────────────────────────────
const FONT = "font-family:Arial,Helvetica,sans-serif;"
const knopPrimair = 'display:inline-block;padding:14px 24px;border-radius:10px;background:#0E6B4E;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none;'
const knopSecundair = 'display:inline-block;padding:12px 22px;border-radius:10px;border:2px solid #0E6B4E;background:#ffffff;color:#0A4D38;font-size:16px;font-weight:bold;text-decoration:none;'
const linkStijl = 'color:#0A4D38;font-weight:bold;text-decoration:underline;'

function kader(titel, secties) {
  const delen = secties.map((s) => `<h2 style="margin:28px 0 8px;font-size:18px;line-height:1.3;color:#17201C;">${esc(s.kop)}</h2>${s.html}`).join('')
  return `<!doctype html><html lang="nl"><body style="margin:0;padding:24px;background:#F6F5F1;${FONT}color:#17201C;">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:14px;padding:28px;font-size:16px;line-height:1.55;">
<h1 style="margin:0;font-size:24px;line-height:1.25;color:#17201C;">${esc(titel)}</h1>${delen}
</div></body></html>`
}
const p = (t) => `<p style="margin:0 0 8px;font-size:16px;line-height:1.55;">${t}</p>`
const lijstHtml = (items) => `<ul style="margin:0;padding-left:20px;font-size:16px;line-height:1.55;">${items.map((i) => `<li style="margin-bottom:6px;">${i}</li>`).join('')}</ul>`

function wanneerRegel(a) {
  return `${T.labelLang(a.datum)}, ${a.start} tot ${a.eind}`
}

function mailVerzoek(a, links) {
  const wie = schoon(a.naam, 80)
  const html = kader(`${wie} vraagt een afspraak aan`, [
    { kop: 'Wanneer', html: p(`<b>${esc(wanneerRegel(a))}</b>`) + p(`Gesprek van ${a.duurMin} minuten${a.uitnodigingNaam ? `, uit de uitnodiging "${esc(a.uitnodigingNaam)}"` : ''}.`) },
    { kop: 'Van wie en waarover', html: p(`<b>${esc(wie)}</b>, ${esc(schoon(a.email, 120))}`) + (a.bericht ? p(esc(a.bericht).replace(/\n/g, '<br>')) : p('Geen bericht achtergelaten.')) },
    {
      kop: 'Wat wil je doen?', html:
        `<p style="margin:0 0 14px;"><a href="${esc(links.bevestig)}" style="${knopPrimair}">Afspraak met ${esc(wie)} bevestigen</a></p>` +
        `<p style="margin:0 0 14px;"><a href="${esc(links.voorstel)}" style="${knopSecundair}">Ander moment voorstellen</a></p>` +
        `<p style="margin:0;"><a href="${esc(links.wijsAf)}" style="${linkStijl}">Afspraak met ${esc(wie)} afwijzen</a></p>`,
    },
    {
      kop: 'Goed om te weten', html: lijstHtml([
        `Na bevestigen krijgt ${esc(wie)} een bijlage voor de agenda.`,
        'Dit moment blijft voor andere bezoekers geblokkeerd tot jij bevestigt of afwijst, of tot de wachttijd om is.',
        'Voor het bevestigen controleren we je agenda nog een keer en waarschuwen we bij een conflict.',
      ]),
    },
  ])
  const tekst = [
    `${wie} vraagt een afspraak aan`, '',
    'WANNEER', wanneerRegel(a), `Gesprek van ${a.duurMin} minuten.`, '',
    'VAN WIE EN WAAROVER', `${wie}, ${schoon(a.email, 120)}`, a.bericht || 'Geen bericht achtergelaten.', '',
    'WAT WIL JE DOEN?',
    `Afspraak met ${wie} bevestigen: ${links.bevestig}`,
    `Ander moment voorstellen: ${links.voorstel}`,
    `Afspraak met ${wie} afwijzen: ${links.wijsAf}`,
  ].join('\n')
  return { onderwerp: `Afspraakverzoek: ${wie}, ${T.labelKort(a.datum)} om ${a.start}`, html, tekst }
}

function mailBevestigd(a) {
  const html = kader('Je afspraak is bevestigd', [
    { kop: 'Wanneer', html: p(`<b>${esc(wanneerRegel(a))}</b>`) + p(`Gesprek van ${a.duurMin} minuten met Robert Brugman. Alle tijden zijn Nederlandse tijd.`) },
    { kop: 'In je agenda zetten', html: p('In de bijlage zit een agendabestand (.ics). Open het om de afspraak aan je agenda toe te voegen.') },
    { kop: 'Past het toch niet?', html: p('Reageer gewoon op deze mail, dan zoeken we een ander moment.') },
  ])
  const tekst = ['Je afspraak is bevestigd', '', 'WANNEER', wanneerRegel(a), `Gesprek van ${a.duurMin} minuten met Robert Brugman.`, '', 'IN JE AGENDA ZETTEN', 'In de bijlage zit een agendabestand (.ics).', '', 'PAST HET TOCH NIET?', 'Reageer gewoon op deze mail.'].join('\n')
  return { onderwerp: `Afspraak bevestigd: ${T.labelKort(a.datum)} om ${a.start}`, html, tekst }
}

function mailAfgewezen(a, nieuweLink) {
  const html = kader('Dit moment past helaas niet', [
    { kop: 'Wat er is gebeurd', html: p(`Robert kan niet op ${esc(wanneerRegel(a))}.`) },
    { kop: 'Een ander moment kiezen', html: nieuweLink ? `<p style="margin:0;"><a href="${esc(nieuweLink)}" style="${linkStijl}">Een ander moment kiezen</a></p>` : p('Reageer op deze mail, dan zoeken we samen een ander moment.') },
  ])
  const tekst = ['Dit moment past helaas niet', '', `Robert kan niet op ${wanneerRegel(a)}.`, nieuweLink ? `Een ander moment kiezen: ${nieuweLink}` : 'Reageer op deze mail voor een ander moment.'].join('\n')
  return { onderwerp: 'Dit moment past helaas niet', html, tekst }
}

function voorstelLink(a) {
  const onderwerp = `Over je afspraak op ${T.labelKort(a.datum)}`
  const body = `Hoi ${schoon(a.naam, 80)},\n\nDank voor je aanvraag voor ${wanneerRegel(a)}. Dat moment past mij helaas niet. Zou ... een alternatief zijn?\n\nGroet,\nRobert`
  return `mailto:${encodeURIComponent(schoon(a.email, 120)).replace('%40', '@')}?subject=${encodeURIComponent(onderwerp)}&body=${encodeURIComponent(body)}`
}

module.exports = {
  mailActief, siteUrl, verstuur, maakIcs, icsVoorAanvraag, mailVerzoek, mailBevestigd, mailAfgewezen, voorstelLink,
  EIGENAAR_MAIL, esc, schoon,
}
