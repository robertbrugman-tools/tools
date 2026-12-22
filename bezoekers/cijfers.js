// Gedeeld door de tegel op de hub en de pagina /bezoekers/.
// Haalt bij de eigen server een tijdelijke leessleutel en leest daarmee de cijfers rechtstreeks bij Google.
window.maakGA = function (sb) {
  let toestand = null
  let geldigTot = 0
  let bezig = null

  async function server(body) {
    const { data: { session } } = await sb.auth.getSession()
    const res = await fetch('/.netlify/functions/ga-live', {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + (session ? session.access_token : ''), 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(json.error || 'De server is niet bereikbaar.'), { code: json.code, status: res.status })
    return json
  }

  async function laad(opnieuw) {
    if (!opnieuw && toestand && (!toestand.gekoppeld || Date.now() < geldigTot)) return toestand
    bezig = bezig || server().finally(() => { bezig = null })
    toestand = await bezig
    geldigTot = Date.now() + ((toestand.geldigSeconden || 0) - 60) * 1000
    return toestand
  }

  async function google(url, body) {
    const { token } = await laad()
    let res
    try {
      res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
      })
    } catch { throw new Error('Geen verbinding met Google.') }
    const json = await res.json().catch(() => ({}))
    if (res.ok) return json
    if (res.status === 401) geldigTot = 0
    const uit = JSON.stringify(json).includes('SERVICE_DISABLED')
    throw new Error(uit ? 'De Analytics-koppeling staat nog uit in Google Cloud.'
      : { 403: 'Geen toegang.', 429: 'Limiet van Google bereikt.' }[res.status] || `Google gaf een fout (${res.status}).`)
  }

  async function properties() {
    const lijst = []
    let pagina = ''
    do {
      const j = await google('https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200' + (pagina && '&pageToken=' + encodeURIComponent(pagina)))
      for (const a of j.accountSummaries || []) {
        for (const p of a.propertySummaries || []) lijst.push({ id: p.property, name: p.displayName || p.property, account: a.displayName || 'Zonder naam' })
      }
      pagina = j.nextPageToken || ''
    } while (pagina)
    return lijst.sort((a, b) => a.account.localeCompare(b.account, 'nl') || a.name.localeCompare(b.name, 'nl'))
  }

  // Actieve gebruikers in de laatste 30 en 5 minuten. Een periode zonder bezoekers ontbreekt bij Google: dat is nul.
  async function live(id) {
    const j = await google(`https://analyticsdata.googleapis.com/v1beta/${id}:runRealtimeReport`, {
      metrics: [{ name: 'activeUsers' }],
      minuteRanges: [{ name: 'last30', startMinutesAgo: 29, endMinutesAgo: 0 }, { name: 'last5', startMinutesAgo: 4, endMinutesAgo: 0 }],
    })
    const uit = { last30: 0, last5: 0 }
    for (const r of j.rows || []) uit[r.dimensionValues.at(-1).value] = Number(r.metricValues[0].value)
    return uit
  }

  // Bezochte pagina's in de laatste 30 minuten. Google geeft realtime alleen de paginatitel, geen adres.
  async function paginas(id) {
    const j = await google(`https://analyticsdata.googleapis.com/v1beta/${id}:runRealtimeReport`, {
      dimensions: [{ name: 'unifiedScreenName' }],
      metrics: [{ name: 'activeUsers' }],
      orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
      limit: 15,
    })
    return (j.rows || []).map((r) => ({
      titel: r.dimensionValues[0].value.replace(/^\(not set\)$/, '') || 'Zonder titel',
      aantal: Number(r.metricValues[0].value),
    }))
  }

  async function kies(property) {
    await server({ actie: 'kies', property })
    if (toestand) toestand.keuze = property
  }

  return { laad, properties, live, paginas, kies, actie: (actie) => server({ actie }) }
}
