import { community } from './routes/community.js'
import {voiceStory} from './services/stories.js'
import express from 'express'
import helmet from 'helmet'
import { fileURLToPath } from 'node:url'
import { healthRoutes } from './routes/health.js'
import { jobRoutes } from './routes/jobs.js'
import { recipeRoutes } from './routes/recipes.js'
import { authRoutes, profileRoutes } from './routes/auth.js'
import { familyRoutes } from './routes/family.js'
import { createAuthService } from './services/authStore.js'
import { createFamilyStore } from './services/familyStore.js'
import { checkAccess } from './services/worker.js'
import { accounts, matches } from './services/accounts.js'
import { recordReading, voiceRecipe } from './services/kitchen.js'

export function createApp(config, jobs, verifyAccess = () => checkAccess(config), options = {}) {
  const app = express()
  if (config.cookieSecure || config.hosted || config.production) {
    app.set('trust proxy', 1)
  }
  app.use(helmet(config.production ? { contentSecurityPolicy: { directives: {
    'connect-src': ["'self'", 'https://' + config.bucket + '.s3.ap-southeast-2.amazonaws.com'],
    'media-src': ["'self'", 'blob:'], 'form-action': ["'self'", config.domain],
  } } } : {}))
  if (config.corsOrigins?.length) {
    const allowed = new Set(config.corsOrigins)
    app.use((req, res, next) => {
      const origin = req.get('origin')
      if (origin && allowed.has(origin)) {
        res.set('Access-Control-Allow-Origin', origin)
        res.set('Vary', 'Origin')
        res.set('Access-Control-Allow-Credentials', 'true')
        res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
      }
      if (req.method === 'OPTIONS') return res.sendStatus(204)
      next()
    })
  }
  app.use(healthRoutes(config))
  const auth = config.production ? accounts(config) : null
  const authStore = options.authStore || createAuthService(config)
  const familyStore = options.familyStore || createFamilyStore(config, authStore)
  const recipeRouter = recipeRoutes(config, auth, jobs, authStore, { ...options, familyStore })
  app.use('/api/auth', authRoutes(config, authStore, options.fetchImpl))
  app.use('/api/me', profileRoutes(authStore))
  app.use('/api/user', profileRoutes(authStore))
  app.use('/api/family', familyRoutes(authStore, familyStore))
  app.use('/api/recipes', recipeRouter)
  app.get('/api/feed', (req, res, next) => {
    const scope = req.query.scope
    if (scope === 'public' || scope === 'family') {
      req.url = `/?visibility=${encodeURIComponent(scope)}`
    } else {
      req.url = '/'
    }
    recipeRouter(req, res, next)
  })
  if (config.mode === 'aws') app.use('/api/community', community(config, auth))
  if (config.production) {
    app.use('/auth', auth.router)
    app.get('/api/account', async (req, res) => {
      const family = await auth.family(req)
      res.set('Cache-Control', 'no-store').json({ family })
    })
    app.get('/api/voice', async (req, res) => {
      const account=await auth.identity(req,true)
      const family=account?.family
      if (!family) return res.sendStatus(401)
      res.set('Cache-Control', 'no-store').json(await voiceStory(config.bucket,account,req.query) || await voiceRecipe({ ...config, family }, req.query.id))
    })
    app.post('/api/readings', express.json({ limit: '2kb' }), async (req, res) => {
      if (!matches(req.get('authorization'), 'Bearer ' + config.ingestToken)) return res.sendStatus(401)
      const { family, device, id } = req.body || {}
      if (typeof family !== 'string' || !/^[a-z0-9-]{1,48}$/.test(family) ||
          typeof device !== 'string' || !/^sensor-[a-z0-9-]{1,48}$/.test(device)) return res.sendStatus(400)
      const saved = await recordReading({ ...config, family }, id, req.body, device)
      res.sendStatus(saved ? 201 : 409)
    })
    app.use('/api/jobs', async (req, res, next) => {
      if (req.method !== 'GET' && req.get('origin') !== config.origin) return res.sendStatus(403)
      const family = await auth.family(req)
      if (!family) return res.status(401).json({ error: 'UNAUTHORIZED' })
      const scoped = { ...config, family }
      return jobRoutes(scoped, config.forFamily(family), verifyAccess)(req, res, next)
    })
    app.use(express.static(fileURLToPath(new URL('../../frontend/dist/', import.meta.url))))
    app.get(/^\/(?!api|auth)[^.]*/, (_req, res) => res.sendFile(fileURLToPath(new URL('../../frontend/dist/index.html', import.meta.url))))
  } else if (config.mode === 'aws') {
    app.use('/api/jobs', jobRoutes(config, jobs, verifyAccess, authStore))
  } else {
    // In local mode, unauthenticated write/upload requests still return 401 cleanly.
    app.use('/api/jobs', async (req, res) => {
      const user = await authStore.getSessionUser(req)
      if (!user) return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Please sign in first.' })
      return res.status(503).json({
        error: 'AWS_MODE_REQUIRED',
        message: 'Video upload requires the configured upload pipeline.',
      })
    })
  }

  app.use((_request, response) => response.status(404).json({ error: 'Route not found' }))
  app.use((_error, _request, response, _next) => {
    response.status(500).json({ error: 'Internal server error' })
  })
  return app
}
