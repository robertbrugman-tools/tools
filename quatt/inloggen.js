// Inloggen met het hub-account. Zonder geldige inlog geeft de database niets terug.
$('loginForm').onsubmit = async e => {
  e.preventDefault()
  $('loginKnop').disabled = true
  $('loginFout').textContent = ''
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('wachtwoord').value })
  $('loginKnop').disabled = false
  if (error) $('loginFout').textContent = 'Inloggen mislukt. Controleer je gegevens.'
  else begin()
}
sb.auth.getSession().then(({ data }) => { if (data.session) begin(); else $('login').hidden = false })
