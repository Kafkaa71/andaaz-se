import { checkDynamoTable, checkS3Bucket } from './dynamo.js'

export async function checkWorker({ workerUrl, timeoutMs, mode }) {
  try {
    const response = await fetch(`${workerUrl}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    })
    if (!response.ok) return 'unavailable'
    const result = await response.json()
    // A 200 response from an unrelated process on the same port is not enough.
    return result.service === 'ai-worker' && result.status === 'ok' &&
      result.mode === mode && result.aws === (mode === 'aws' ? 'configured' : 'disabled') ? 'ok' : 'invalid'
  } catch (error) {
    if (error.name === 'TimeoutError') return 'timeout'
    return error instanceof SyntaxError ? 'invalid' : 'unavailable'
  }
}

export async function checkAwsData(config) {
  if (config.mode !== 'aws') {
    return { s3: 'disabled', recipesTable: 'disabled', playbackStateTable: 'disabled' }
  }
  const timeoutMs = Math.max(config.timeoutMs || 2000, 3000)
  const [s3, recipesTable, playbackStateTable] = await Promise.all([
    checkS3Bucket(config, timeoutMs),
    checkDynamoTable(config, config.recipeTable, timeoutMs),
    checkDynamoTable(config, config.playbackStateTable, timeoutMs),
  ])
  return { s3, recipesTable, playbackStateTable }
}
