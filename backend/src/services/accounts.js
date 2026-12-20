import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { CognitoJwtVerifier } from 'aws-jwt-verify'

export function matches(value, expected) {
  if (!expected || typeof value !== 'string') return false
  const a = Buffer.from(value)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function membership(claims) {
  const groups = (claims['cognito:groups'] || []).filter(g => /^family-[a-z0-9-]{1,48}$/.test(g))
  if (groups.length !== 1) throw Error('Family membership required')
  return groups[0].slice(7)
}

const cookie = (req, name) => req.headers.cookie?.split(/; */).find(v => v.startsWith(name + '='))?.slice(name.length + 1)
const options = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' }
const random = () => randomBytes(32).toString('base64url')

export function accounts(config) {
  const { pool, client, domain, origin, voiceClient } = config
  const verifier = clientId => CognitoJwtVerifier.create({ userPoolId: pool, clientId, tokenUse: 'access' })
  const web = verifier(client)
  const voice = verifier(voiceClient)
  const router = Router()
  const redirect_uri = origin + '/auth/callback'
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
  router.get('/login', (_req, res) => {
    const state = random()
    const key = random()
    res.cookie('__Host-login', state + '.' + key, { ...options, maxAge: 300000 })
    const params = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri, scope: 'openid',
      state, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(key).digest('base64url') })
    res.redirect(domain + '/oauth2/authorize?' + params)
  })
  router.get('/callback', async (req, res) => {
    const [state, key] = (cookie(req, '__Host-login') || '').split('.')
    res.clearCookie('__Host-login', options)
    if (!key || !matches(req.query.state, state) || typeof req.query.code !== 'string') return res.sendStatus(400)
    try {
      const response = await fetch(domain + '/oauth2/token', { method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(10000), body: new URLSearchParams({
          grant_type: 'authorization_code', client_id: client, code: req.query.code, code_verifier: key, redirect_uri,
        }) })
      const { access_token } = await response.json()
      membership(await web.verify(access_token))
      res.cookie('__Host-session', access_token, { ...options, sameSite: 'strict', maxAge: 3600000 })
      res.redirect('/')
    } catch { res.status(403).send('Sign-in failed. Ask your administrator to assign one family group.') }
  })
  router.post('/logout', (req, res) => {
    if (req.get('origin') !== origin) return res.sendStatus(403)
    res.clearCookie('__Host-session', options)
    res.redirect(303, domain + '/logout?' + new URLSearchParams({ client_id: client, logout_uri: origin + '/' }))
  })
  async function family(req, fromVoice = false) {
    const jwt = fromVoice ? req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1] : cookie(req, '__Host-session')
    try { return membership(await (fromVoice ? voice : web).verify(jwt)) } catch { return null }
  }
  async function identity(req,fromVoice=false) {
    try {
      const claims = fromVoice ? await voice.verify(req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]) : await web.verify(cookie(req, '__Host-session'))
      return { family: membership(claims), sub: claims.sub }
    } catch { return null }
  }
  return { router, family, identity }
}
