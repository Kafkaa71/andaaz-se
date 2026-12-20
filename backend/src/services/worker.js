import { checkSydney, JobError } from './uploads.js'

export async function checkAccess(config) {
  await checkSydney(config)
  const response = await fetch(`${config.workerUrl}/internal/access`, {
    headers: { Authorization: 'Bearer ' + config.workerToken },
    redirect: 'error', signal: AbortSignal.timeout(25000),
  })
  const body = await response.json()
  if (!response.ok) {
    if (body.detail === 'TRANSCRIBE_POLICY') throw new JobError('TRANSCRIBE_POLICY')
    throw new JobError(response.status === 403 ? 'AWS_ACCESS' : 'WORKER_UNAVAILABLE')
  }
  if (body.readProbe !== 'accepted' || body.bucket !== config.bucket || body.region !== config.awsRegion) {
    throw new JobError('WORKER_CONFIG')
  }
}

export function workerClient(config) {
  return async (action, job) => {
    const metadata = {
      id: job.id, family: config.family, language: job.language,
      bucket: config.bucket, region: config.awsRegion,
    }
    const images = ['visual','motion','combined'].includes(action)
    const endpoint = action === 'english' ? '/internal/english' : images ? '/internal/' + action : action === 'recipe' ? '/internal/recipe' :
      action === 'captions' ? '/internal/captions/poll' : `/internal/transcribe/${action}`
    const response = await fetch(`${config.workerUrl}${endpoint}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(action === 'english' ? 180000 : images ? 210000 : action === 'recipe' ? 70000 : 45000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.workerToken },
      body: JSON.stringify(['recipe','english'].includes(action) ? job.transcript :
        images ? {
          job: metadata,
          transcript: job.transcript,
          ...(job.userTitle ? { preferredTitle: job.userTitle } : {}),
          ...(job.userDescription ? { preferredDescription: job.userDescription } : {}),
        } : metadata),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      const known = ['TRANSLATION_UNAVAILABLE', 'CLIP_DOWNLOAD', 'LLM_UNAVAILABLE', 'GEMINI_UNAVAILABLE', 'GEMINI_ERROR', 'BEDROCK_TIMEOUT', 'BEDROCK_TLS', 'BEDROCK_AUTH',
        'BEDROCK_CONNECTION', 'BEDROCK_REQUEST', 'BEDROCK_VALIDATION_MODEL', 'BEDROCK_VALIDATION_IMAGE',
        'BEDROCK_VALIDATION_SIZE', 'BEDROCK_VALIDATION_CONTENT', 'INVALID_VISUAL', 'INVALID_RECIPE', 'BEDROCK_UNAVAILABLE', 'BEDROCK_AccessDeniedException',
        'BEDROCK_ValidationException', 'BEDROCK_ThrottlingException', 'BEDROCK_ResourceNotFoundException',
        'BEDROCK_ModelNotReadyException', 'AWS_ACCESS', 'AWS_REJECTED', 'INVALID_TRANSCRIPT', 'INVALID_MEDIA', 'MISSING_OBJECT',
        'WORKER_CONFIG', 'WORKER_AUTH', 'TRANSCRIBE_DELETE_DENIED']
      const rawDetail = result?.detail
      const detailCode = typeof rawDetail === 'object' && rawDetail !== null ? rawDetail.code : rawDetail
      const detailMessage =
        typeof rawDetail === 'object' && rawDetail !== null && typeof rawDetail.message === 'string'
          ? rawDetail.message.slice(0, 240)
          : undefined
      const upstreamStatus =
        typeof rawDetail === 'object' && rawDetail !== null && rawDetail.upstreamStatus !== undefined
          ? rawDetail.upstreamStatus
          : response.status
      const resolvedCode = known.includes(detailCode) ? detailCode : 'WORKER_UNAVAILABLE'
      throw new JobError(resolvedCode, response.status >= 500, detailMessage, upstreamStatus)
    }
    if (action === 'english') {
      if (!result.segments?.length || !result.segments.every(s=>typeof s.text==='string' &&
        Number.isFinite(s.start) && s.start>=0 && Number.isFinite(s.end) && s.end>=s.start))
        throw new JobError('INVALID_TRANSCRIPT')
      return result.segments
    }
    if (action === 'motion') {
      if (!Array.isArray(result.times) || !result.times.every(Number.isFinite) ||
          typeof result.jpeg !== 'string') throw new JobError('INVALID_VISUAL')
      return result
    }
    if (action === 'combined') {
      if (!result.recipe?.title || !result.recipe.steps?.length || !Array.isArray(result.recipe.ingredients)
          || !Array.isArray(result.events)) throw new JobError('INVALID_RECIPE')
      return {recipe:result.recipe, events:result.events}
    }
    if (action === 'visual') {
      if (!Array.isArray(result.events)) throw new JobError('INVALID_VISUAL')
      return result.events
    }
    if (action === 'recipe') {
      if (!result.title || !Array.isArray(result.ingredients) || !Array.isArray(result.steps)) {
        throw new JobError('INVALID_RECIPE')
      }
      return result
    }
    if (action === 'captions') {
      if (!['IN_PROGRESS', 'COMPLETED', 'FAILED'].includes(result.status)) {
        throw new JobError('WORKER_UNAVAILABLE', true)
      }
      if (result.status === 'COMPLETED' &&
          (!Array.isArray(result.recipe?.ingredients) || !Array.isArray(result.recipe?.steps))) {
        throw new JobError('INVALID_TRANSCRIPT')
      }
      return result
    }
    if (action === 'delete' ? result.status !== 'DELETED' :
        !['IN_PROGRESS', 'QUEUED', 'COMPLETED', 'FAILED'].includes(result.status)) {
      throw new JobError('WORKER_UNAVAILABLE', true)
    }
    if (result.status === 'COMPLETED' && !Array.isArray(result.transcript?.words)) {
      throw new JobError('INVALID_TRANSCRIPT')
    }
    return result
  }
}
