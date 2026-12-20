import { matches } from '../services/accounts.js'
import { recordReading, voiceRecipe } from '../services/kitchen.js'
import alexa from '../../../alexa/index.cjs'
import express from 'express'
import { publicJob, errorCode } from '../services/jobs.js'
import { validUpload, JobError } from '../services/uploads.js'

export function jobRoutes(config, jobs, checkAccess, authStore = null) {
  const router = express.Router()
  router.use(async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!config.cognitoEnabled && (!config.accessToken || !matches(req.get('authorization'), 'Bearer ' + config.accessToken))) {
      const sessionUser = authStore ? await authStore.getSessionUser(req) : null
      if (!sessionUser) {
        return res.status(401).json({ error: 'UNAUTHORIZED' })
      }
      req.user = sessionUser
    }
    next()
  })
  router.use(express.json({ limit: '256kb' }))
  router.get('/', async (_req, res) => {
    res.json({ jobs: (await jobs.recent()).map(job => publicJob(job)) })
  })
  router.post('/uploads', async (req, res) => {
    if (!validUpload(req.body ?? {}, config.maxBytes)) {
      return res.status(400).json({ error: 'INVALID_UPLOAD' })
    }
    // Fail before issuing an S3 form if the project cannot access Transcribe.
    const result = await jobs.reserve(req.body, checkAccess)
    res.status(result.upload ? 201 : 200).json(result)
  })
  router.get('/voice', async (req, res) => {
    const recipe = await voiceRecipe(config, req.query.id)
    res.json(alexa.guide(recipe, req.query.intent, Number(req.query.step)))
  })
  router.post('/:id/simulate', async (req, res) => {
    if (!await recordReading(config, req.params.id, req.body, 'simulator')) return res.status(400).json({ error: 'INVALID_READING' })
    res.json(publicJob(await jobs.find(req.params.id), true))
  })
  router.param('id', async (req, res, next, id) => {
    if (/^[0-9a-f]{32}$/.test(id)) req.job = await jobs.find(id)
    if (!req.job) return res.status(404).json({ error: 'JOB_NOT_FOUND' })
    next()
  })
  router.get('/:id', (req, res) => res.json(publicJob(req.job, true)))
  router.post('/:id/confirm', async (req, res) => res.status(202).json(await jobs.confirm(req.job)))
  router.post('/:id/retry', async (req, res) => res.status(202).json(await jobs.retry(req.job)))
  router.post('/:id/captions', async (req, res) => res.status(202).json(await jobs.extractCaptions(req.job)))
  router.post('/:id/recipe', async (req, res) => res.json(await jobs.draft(req.job)))
  router.get('/:id/memory', async (req, res) => res.json(await jobs.memory(req.job)))
  router.post('/:id/motion', async (req, res) => res.json(await jobs.motion(req.job)))
  router.post('/:id/english', async (req,res)=> res.json(await jobs.english(req.job)))
  router.post('/:id/combined', async (req,res) => res.json(await jobs.combined(req.job)))
  router.post('/:id/visual', async (req, res) => res.json(await jobs.visual(req.job)))
  router.put('/:id/review', async (req, res) => res.json(await jobs.review(req.job, req.body)))
  router.delete('/:id', async (req, res) => {
    await jobs.remove(req.job)
    res.sendStatus(204)
  })
  router.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      return res.status(400).json({ error: 'INVALID_UPLOAD' })
    }
    const code = errorCode(error)
    const forbidden = ['AWS_ACCESS', 'TRANSCRIBE_POLICY', 'TRANSCRIBE_DELETE_DENIED'].includes(code)
    res.status(forbidden ? 403 : error instanceof JobError ? 409 : 503).json({ error: code })
  })
  return router
}
