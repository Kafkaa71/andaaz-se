import { createHash, randomBytes } from 'node:crypto'
import express from 'express'
import {
  hashPassword,
  publicUser,
  safeEqual,
  verifyPassword,
} from '../services/authStore.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function pkceChallenge(verifier) {
  return createHash('sha256').update(verifier).digest('base64url')
}

export function authRoutes(config, authStore, fetchImpl = globalThis.fetch) {
  const router = express.Router()
  const googleEnabled = Boolean(config.googleClientId && config.googleClientSecret)

  router.use(express.json({ limit: '16kb' }))

  router.get('/providers', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ google: googleEnabled })
  })

  router.get('/me', async (req, res) => {
    const user = await authStore.getSessionUser(req)
    res.set('Cache-Control', 'no-store').json({ user })
  })

  router.post('/signup', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
    const password = typeof req.body?.password === 'string' ? req.body.password : ''
    const state = typeof req.body?.state === 'string' && req.body.state.trim()
      ? req.body.state.trim().slice(0, 60)
      : null

    if (!name || name.length > 80) {
      return res.status(400).json({ error: 'INVALID_NAME', message: 'Please enter your display name.' })
    }
    if (!EMAIL_RE.test(email) || email.length > 160) {
      return res.status(400).json({ error: 'INVALID_EMAIL', message: 'Please enter a valid email address.' })
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'WEAK_PASSWORD', message: 'Password must be at least 6 characters.' })
    }

    const existing = await authStore.findByEmail(email)
    if (existing) {
      return res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' })
    }

    const { salt, hash } = hashPassword(password)
    const user = await authStore.createUser({
      name,
      email,
      passwordHash: hash,
      passwordSalt: salt,
      provider: 'local',
      state,
    })
    authStore.issueSessionCookie(res, user)
    return res.status(201).json({ user: publicUser(user) })
  })

  router.post('/login', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
    const password = typeof req.body?.password === 'string' ? req.body.password : ''

    if (!email || !password) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' })
    }

    const user = await authStore.findByEmail(email)
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' })
    }

    authStore.issueSessionCookie(res, user)
    return res.json({ user: publicUser(user) })
  })

  router.post('/logout', (_req, res) => {
    res.set('Cache-Control', 'no-store')
    authStore.clearSessionCookie(res)
    return res.sendStatus(204)
  })

  router.get('/google', (_req, res) => {
    res.set('Cache-Control', 'no-store')
    if (!googleEnabled) {
      return res.redirect('/settings?authError=google_not_configured')
    }

    const state = randomBytes(24).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const challenge = pkceChallenge(verifier)

    authStore.issueOAuthCookie(res, { state, verifier })

    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.searchParams.set('client_id', config.googleClientId)
    url.searchParams.set('redirect_uri', config.googleRedirectUri)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', 'openid email profile')
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', challenge)
    url.searchParams.set('code_challenge_method', 'S256')
    url.searchParams.set('prompt', 'select_account')

    return res.redirect(url.toString())
  })

  router.get('/google/callback', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const oauthState = authStore.readOAuthState(req)
    authStore.clearOAuthCookie(res)

    const { code, state, error } = req.query || {}
    const redirectBase = config.frontendOrigin || ''
    if (error || typeof code !== 'string' || typeof state !== 'string' || !oauthState?.state || !oauthState?.verifier) {
      return res.redirect(`${redirectBase}/settings?authError=google_denied`)
    }
    if (!safeEqual(state, oauthState.state)) {
      return res.redirect(`${redirectBase}/settings?authError=invalid_state`)
    }

    try {
      const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.googleClientId,
          client_secret: config.googleClientSecret,
          code,
          code_verifier: oauthState.verifier,
          grant_type: 'authorization_code',
          redirect_uri: config.googleRedirectUri,
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!tokenRes.ok) {
        return res.redirect(`${redirectBase}/settings?authError=token_exchange_failed`)
      }
      const tokenData = await tokenRes.json()
      if (!tokenData?.access_token) {
        return res.redirect(`${redirectBase}/settings?authError=token_exchange_failed`)
      }

      const profileRes = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(10000),
      })
      if (!profileRes.ok) {
        return res.redirect(`${redirectBase}/settings?authError=profile_fetch_failed`)
      }
      const profile = await profileRes.json()
      const googleId = typeof profile?.sub === 'string' ? profile.sub : ''
      const email = typeof profile?.email === 'string' ? profile.email.toLowerCase().trim() : ''
      const name = (typeof profile?.name === 'string' && profile.name.trim()) || email.split('@')[0] || 'Home cook'
      const avatar = typeof profile?.picture === 'string' ? profile.picture : undefined

      if (!googleId || !email) {
        return res.redirect(`${redirectBase}/settings?authError=profile_incomplete`)
      }

      let user = await authStore.findByGoogleId(googleId)
      if (!user) {
        user = await authStore.findByEmail(email)
        if (user) {
          user = await authStore.updateUser(user._id, {
            googleId,
            avatar: user.avatar || avatar,
            provider: user.provider === 'local' ? 'local' : 'google',
          })
        } else {
          user = await authStore.createUser({
            name,
            email,
            googleId,
            avatar,
            provider: 'google',
          })
        }
      }

      authStore.issueSessionCookie(res, user)
      return res.redirect(`${redirectBase}/`)
    } catch {
      return res.redirect(`${redirectBase}/settings?authError=oauth_error`)
    }
  })

  return router
}

export function profileRoutes(authStore) {
  const router = express.Router()
  router.use(express.json({ limit: '16kb' }))
  router.use(authStore.requireAuth)

  const handlePatch = async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const patch = {}
    if (req.body?.state !== undefined) {
      patch.state =
        typeof req.body.state === 'string' && req.body.state.trim()
          ? req.body.state.trim().slice(0, 60)
          : null
    }
    if (req.body?.name !== undefined) {
      const nextName = typeof req.body.name === 'string' ? req.body.name.trim() : ''
      if (!nextName || nextName.length > 80) {
        return res.status(400).json({ error: 'INVALID_NAME', message: 'Please enter a valid name.' })
      }
      patch.name = nextName
    }
    if (req.body?.hasSeenDadiGreeting !== undefined) {
      patch.hasSeenDadiGreeting = Boolean(req.body.hasSeenDadiGreeting)
    }
    if (!Object.keys(patch).length) {
      return res.json({ user: req.user })
    }
    const updated = await authStore.updateUser(req.user.id, patch)
    if (!updated) return res.status(404).json({ error: 'USER_NOT_FOUND' })
    return res.json({ user: publicUser(updated) })
  }

  router.patch('/', handlePatch)
  router.patch('/profile', handlePatch)
  router.get('/', (req, res) => res.set('Cache-Control', 'no-store').json({ user: req.user }))

  return router
}
