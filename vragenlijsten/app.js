/* Vragenlijsten (YSQ / SMI) — hub-tool. Vanilla JS, Supabase-login van de hub, gegevens in vl_*-tabellen (RLS). */
(function () {
  'use strict'

  const HUB_URL = 'https://swrunlzeydmcskceqdju.supabase.co'
  const HUB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN3cnVubHpleWRtY3NrY2VxZGp1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzczNjE2MDgsImV4cCI6MjA5MjkzNzYwOH0.V7haNdFPFJuvJJTbjhiUzKrWG8trW4UeRIJveAhFOgs'
  const FN = '/.netlify/functions/'
  const sb = window.supabase.createClient(HUB_URL, HUB_KEY)
  const { score, isValidAnswer } = window.VLScoring

  const S = { user: null, token: null, defs: null, aiEnabled: false, cutoff: null, incoming: [] }
  // Link-modus: alleen-lezen toegang via een persoonlijke link (#/g/<code>/...), zonder inloggen.
  let LINK = null
  let R = '#/' // begin van alle interne links; in link-modus '#/g/<code>/'
  const $view = () => document.getElementById('view')

  // ---------- hulpjes ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const f2 = (n) => (n === null || n === undefined ? '-' : n.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  const pct = (n) => (n * 100).toLocaleString('nl-NL', { maximumFractionDigits: 1 }) + '%'
  const date = (d) => (d ? new Date(d).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }) : '')
  const dateTime = (d) => (d ? new Date(d).toLocaleString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
  const when = (s) => (s.source === 'excel-import'
    ? `ingevuld op ${date(s.completed_at)} (via Excel)`
    : `gestart op ${dateTime(s.started_at)}${s.completed_at ? `, afgerond op ${dateTime(s.completed_at)}` : ''}`)
  const minutes = (q) => Math.round((q.items.length * 7) / 60 / 5) * 5
  const answered = (s) => Object.keys(s.answers || {}).length
  const byCompletedDesc = (a, b) => new Date(b.completed_at) - new Date(a.completed_at)
  const toast = (msg) => { const el = document.createElement('div'); el.className = 'error'; el.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:500;max-width:90vw'; el.textContent = msg; document.body.appendChild(el); setTimeout(() => el.remove(), 5000) }
  const must = (r) => { if (r.error) throw new Error(r.error.message || 'Databasefout'); return r.data }

  async function fn(name, opts = {}) {
    const res = await fetch(FN + name, { ...opts, headers: { Authorization: 'Bearer ' + S.token, 'Content-Type': 'application/json', ...(opts.headers || {}) } })
    const text = await res.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch (_) { data = null }
    if (!res.ok) throw new Error((data && data.error) || text || 'Fout ' + res.status)
    return data
  }

  // ---------- gegevens ----------
  const api = window.VL_TEST_API || {
    defs: () => fn('vragenlijsten-def'),
    aiEnabled: () => fn('vragenlijsten-ai', { method: 'GET' }).then((d) => !!d.enabled).catch(() => false),
    mine: async () => must(await sb.from('vl_submissions').select('*').eq('user_id', S.user.id).order('started_at', { ascending: false })),
    get: async (id) => must(await sb.from('vl_submissions').select('*').eq('id', id).maybeSingle()),
    ofClient: async (cid) => must(await sb.from('vl_submissions').select('*').eq('user_id', cid).order('started_at', { ascending: false })),
    create: async (slug, version) => must(await sb.from('vl_submissions').insert({ slug, version }).select().single()),
    save: async (id, answers, position) => must(await sb.from('vl_submissions').update({ answers, position }).eq('id', id).eq('status', 'in_progress').select('id')),
    complete: async (id, answers) => must(await sb.from('vl_submissions').update({ answers, status: 'completed' }).eq('id', id).select().single()),
    remove: async (id) => must(await sb.from('vl_submissions').delete().eq('id', id)),
    importDone: async (slug, version, answers, d) => must(await sb.from('vl_submissions').insert({ slug, version, answers, status: 'completed', source: 'excel-import', started_at: d, completed_at: d }).select().single()),
    shares: async () => must(await sb.from('vl_shares').select('*').eq('client_id', S.user.id).order('created_at')),
    addShare: async (client_name, therapist_email) => must(await sb.from('vl_shares').insert({ client_name, therapist_email })),
    removeShare: async (email) => must(await sb.from('vl_shares').delete().eq('client_id', S.user.id).eq('therapist_email', email)),
    incoming: async () => must(await sb.from('vl_shares').select('*').eq('therapist_email', (S.user.email || '').toLowerCase()).order('client_name')),
    cutoff: async () => { const d = must(await sb.from('vl_settings').select('value').eq('key', 'ysq_cutoff').maybeSingle()); return d ? Number(d.value) : null },
    setCutoff: async (v) => must(await sb.from('vl_settings').upsert({ key: 'ysq_cutoff', value: String(v), updated_by: S.user.id, updated_at: new Date().toISOString() })),
    ai: (id) => fn('vragenlijsten-ai', { method: 'POST', body: JSON.stringify({ id }) }),
    links: async () => must(await sb.from('vl_links').select('id,label,client_name,created_at,revoked_at,last_used_at').eq('client_id', S.user.id).order('created_at', { ascending: false })),
    addLink: async (label, client_name, token_hash) => must(await sb.from('vl_links').insert({ label, client_name, token_hash })),
    revokeLink: async (id) => must(await sb.from('vl_links').update({ revoked_at: new Date().toISOString() }).eq('id', id).eq('client_id', S.user.id)),
  }

  async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  function newToken() {
    const b = crypto.getRandomValues(new Uint8Array(32))
    return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }

  const Q = (slug) => S.defs && S.defs[slug]
  const QUESTIONNAIRES = () => ['ysq', 'smi'].map(Q).filter(Boolean)
  const ysqCutoff = () => (Number.isInteger(S.cutoff) && S.cutoff >= 2 && S.cutoff <= 6 ? S.cutoff : Q('ysq').scoring.defaultCutoff)
  const resultOf = (sub) => score(Q(sub.slug), sub.answers || {}, ysqCutoff())

  // ---------- inloggen ----------
  async function boot() {
    const m = location.hash.match(/^#\/g\/([A-Za-z0-9_-]{40,100})/)
    if (m) return linkBoot(m[1])
    document.getElementById('pwToggle').onclick = (e) => { const i = document.getElementById('authPw'); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; e.target.textContent = show ? 'Verbergen' : 'Tonen' }
    document.getElementById('authForm').onsubmit = async (e) => {
      e.preventDefault()
      const msg = document.getElementById('authMsg'); msg.textContent = ''
      const { data, error } = await sb.auth.signInWithPassword({ email: document.getElementById('authEmail').value.trim(), password: document.getElementById('authPw').value })
      if (error) { msg.textContent = 'E-mailadres of wachtwoord klopt niet.'; return }
      await onAuth(data.session)
    }
    document.getElementById('logoutBtn').onclick = async () => { await sb.auth.signOut(); location.reload() }
    sb.auth.onAuthStateChange((_ev, session) => { if (session) S.token = session.access_token })
    const { data: { session } } = await sb.auth.getSession()
    if (session) await onAuth(session)
  }

  async function onAuth(session) {
    S.user = session.user; S.token = session.access_token
    document.getElementById('authScreen').style.display = 'none'
    document.getElementById('app').style.display = 'block'
    document.getElementById('userName').textContent = S.user.email
    try {
      const [defs, ai, cutoff, incoming] = await Promise.all([api.defs(), api.aiEnabled(), api.cutoff(), api.incoming()])
      S.defs = defs; S.aiEnabled = ai; S.cutoff = cutoff; S.incoming = incoming
    } catch (e) {
      $view().innerHTML = `<div class="error">${esc(/toegang/i.test(e.message) ? 'Je hebt geen toegang tot deze tool. Vraag de beheerder om het recht "Vragenlijsten".' : 'Laden mislukt: ' + e.message)}</div>`
      return
    }
    window.addEventListener('hashchange', route)
    if (!location.hash && S.incoming.length && !(await api.mine()).length) location.hash = '#/clienten'
    else route()
  }

  async function linkBoot(token) {
    document.getElementById('authScreen').style.display = 'none'
    document.getElementById('app').style.display = 'block'
    document.getElementById('logoutBtn').style.display = 'none'
    let d
    try {
      const res = await fetch(FN + 'vragenlijsten-gedeeld', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Deze link werkt niet (meer).')
    } catch (e) {
      $view().innerHTML = `<div class="narrow"><h1>Link werkt niet</h1><p class="muted">${esc(e.message)}</p></div>`
      return
    }
    LINK = { token, client: d.client }
    R = `#/g/${token}/`
    S.user = { id: '__link__', email: '' }
    S.defs = d.defs; S.cutoff = d.cutoff; S.aiEnabled = false
    S.incoming = [{ client_id: d.client.id, client_name: d.client.name }]
    Object.assign(api, {
      get: async (id) => d.subs.find((x) => x.id === id) || null,
      ofClient: async () => d.subs,
      mine: async () => [],
      incoming: async () => S.incoming,
    })
    document.querySelector('.brand').setAttribute('href', R)
    document.getElementById('userName').textContent = 'Alleen-lezen link'
    window.addEventListener('hashchange', route)
    route()
  }

  // ---------- router ----------
  let cleanup = null
  async function route() {
    if (cleanup) { cleanup(); cleanup = null }
    let parts = (location.hash.replace(/^#\/?/, '') || '').split('/')
    if (LINK) {
      parts = parts[0] === 'g' ? parts.slice(2) : parts
      if (!parts[0] || !['uitslag', 'client'].includes(parts[0])) parts = ['client', LINK.client.id]
    }
    renderTabs(parts[0])
    window.scrollTo(0, 0)
    try {
      if (!parts[0]) await viewHome()
      else if (parts[0] === 'lijst') await viewIntro(parts[1])
      else if (parts[0] === 'invullen') await viewFill(parts[1])
      else if (parts[0] === 'uitslag') await viewResult(parts[1])
      else if (parts[0] === 'delen') await viewShare()
      else if (parts[0] === 'clienten') await viewClients()
      else if (parts[0] === 'client') await viewClient(parts[1])
      else location.hash = '#/'
    } catch (e) {
      $view().innerHTML = `<div class="error">Er ging iets mis: ${esc(e.message)}</div>`
    }
  }

  function renderTabs(cur) {
    if (LINK) { document.getElementById('tabs').innerHTML = `<a href="${R}" class="on">Uitslagen van ${esc(LINK.client.name)}</a>`; return }
    const t = [['', 'Mijn vragenlijsten'], ['delen', 'Delen met psycholoog']]
    if (S.incoming.length) t.push(['clienten', 'Cliënten'])
    const on = (k) => (k === cur || (k === 'clienten' && cur === 'client') ? ' class="on"' : '')
    document.getElementById('tabs').innerHTML = t.map(([k, l]) => `<a href="#/${k}"${on(k)}>${l}</a>`).join('')
  }

  // ---------- overzicht ----------
  async function viewHome() {
    const subs = await api.mine()
    $view().innerHTML = `
      <h1>Mijn vragenlijsten</h1>
      <p class="muted">Vul een lijst in je eigen tempo in. Je antwoorden worden na elke vraag bewaard, dus je kunt altijd stoppen en later verder gaan.</p>
      <div class="grid2" style="margin-top:24px">${QUESTIONNAIRES().map((q) => card(q, subs.filter((s) => s.slug === q.slug))).join('')}</div>`
  }

  function card(q, mine) {
    const open = mine.find((s) => s.status === 'in_progress')
    const done = mine.filter((s) => s.status === 'completed').sort(byCompletedDesc)
    const latest = done[0]
    const pill = open ? '<span class="pill pill-blue">Bezig</span>' : latest ? '<span class="pill pill-green">Afgerond</span>' : '<span class="pill">Nog te doen</span>'
    let body = ''
    if (latest) body += `<div class="small muted">Laatste uitslag: ${when(latest)}</div>`
    if (open) body += `<div class="stack" style="margin-top:4px"><div class="progress"><div style="width:${(answered(open) / q.items.length) * 100}%"></div></div><div class="small muted">Nieuwe invulling gestart op ${dateTime(open.started_at)} · ${answered(open)} van ${q.items.length} beantwoord</div></div>`
    const buttons = (open ? `<a class="btn btn-primary" href="#/invullen/${open.id}">Verder gaan</a>` : '')
      + (latest ? `<a class="btn ${open ? 'btn-secondary' : 'btn-primary'}" href="#/uitslag/${latest.id}">Bekijk uitslag</a>` : '')
      + (!open ? `<a class="btn ${latest ? 'btn-secondary' : 'btn-primary'}" href="#/lijst/${q.slug}">${latest ? 'Opnieuw invullen' : 'Beginnen'}</a>` : '')
    const earlier = done.length > 1
      ? `<details class="small"><summary class="muted" style="cursor:pointer">Eerdere keren (${done.length - 1})</summary><ul style="margin:8px 0 0;padding-left:18px">${done.slice(1).map((s) => `<li><a href="#/uitslag/${s.id}">${date(s.completed_at)}</a> <span class="muted">(${when(s)})</span></li>`).join('')}</ul></details>` : ''
    return `<section class="card qcard">
      <div class="qcard-head"><h2 style="margin:0">${esc(q.shortTitle)}</h2>${pill}</div>
      <p class="muted small" style="margin:0">${esc(q.description)}</p>
      <p class="tiny muted" style="margin:0">${q.items.length} vragen · ongeveer ${minutes(q)} minuten</p>
      ${body}
      <div class="btn-row" style="margin-top:auto">${buttons}</div>
      ${earlier}
    </section>`
  }

  // ---------- intro ----------
  async function viewIntro(slug) {
    const q = Q(slug); if (!q) { location.hash = '#/'; return }
    const open = (await api.mine()).find((s) => s.slug === slug && s.status === 'in_progress')
    $view().innerHTML = `<div class="narrow">
      <a href="#/" class="small muted">← Mijn vragenlijsten</a>
      <h1 style="margin-top:16px">${esc(q.title)}</h1>
      <p>${esc(q.description)}</p>
      <div class="card stack">
        <h3>Zo werkt het</h3>
        <p style="margin:0">${esc(q.instruction)}</p>
        <ul class="small" style="margin:0;padding-left:18px">
          <li>Je ziet steeds één uitspraak. Kies het antwoord dat het best past, dan ga je vanzelf door.</li>
          <li class="keyhint">Met de toetsen <span class="kbd">1</span> t/m <span class="kbd">6</span> kies je sneller, met <span class="kbd">←</span> ga je terug.</li>
          <li>Alles wordt direct bewaard. Je kunt stoppen en later verder gaan.</li>
          <li>${q.items.length} vragen, ongeveer ${minutes(q)} minuten.</li>
        </ul>
        <h3 style="margin-top:12px">De antwoordschaal</h3>
        <table><tbody>${q.scale.map((o) => `<tr><td class="num" style="width:30px">${o.value}</td><td>${esc(o.label)}</td></tr>`).join('')}</tbody></table>
        ${q.scaleLabelsConfirmed ? '' : '<p class="tiny muted" style="margin:0">Deze omschrijvingen van de schaal staan niet in de originele Excel. Het zijn de gangbare Nederlandse YSQ-labels en moeten nog door de psycholoog bevestigd worden.</p>'}
      </div>
      ${open ? `<p class="small muted" style="margin:20px 0 0">Je bent op ${dateTime(open.started_at)} begonnen en hebt ${answered(open)} van de ${q.items.length} vragen beantwoord.</p>` : ''}
      <div class="btn-row" style="margin-top:24px">
        <button class="btn btn-primary" id="startBtn">${open ? 'Verder gaan waar je was' : 'Start de vragenlijst'}</button>
        ${open ? '<button class="btn btn-ghost" id="discardBtn">Opnieuw beginnen</button>' : ''}
      </div>
      <details class="small" style="margin-top:28px">
        <summary class="muted" style="cursor:pointer">Al eerder in Excel ingevuld? Importeer je antwoorden</summary>
        <div class="card stack" style="margin-top:10px">
          <p class="small" style="margin:0">Kies het JSON-bestand met je antwoorden (bijvoorbeeld <code>ysq-robert.json</code> uit de map psych/private). Het wordt alleen geïmporteerd als alle ${q.items.length} antwoorden geldig zijn.</p>
          <input type="file" id="importFile" accept="application/json,.json">
          <div id="importMsg"></div>
        </div>
      </details>
    </div>`
    document.getElementById('startBtn').onclick = async (e) => {
      e.target.disabled = true
      try { const s = open || (await api.create(slug, q.version)); location.hash = '#/invullen/' + s.id } catch (err) { e.target.disabled = false; toast(err.message) }
    }
    const d = document.getElementById('discardBtn')
    if (d) d.onclick = async () => {
      if (!confirm(`Je ${answered(open)} antwoorden van deze onafgeronde invulling worden verwijderd. Doorgaan?`)) return
      await api.remove(open.id); route()
    }
    document.getElementById('importFile').onchange = (e) => importFile(e.target.files[0], q)
  }

  async function importFile(file, q) {
    const msg = document.getElementById('importMsg')
    const fail = (t) => { msg.innerHTML = `<div class="error">${esc(t)}</div>` }
    if (!file) return
    let j
    try { j = JSON.parse(await file.text()) } catch (_) { return fail('Dit is geen geldig JSON-bestand.') }
    if (j.questionnaire !== q.slug) return fail(`Dit bestand hoort bij "${j.questionnaire}", niet bij deze vragenlijst.`)
    const answers = {}
    for (const it of q.items) {
      const v = j.answers && j.answers[String(it.n)]
      if (!isValidAnswer(v)) return fail(`Vraag ${it.n} heeft geen geldig antwoord.`)
      answers[String(it.n)] = v
    }
    if (Object.keys(j.answers).length !== q.items.length) return fail('Het aantal antwoorden klopt niet met de vragenlijst.')
    const when = /^\d{4}-\d{2}-\d{2}$/.test(j.date || '') ? j.date + 'T12:00:00Z' : new Date().toISOString()
    const r = score(q, answers, ysqCutoff())
    if (!confirm(`${q.items.length} antwoorden gevonden, ingevuld op ${date(when)}. Gemiddelde over alle antwoorden: ${f2(r.totals.overallMean)}. Importeren?`)) return
    try { const s = await api.importDone(q.slug, q.version, answers, when); location.hash = '#/uitslag/' + s.id } catch (err) { fail(err.message) }
  }

  // ---------- invullen ----------
  async function viewFill(id) {
    const sub = await api.get(id)
    if (!sub || sub.user_id !== S.user.id) { $view().innerHTML = '<div class="error">Niet gevonden.</div>'; return }
    if (sub.status === 'completed') { location.hash = '#/uitslag/' + id; return }
    const q = Q(sub.slug), items = q.items, total = items.length
    const answers = { ...(sub.answers || {}) }
    const firstOpen = items.findIndex((it) => answers[String(it.n)] === undefined)
    let index = firstOpen === -1 ? total : firstOpen
    let pending = 0, saveError = false, finishing = false, timer = null
    let queue = Promise.resolve()

    const missing = () => items.filter((it) => answers[String(it.n)] === undefined)
    const count = () => total - missing().length

    function save(position) {
      pending++; status()
      const snapshot = { ...answers }
      queue = queue.then(async () => {
        for (let attempt = 0; attempt < 4; attempt++) {
          try { await api.save(id, snapshot, position); saveError = false; break } catch (_) {
            if (attempt === 3) saveError = true
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)))
          }
        }
        pending--; status()
      })
    }
    function status() {
      const el = document.getElementById('saveState'); if (!el) return
      el.innerHTML = saveError ? '<span style="color:var(--warm)">Opslaan lukt niet, controleer je verbinding</span>' : pending > 0 ? 'Opslaan…' : 'Alles bewaard'
      const fb = document.getElementById('finishBtn'); if (fb) fb.disabled = finishing || pending > 0
    }
    function choose(v) {
      if (index >= total) return
      answers[String(items[index].n)] = v
      save(index)
      render()
      clearTimeout(timer)
      timer = setTimeout(() => { index++; render() }, 230)
    }
    function go(i) { clearTimeout(timer); index = Math.max(0, Math.min(i, total)); render() }

    function render() {
      const n = count()
      let html = `<div class="fill">
        <div class="fill-top"><span>${esc(q.shortTitle)} <span class="tiny" style="color:var(--faint)">· gestart op ${dateTime(sub.started_at)}</span></span><span class="saving" id="saveState" aria-live="polite"></span></div>
        <div class="progress" aria-label="${n} van ${total} beantwoord"><div style="width:${(n / total) * 100}%"></div></div>`
      if (index < total) {
        const it = items[index], cur = answers[String(it.n)]
        html += `<div class="fill-top" style="margin-top:10px"><span>Vraag ${index + 1} van ${total}</span><span>${n} beantwoord</span></div>
          <p class="statement" id="statement">${esc(it.text)}</p>
          <div class="answers" role="radiogroup" aria-labelledby="statement">
            ${q.scale.map((o) => `<button type="button" role="radio" aria-checked="${cur === o.value}" class="answer${cur === o.value ? ' selected' : ''}" data-v="${o.value}"><span class="num">${o.value}</span><span>${esc(o.label)}</span></button>`).join('')}
          </div>
          <div class="fill-nav">
            <button type="button" class="btn btn-ghost" data-go="${index - 1}" ${index === 0 ? 'disabled' : ''}>← Vorige</button>
            <a href="#/" class="btn btn-ghost">Pauzeren</a>
            <button type="button" class="btn btn-ghost" data-go="${index + 1}" ${cur === undefined ? 'disabled' : ''}>Volgende →</button>
          </div>`
      } else {
        const m = missing()
        html += m.length === 0
          ? `<div class="card stack" style="margin-top:28px"><h2>Klaar met invullen</h2>
              <p style="margin:0">Je hebt alle ${total} vragen beantwoord. Je kunt nog terug om iets te wijzigen, of afronden en je uitslag bekijken.</p>
              <div class="btn-row"><button type="button" class="btn btn-primary" id="finishBtn">${finishing ? 'Bezig…' : 'Afronden en uitslag bekijken'}</button>
              <button type="button" class="btn btn-secondary" data-go="${total - 1}">Terug naar laatste vraag</button></div>
              <p class="tiny muted" style="margin:0">Na afronden staat deze invulling vast. Je kunt de lijst later altijd opnieuw invullen.</p></div>`
          : `<div class="card stack" style="margin-top:28px"><h2>Nog ${m.length} ${m.length === 1 ? 'vraag' : 'vragen'} open</h2>
              <p style="margin:0">Beantwoord deze vragen om af te ronden:</p>
              <div class="jumplist">${m.slice(0, 60).map((it) => `<button class="btn btn-secondary small" style="padding:4px 10px" data-go="${items.indexOf(it)}">${it.n}</button>`).join('')}${m.length > 60 ? `<span class="small muted">en nog ${m.length - 60}</span>` : ''}</div>
              <div><button class="btn btn-primary" data-go="${items.indexOf(m[0])}">Naar de eerste open vraag</button></div></div>`
      }
      html += `<p class="tiny muted keyhint" style="text-align:center;margin-top:28px">Toetsen: <span class="kbd">1</span>–<span class="kbd">6</span> kiezen · <span class="kbd">←</span> vorige · <span class="kbd">→</span> volgende</p></div>`
      $view().innerHTML = html
      status()
      const fb = document.getElementById('finishBtn')
      if (fb) fb.onclick = finish
    }

    async function finish() {
      finishing = true; status()
      await queue
      try { await api.complete(id, answers); location.hash = '#/uitslag/' + id } catch (e) { finishing = false; saveError = true; render(); toast('Afronden mislukt: ' + e.message) }
    }

    const onClick = (e) => {
      const a = e.target.closest('[data-v]'); if (a) return choose(Number(a.dataset.v))
      const g = e.target.closest('[data-go]'); if (g && !g.disabled) go(Number(g.dataset.go))
    }
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(e.target.tagName)) return
      if (index < total && /^[1-6]$/.test(e.key)) { choose(Number(e.key)); e.preventDefault() }
      else if (e.key === 'ArrowLeft') { go(index - 1); e.preventDefault() }
      else if (e.key === 'ArrowRight' && index < total && answers[String(items[index].n)] !== undefined) { go(index + 1); e.preventDefault() }
    }
    $view().addEventListener('click', onClick)
    window.addEventListener('keydown', onKey)
    cleanup = () => { clearTimeout(timer); $view().removeEventListener('click', onClick); window.removeEventListener('keydown', onKey) }
    render()
  }

  // ---------- uitslag ----------
  async function viewResult(id) {
    const sub = await api.get(id)
    if (!sub) { $view().innerHTML = '<div class="error">Niet gevonden, of je hebt geen toegang (meer).</div>'; return }
    if (sub.status !== 'completed') { if (sub.user_id === S.user.id) location.hash = '#/invullen/' + id; else $view().innerHTML = '<div class="error">Deze lijst is nog niet afgerond.</div>'; return }
    const q = Q(sub.slug), r = resultOf(sub), isOwner = sub.user_id === S.user.id, isYsq = r.type === 'ysq'
    const share = S.incoming.find((s) => s.client_id === sub.user_id)
    const all = isOwner ? await api.mine() : await api.ofClient(sub.user_id)
    const prevSub = all.filter((x) => x.slug === sub.slug && x.status === 'completed' && x.id !== sub.id && new Date(x.completed_at) < new Date(sub.completed_at)).sort(byCompletedDesc)[0]
    const prev = prevSub ? resultOf(prevSub) : null
    const relMean = isYsq ? q.scoring.relevantMean : null
    const relevant = isYsq ? r.scales.filter((x) => x.mean > relMean).sort((a, b) => b.mean - a.mean) : []
    const top = !isYsq ? r.scales.filter((x) => !x.positive).sort((a, b) => b.mean - a.mean).slice(0, 3) : []
    const healthy = !isYsq ? r.scales.filter((x) => x.positive) : []
    const selfHarm = !isYsq ? sub.answers['5'] || 0 : 0 // SMI vraag 5: jezelf pijn doen
    const back = isOwner ? '<a href="#/" class="small muted">← Mijn vragenlijsten</a>' : `<a href="${R}client/${sub.user_id}" class="small muted">← ${esc(share ? share.client_name : 'Cliënt')}</a>`
    const st = { sort: 'score', open: {} }

    const summary = isYsq
      ? (relevant.length
        ? `<p>${relevant.length === 1 ? 'Eén schema heeft' : relevant.length + " schema's hebben"} een gemiddelde boven ${f2(relMean)}. Volgens de handleiding bij de Excel zijn dat de schema's die relevant zijn:</p>
           <ul style="margin:0 0 1em;padding-left:18px">${relevant.map((x) => `<li><strong>${esc(x.name)}</strong> <span class="muted">gemiddeld ${f2(x.mean)}</span></li>`).join('')}</ul>`
        : `<p>Geen enkel schema heeft een gemiddelde boven ${f2(relMean)}.</p>`)
      : `<p>De drie modi met het hoogste gemiddelde:</p>
         <ul style="margin:0 0 1em;padding-left:18px">${top.map((x) => `<li><strong>${esc(x.name)}</strong> <span class="muted">gemiddeld ${f2(x.mean)}</span></li>`).join('')}</ul>
         <p>Gezonde modi: ${healthy.map((x, i) => `${i ? ' en ' : ''}<strong>${esc(x.name)}</strong> <span class="muted">(${f2(x.mean)})</span>`).join('')}.</p>`

    const howTo = isYsq
      ? `<p>Elke vraag hoort bij één van de 16 schema's. Er zijn twee manieren van scoren, allebei uit de originele Excel:</p>
         <p><strong>Gemiddelde per schema</strong> (de balk). Volgens Rijkeboer de meest betrouwbare manier. Gemiddelden boven ${f2(relMean)} zijn relevant.</p>
         <p><strong>Aantal hoge antwoorden</strong> (rechts). De oorspronkelijke manier van Young: hoeveel vragen je met ${r.cutoff} of hoger beantwoordde, en welk percentage van het schema dat is.</p>
         <p style="margin:0">Klik op een schema om te zien welke vragen erbij horen en wat je antwoordde.</p>`
      : `<p>Elke vraag hoort bij één van de 14 modi. Een modus is de gemoedstoestand waarin je op een bepaald moment zit. Per modus zie je het gemiddelde (1 = nooit, 6 = altijd) en hoe vaak je &ldquo;meestal&rdquo; of &ldquo;altijd&rdquo; (5 of 6) antwoordde.</p>
         <p style="margin:0">Bij Blije kind en Gezonde volwassene is een hoge score gunstig, bij de andere modi juist een lage. Klik op een modus om de vragen en je antwoorden te zien.</p>`

    const maxH = Math.max(...r.histogram.map((h) => h.count), 1)
    $view().innerHTML = `${back}
      <div class="section-head" style="margin-top:16px">
        <div><h1 style="margin-bottom:4px">Uitslag ${esc(q.shortTitle)}</h1>
          <p class="muted" style="margin:0">${!isOwner && share ? esc(share.client_name) + ' · ' : ''}${sub.source === 'excel-import' ? `Ingevuld op ${date(sub.completed_at)} · <span class="pill">overgenomen uit Excel</span>` : `Gestart op ${dateTime(sub.started_at)} · afgerond op ${dateTime(sub.completed_at)}`}</p></div>
        <div class="btn-row"><button class="btn btn-secondary" id="csvBtn">Download antwoorden (CSV)</button>${isOwner ? `<a class="btn btn-secondary" href="#/lijst/${q.slug}">Opnieuw invullen</a>` : ''}</div>
      </div>
      ${selfHarm >= 3 ? `<div class="notice-warm" style="margin-top:20px">Bij de uitspraak over jezelf pijn doen is &ldquo;${esc((q.scale.find((o) => o.value === selfHarm) || {}).label || '').toLowerCase()}&rdquo; ingevuld. Bespreek dit met je psycholoog. Heb je nu direct hulp nodig, bel dan 113 of gratis 0800-0113 (113 Zelfmoordpreventie).</div>` : ''}
      <section class="card" style="margin-top:24px">
        <h2>In het kort</h2>${summary}
        <p class="small muted" style="margin:0">${isYsq ? `Antwoorden van ${r.cutoff} of hoger: ${r.totals.highCount} van de ${r.itemCount}. De afkapgrens (${r.cutoff}) wordt ingesteld door de psycholoog.` : `Antwoorden 5 of 6: ${r.totals.highCount} van de ${r.itemCount} (${pct(r.totals.highPct)}).`}</p>
        <details class="small" style="margin-top:12px"><summary style="cursor:pointer" class="muted">Hoe lees je deze uitslag?</summary><div style="margin-top:8px">${howTo}</div></details>
      </section>
      <section class="card"><h2>${isYsq ? 'Per schema' : 'Per modus'}</h2><div id="chart"></div></section>
      <div class="grid2" style="margin-top:20px">
        <section class="card"><h2>Verdeling van de antwoorden</h2><p class="small muted">Hoe vaak elk antwoord gegeven is, over alle ${r.itemCount} vragen.</p>
          <div class="hist" role="img" aria-label="Verdeling van de antwoorden">${r.histogram.map((h) => `<div class="hist-col"><span class="tiny muted">${h.count} · ${pct(h.pct)}</span><div class="hist-bar" style="height:${(h.count / maxH) * 120}px"></div></div>`).join('')}</div>
          <div class="hist-lab">${r.histogram.map((h) => `<span title="${esc((q.scale.find((o) => o.value === h.value) || {}).label)}">${h.value}</span>`).join('')}</div></section>
        <section class="card"><h2>Totaal</h2><table><tbody>
          <tr><td>${isYsq ? `Antwoorden ${r.cutoff} of hoger` : 'Antwoorden 5 of 6'}</td><td class="num">${r.totals.highCount} van ${r.itemCount}</td></tr>
          ${isYsq
            ? `<tr><td>Gemiddeld percentage per schema<div class="tiny muted">Zoals &ldquo;Totaal&rdquo; in de Excel</div></td><td class="num">${pct(r.totals.highPct)}</td></tr>
               <tr><td>Gemiddelde van de 16 schemagemiddelden<div class="tiny muted">Zoals &ldquo;Totaal&rdquo; in de Excel</div></td><td class="num">${f2(r.totals.meanOfMeans)}</td></tr>`
            : `<tr><td>Percentage van alle antwoorden</td><td class="num">${pct(r.totals.highPct)}</td></tr>`}
          <tr><td>Gemiddelde over alle antwoorden<div class="tiny muted">Extra, staat niet in de Excel</div></td><td class="num">${f2(r.totals.overallMean)}</td></tr>
        </tbody></table></section>
      </div>
      <section class="card"><details><summary style="cursor:pointer"><h2 style="display:inline">Alle cijfers als tabel</h2> <span class="small muted">(zoals in de Excel)</span></summary>
        <table style="margin-top:12px"><thead><tr><th>${isYsq ? 'Schema' : 'Modus'}</th><th class="num">Vragen</th><th class="num">Gemiddelde</th>${isYsq ? '' : '<th class="num">Genormaliseerd</th>'}<th class="num">${isYsq ? 'Aantal ≥ ' + r.cutoff : 'Aantal 5 en 6'}</th><th class="num">Percentage</th></tr></thead>
        <tbody>${r.scales.map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${x.itemCount}</td><td class="num">${f2(x.mean)}</td>${isYsq ? '' : `<td class="num">${f2(x.normalized)}</td>`}<td class="num">${x.highCount}</td><td class="num">${pct(x.highPct)}</td></tr>`).join('')}</tbody></table>
        ${isYsq ? '' : '<p class="tiny muted" style="margin-top:8px">Genormaliseerd = (som − aantal vragen) / (5 × aantal vragen): 0 betekent overal &ldquo;nooit&rdquo;, 1 overal &ldquo;altijd&rdquo;.</p>'}
      </details></section>
      <section class="card"><h2>AI-duiding</h2><div id="ai"></div></section>`

    const texts = Object.fromEntries(q.items.map((i) => [i.n, i.text]))
    const posOf = (v) => ((v - 1) / 5) * 100 + '%'
    const highLabel = isYsq ? '≥ ' + r.cutoff : '5 of 6'

    function drawChart() {
      const sorted = (xs) => (st.sort === 'score' ? [...xs].sort((a, b) => b.mean - a.mean) : xs)
      const groups = isYsq ? [{ title: null, note: null, scales: sorted(r.scales) }]
        : [{ title: 'Modi', note: 'Hoger betekent dat deze modus vaker actief is.', scales: sorted(r.scales.filter((s) => !s.positive)) },
           { title: 'Gezonde modi', note: 'Hier is hoger gunstiger.', scales: sorted(r.scales.filter((s) => s.positive)) }]
      const legend = isYsq
        ? `<span><span class="swatch" style="background:var(--warm)"></span>gemiddelde boven ${f2(relMean)}</span><span><span class="swatch" style="background:var(--blue)"></span>gemiddelde t/m ${f2(relMean)}</span><span><span class="swatch" style="background:var(--text);opacity:.35;width:2px"></span>grens ${f2(relMean)}</span>`
        : '<span><span class="swatch" style="background:var(--blue)"></span>modus</span><span><span class="swatch" style="background:var(--primary)"></span>gezonde modus</span>'
      const prevMeans = prev ? Object.fromEntries(prev.scales.map((x) => [x.key, x.mean])) : null
      let h = `<div class="section-head"><div class="legend">${legend}${prev ? `<span><span class="swatch" style="background:#2d3836;width:3px"></span>vorige keer (${date(prevSub.completed_at)})</span>` : ''}</div>
        <div class="segmented" role="group" aria-label="Sortering"><button data-sort="score" class="${st.sort === 'score' ? 'on' : ''}">Hoog naar laag</button><button data-sort="order" class="${st.sort === 'order' ? 'on' : ''}">Volgorde lijst</button></div></div>`
      groups.forEach((g, gi) => {
        h += `<div style="margin-top:${gi ? 28 : 8}px">${g.title ? `<h3 style="margin-bottom:2px">${g.title}</h3>` : ''}${g.note ? `<p class="small muted" style="margin-bottom:8px">${g.note}</p>` : ''}
          <div class="axis" aria-hidden="true"><span></span><span class="axis-scale"><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span></span><span style="text-align:right">gem.</span><span class="hide-sm" style="text-align:right">${highLabel}</span><span></span></div>`
        for (const s of g.scales) {
          const open = !!st.open[s.key], rel = isYsq && s.mean > relMean, p = prevMeans ? prevMeans[s.key] : null
          const delta = p !== null && p !== undefined && Math.abs(s.mean - p) >= 0.005 ? `<span class="tiny muted" style="display:block;font-weight:400">${s.mean > p ? '+' : ''}${f2(s.mean - p)}</span>` : ''
          h += `<div class="scale-row${open ? ' open' : ''}"><button class="scale-main" aria-expanded="${open}" data-scale="${s.key}">
              <span class="scale-name">${esc(s.name)}</span>
              <span class="bar" aria-hidden="true"><span class="bar-fill${rel ? ' relevant' : ''}${s.positive ? ' positive' : ''}" style="width:${posOf(s.mean)}"></span>${isYsq ? `<span class="bar-tick" style="left:${posOf(relMean)}"></span>` : ''}${p !== null && p !== undefined ? `<span class="bar-prev" style="left:calc(${posOf(p)} - 1px)" title="Vorige keer: ${f2(p)}"></span>` : ''}</span>
              <span class="scale-val">${f2(s.mean)}${delta}</span>
              <span class="scale-high">${s.highCount} van ${s.itemCount} (${pct(s.highPct)})</span><span class="chev" aria-hidden="true">›</span></button>
            ${open ? `<div class="scale-items"><p class="tiny muted" style="margin:0 0 6px">Gemiddelde ${f2(s.mean)}${isYsq ? '' : ' · genormaliseerd ' + f2(s.normalized)} · ${s.highCount} van ${s.itemCount} antwoorden ${highLabel}</p>
              ${s.items.map((it) => `<div class="item-line${it.high ? ' high' : ''}"><span class="tiny muted">vr. ${it.n}</span><span class="score" title="${esc((q.scale.find((o) => o.value === it.value) || {}).label)}">${it.value}</span><span>${esc(texts[it.n])}</span></div>`).join('')}</div>` : ''}</div>`
        }
        h += '</div>'
      })
      document.getElementById('chart').innerHTML = h
    }
    document.getElementById('chart').onclick = (e) => {
      const b = e.target.closest('[data-sort]'); if (b) { st.sort = b.dataset.sort; return drawChart() }
      const s = e.target.closest('[data-scale]'); if (s) { st.open[s.dataset.scale] = !st.open[s.dataset.scale]; drawChart() }
    }
    drawChart()

    document.getElementById('csvBtn').onclick = () => {
      const rows = ['Vraag;Antwoord;Tekst'].concat(q.items.map((it) => `${it.n};${sub.answers[String(it.n)] || ''};"${it.text.replace(/"/g, '""')}"`))
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }))
      a.download = `${q.slug}-${String(sub.completed_at).slice(0, 10)}.csv`
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }

    const aiState = { text: sub.ai_text, model: sub.ai_model, at: sub.ai_created_at, busy: false, error: null }
    function drawAi() {
      const warn = '<div class="notice-warm small"><strong>Let op: deze duiding is gemaakt door AI.</strong> Het is een automatisch gegenereerde toelichting op de scores, geen diagnose en geen vervanging van het gesprek met de psycholoog. AI kan fouten maken of dingen verkeerd inschatten. Bespreek wat je leest altijd met je behandelaar.</div>'
      let h = warn
      if (aiState.text) {
        h += `<div class="ai-text" style="margin-top:14px">${esc(aiState.text)}</div><p class="tiny muted">Gemaakt met ${esc(aiState.model)} op ${dateTime(aiState.at)}.</p>`
        if (isOwner && S.aiEnabled) h += `<button class="btn btn-secondary" id="aiBtn" ${aiState.busy ? 'disabled' : ''}>${aiState.busy ? 'Bezig met schrijven…' : 'Opnieuw laten duiden'}</button>`
      } else if (isOwner) {
        h += S.aiEnabled
          ? `<p class="small muted" style="margin:14px 0 10px">Alleen de scores en de bijbehorende uitspraken worden naar de AI gestuurd. Je naam, e-mailadres en datum gaan niet mee.</p><button class="btn btn-primary" id="aiBtn" ${aiState.busy ? 'disabled' : ''}>${aiState.busy ? 'Bezig met schrijven… (kan een halve minuut duren)' : 'Vraag AI-duiding'}</button>`
          : '<p class="small muted" style="margin:14px 0 0">AI-duiding is nog niet ingesteld (env var <code>VL_AI_PROVIDER</code> in Netlify).</p>'
      } else h += '<p class="small muted" style="margin:14px 0 0">Er is (nog) geen AI-duiding aangevraagd voor deze invulling.</p>'
      if (aiState.error) h += `<div class="error" style="margin-top:10px">${esc(aiState.error)}</div>`
      document.getElementById('ai').innerHTML = h
      const b = document.getElementById('aiBtn')
      if (b) b.onclick = async () => {
        aiState.busy = true; aiState.error = null; drawAi()
        try { const d = await api.ai(sub.id); aiState.text = d.text; aiState.model = d.model; aiState.at = d.created_at } catch (e) { aiState.error = e.message }
        aiState.busy = false; drawAi()
      }
    }
    drawAi()
  }

  // ---------- delen ----------
  async function viewShare() {
    const links = await api.links()
    const active = links.filter((l) => !l.revoked_at), gone = links.filter((l) => l.revoked_at)
    const defName = (S.user.user_metadata && S.user.user_metadata.name) || ''
    $view().innerHTML = `<div class="narrow">
      <h1>Delen met je psycholoog</h1>
      <p class="muted">Maak een persoonlijke link. Wie die link opent, ziet je vragenlijsten en uitslagen en kan <strong>alleen lezen</strong>, zonder account of wachtwoord. De link blijft werken tot jij hem intrekt.</p>
      <section class="card stack"><h2>Nieuwe link</h2>
        <form id="linkForm" class="stack">
          <div class="field"><label for="lkLabel">Voor wie is de link?</label><input id="lkLabel" type="text" required placeholder="Bijvoorbeeld: psycholoog" autocomplete="off"></div>
          <div class="field"><label for="lkName">Jouw naam zoals zij die ziet</label><input id="lkName" type="text" required value="${esc(defName)}" autocomplete="name"></div>
          <div><button class="btn btn-primary" type="submit">Maak link</button></div>
          <div id="linkMsg"></div>
        </form>
        <div class="notice-warm small">Iedereen die deze link heeft, kan meekijken. Stuur hem alleen naar je psycholoog en trek hem in als hij niet meer nodig is of per ongeluk bij iemand anders terechtkomt.</div>
      </section>
      <section class="card stack"><h2>Actieve links</h2>
        ${active.length ? `<table><tbody>${active.map((l) => `<tr><td><strong>${esc(l.label)}</strong><div class="small muted">Gemaakt op ${dateTime(l.created_at)} · ${l.last_used_at ? 'laatst geopend op ' + dateTime(l.last_used_at) : 'nog niet geopend'}</div></td><td class="num"><button class="btn btn-ghost small" data-revoke="${l.id}" data-label="${esc(l.label)}">Intrekken</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted" style="margin:0">Er zijn geen actieve links.</p>'}
        ${gone.length ? `<details class="small"><summary class="muted" style="cursor:pointer">Ingetrokken links (${gone.length})</summary><ul style="margin:8px 0 0;padding-left:18px">${gone.map((l) => `<li>${esc(l.label)} <span class="muted">(gemaakt ${date(l.created_at)}, ingetrokken ${date(l.revoked_at)})</span></li>`).join('')}</ul></details>` : ''}
      </section></div>`
    document.getElementById('linkForm').onsubmit = async (e) => {
      e.preventDefault()
      const label = document.getElementById('lkLabel').value.trim(), name = document.getElementById('lkName').value.trim()
      const msg = document.getElementById('linkMsg')
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true
      try {
        const token = newToken()
        await api.addLink(label, name, await sha256Hex(token))
        const url = `${location.origin}${location.pathname}#/g/${token}`
        msg.innerHTML = `<div class="notice stack"><div><strong>Link voor ${esc(label)}</strong>. Kopieer hem nu en stuur hem door. Om veiligheidsredenen wordt hij maar één keer getoond; kwijt is een nieuwe maken.</div>
          <div style="display:flex;gap:8px"><input type="text" readonly value="${esc(url)}" id="lkUrl" aria-label="Link"><button type="button" class="btn btn-secondary" id="lkCopy">Kopieer</button></div></div>`
        document.getElementById('lkUrl').onfocus = (ev) => ev.target.select()
        document.getElementById('lkCopy').onclick = async (ev) => { try { await navigator.clipboard.writeText(url); ev.target.textContent = 'Gekopieerd' } catch (_) { document.getElementById('lkUrl').select() } }
        e.target.querySelectorAll('input').forEach((i) => { if (i.id === 'lkLabel') i.value = '' })
        const list = await api.links(); if (list.filter((l) => !l.revoked_at).length !== active.length) refreshLinkList(list)
      } catch (err) { msg.innerHTML = `<div class="error">${esc(err.message)}</div>` }
      btn.disabled = false
    }
    bindRevoke()
  }
  function refreshLinkList(list) {
    const active = list.filter((l) => !l.revoked_at)
    const sec = $view().querySelectorAll('section.card')[1]
    const table = active.length ? `<table><tbody>${active.map((l) => `<tr><td><strong>${esc(l.label)}</strong><div class="small muted">Gemaakt op ${dateTime(l.created_at)} · ${l.last_used_at ? 'laatst geopend op ' + dateTime(l.last_used_at) : 'nog niet geopend'}</div></td><td class="num"><button class="btn btn-ghost small" data-revoke="${l.id}" data-label="${esc(l.label)}">Intrekken</button></td></tr>`).join('')}</tbody></table>` : ''
    sec.innerHTML = `<h2>Actieve links</h2>${table}`
    bindRevoke()
  }
  function bindRevoke() {
    $view().querySelectorAll('[data-revoke]').forEach((b) => (b.onclick = async () => {
      if (!confirm(`Link voor ${b.dataset.label} intrekken? Wie de link heeft, kan daarna niet meer meekijken.`)) return
      await api.revokeLink(b.dataset.revoke); route()
    }))
  }

  // ---------- psycholoog ----------
  async function viewClients() {
    S.incoming = await api.incoming(); renderTabs('clienten')
    const subs = Object.fromEntries(await Promise.all(S.incoming.map(async (c) => [c.client_id, await api.ofClient(c.client_id)])))
    const cell = (c, q) => {
      const mine = subs[c.client_id].filter((s) => s.slug === q.slug)
      const done = mine.filter((s) => s.status === 'completed').sort(byCompletedDesc), open = mine.find((s) => s.status === 'in_progress')
      return `<td class="small">${done[0] ? `<a href="#/uitslag/${done[0].id}">Afgerond ${date(done[0].completed_at)}</a>` : '<span class="muted">Niet afgerond</span>'}
        ${done.length > 1 ? `<div class="tiny muted">${done.length} keer ingevuld</div>` : ''}${open ? `<div class="tiny muted">Bezig sinds ${date(open.started_at)}: ${answered(open)} van ${q.items.length}</div>` : ''}</td>`
    }
    $view().innerHTML = `<h1>Cliënten</h1>
      <p class="muted">Overzicht van wie welke vragenlijst heeft ingevuld. Je ziet alleen cliënten die jou zelf toegang hebben gegeven.</p>
      <section class="card" style="margin-top:24px">${S.incoming.length ? `<table><thead><tr><th>Cliënt</th>${QUESTIONNAIRES().map((q) => `<th>${esc(q.shortTitle)}</th>`).join('')}</tr></thead><tbody>
        ${S.incoming.map((c) => `<tr><td><a href="#/client/${c.client_id}"><strong>${esc(c.client_name)}</strong></a></td>${QUESTIONNAIRES().map((q) => cell(c, q)).join('')}</tr>`).join('')}</tbody></table>` : '<p class="muted" style="margin:0">Nog geen cliënten gekoppeld.</p>'}</section>
      <section class="card"><h2>Instelling YSQ: afkapgrens</h2>
        <p class="small muted">Bij de YSQ wordt per schema geteld hoeveel antwoorden gelijk aan of hoger dan de afkapgrens zijn (de oorspronkelijke scoring van Young). De originele Excel rekende met 5. Een wijziging geldt direct voor alle uitslagen.</p>
        <div class="btn-row"><select id="cutoff" style="width:110px" aria-label="Afkapgrens">${[2, 3, 4, 5, 6].map((v) => `<option ${v === ysqCutoff() ? 'selected' : ''}>${v}</option>`).join('')}</select><button class="btn btn-secondary" id="cutoffBtn">Opslaan</button></div>
        <div id="cutoffMsg" style="margin-top:10px"></div></section>`
    document.getElementById('cutoffBtn').onclick = async () => {
      const v = Number(document.getElementById('cutoff').value), m = document.getElementById('cutoffMsg')
      try { await api.setCutoff(v); S.cutoff = v; m.innerHTML = `<div class="notice">Afkapgrens staat nu op ${v}.</div>` } catch (e) { m.innerHTML = `<div class="error">${esc(e.message)}</div>` }
    }
  }

  async function viewClient(cid) {
    const c = S.incoming.find((x) => x.client_id === cid)
    if (!c) { $view().innerHTML = '<div class="error">Geen toegang tot deze cliënt.</div>'; return }
    const subs = await api.ofClient(cid)
    $view().innerHTML = `${LINK ? `<p class="small muted" style="margin:0">Je bekijkt dit via een persoonlijke link en kunt alleen lezen.</p>` : '<a href="#/clienten" class="small muted">← Cliënten</a>'}<h1 style="margin-top:16px">${esc(c.client_name)}</h1>
      <section class="card">${subs.length ? `<table><thead><tr><th>Vragenlijst</th><th>Status</th><th>Gestart</th><th>Afgerond</th><th></th></tr></thead><tbody>
        ${subs.map((s) => { const q = Q(s.slug); return `<tr><td>${esc(q.shortTitle)}${s.source === 'excel-import' ? '<div class="tiny muted">overgenomen uit Excel</div>' : ''}</td>
          <td>${s.status === 'completed' ? '<span class="pill pill-green">Afgerond</span>' : `<span class="pill pill-blue">Bezig (${answered(s)}/${q.items.length})</span>`}</td>
          <td class="small">${date(s.started_at)}</td><td class="small">${s.completed_at ? dateTime(s.completed_at) : '-'}</td>
          <td class="num">${s.status === 'completed' ? `<a class="btn btn-secondary small" href="${R}uitslag/${s.id}">Uitslag</a>` : ''}</td></tr>` }).join('')}</tbody></table>` : '<p class="muted" style="margin:0">Nog geen vragenlijsten gestart.</p>'}</section>`
  }

  boot()
})()
