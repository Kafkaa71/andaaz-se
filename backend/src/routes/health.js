import { Router } from 'express'
import { checkAwsData, checkWorker } from '../services/health.js'

export function healthRoutes(config) {
  const router = Router()
  const local = { service: 'backend', mode: config.mode, aws: config.mode === 'aws' ? 'configured' : 'disabled' }

  router.get('/health', (_request, response) => {
    response.set('Cache-Control', 'no-store').json({ ...local, status: 'ok' })
  })

  router.get('/api/health', async (_request, response) => {
    const [worker, awsChecks] = await Promise.all([checkWorker(config), checkAwsData(config)])
    const ready =
      worker === 'ok' &&
      (config.mode !== 'aws' ||
        (awsChecks.s3 === 'ok' &&
          awsChecks.recipesTable === 'ok' &&
          awsChecks.playbackStateTable === 'ok'))

    response.status(ready ? 200 : 503).set('Cache-Control', 'no-store').json({
      ...local,
      status: ready ? 'ok' : 'degraded',
      checks: {
        worker,
        ...awsChecks,
      },
      ...(config.mode === 'aws' && {
        region: config.awsRegion,
        bucket: config.bucket,
        recipeTable: config.recipeTable,
        playbackStateTable: config.playbackStateTable,
        ...((config.production || config.hosted) && { accounts: true }),
        language: config.language,
        maxBytes: config.maxBytes,
        maxSeconds: config.maxSeconds,
      }),
    })
  })

  return router
}
