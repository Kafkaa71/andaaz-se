import { JobError } from './uploads.js'
import { loadSpriteCatalog, matchSpriteKey } from '../routes/recipes.js'

const VALID_HEAT = new Set(['low', 'medium', 'high', 'off'])
const VALID_SOURCE = new Set(['vision', 'transcript', 'manual'])

/**
 * Normalize a job's extracted recipe into the semantic RecipeResponse contract
 * (no image URLs/paths; unknown dishes always resolve to "generic", never "dal-tadka").
 * Preserves non-empty user-provided title and description verbatim independently.
 */
export function buildSemanticRecipe(job, overrides = {}) {
  const recipeData = job?.recipe || {}
  const catalog = loadSpriteCatalog()
  const userTitle = typeof overrides.title === 'string' ? overrides.title.trim() : typeof job?.userTitle === 'string' ? job.userTitle.trim() : ''
  const userDescription = typeof overrides.description === 'string' ? overrides.description.trim() : typeof job?.userDescription === 'string' ? job.userDescription.trim() : ''

  const title = (userTitle || recipeData.title || '').trim().slice(0, 120)
  const description = (userDescription || recipeData.description || '').trim().slice(0, 400) || undefined
  const rawSteps = Array.isArray(recipeData.steps) ? recipeData.steps : []
  const ingredients = Array.isArray(recipeData.ingredients) ? recipeData.ingredients : []

  const totalDurationSec = Math.max(
    0,
    Math.round(Number(job?.duration) || (rawSteps.length ? (rawSteps[rawSteps.length - 1]?.end || rawSteps[rawSteps.length - 1]?.time || 0) + 30 : 0))
  )

  const matchedDish = matchSpriteKey(
    catalog.dishes,
    recipeData.dishKey,
    [title, job?.transcript?.text || '', ...rawSteps.map((s) => s.text || '')].join(' ')
  )
  // Unknown dishes MUST resolve to "generic", never a wrong named dish like "dal-tadka".
  const dishKey = matchedDish || 'generic'

  const steps = rawSteps.map((step, idx) => {
    const start = Number.isFinite(step.time) ? Math.max(0, Math.round(step.time)) : idx * 30
    const nextStart = Number.isFinite(step.end)
      ? Math.max(start, Math.round(step.end))
      : Number.isFinite(rawSteps[idx + 1]?.time)
        ? Math.max(start, Math.round(rawSteps[idx + 1].time))
        : Math.max(start, totalDurationSec || start + 30)

    const text = String(step.text || '').trim().slice(0, 400)
    const heat = VALID_HEAT.has(step.heat) ? step.heat : undefined
    const source = VALID_SOURCE.has(step.source)
      ? step.source
      : step.action
        ? 'vision'
        : 'transcript'
    const kitchenware = Array.isArray(step.kitchenware)
      ? step.kitchenware.map((w) => matchSpriteKey(catalog.kitchenware, w)).filter(Boolean)
      : []

    const matchedIngredients = ingredients
      .filter((ing) => {
        const line = String(ing?.text || '')
        const word = line.split(/\s+/).find((t) => t.length > 3 && !/^\d/.test(t))
        return word ? new RegExp(word, 'i').test(text) : false
      })
      .slice(0, 4)
      .map((ing) => ({ name: String(ing.text).trim().slice(0, 80) }))

    return {
      stepNumber: idx + 1,
      title: String(step.title || text.split(/[.!?]/)[0] || `Step ${idx + 1}`).trim().slice(0, 120),
      startTimeSec: start,
      endTimeSec: nextStart,
      action: String(step.action || 'simmer').trim().toLowerCase().slice(0, 40),
      ...(heat ? { heat } : {}),
      ingredients: matchedIngredients,
      kitchenware,
      dadiTip: text || 'Cook slowly and trust your andaaz.',
      source,
    }
  })

  return {
    recipeId: job.recipeId || overrides.recipeId || job.id,
    title,
    ...(description ? { description } : {}),
    visibility: (overrides.visibility || job.visibility) === 'public' ? 'public' : 'family',
    totalDurationSec,
    dishKey,
    jobId: job.id,
    steps,
  }
}

/**
 * Worker-backed DynamoDB client (no Node.js DynamoDB SDK required).
 * Talks strictly to FastAPI /internal/uploads/* and /internal/recipes/* using WORKER_TOKEN.
 */
export function recipesService(config, fetchImpl = globalThis.fetch) {
  function ensureConfigured() {
    if (!config.recipeTable) {
      throw new JobError('RECIPE_TABLE_UNCONFIGURED')
    }
  }

  async function request(method, path, body) {
    ensureConfigured()
    const response = await fetchImpl(`${config.workerUrl}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: 'Bearer ' + config.workerToken,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (response.status === 204 || response.status === 404) {
      return response.status === 204 ? true : null
    }
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const code = typeof data?.detail === 'string' ? data.detail : 'DYNAMODB_UNAVAILABLE'
      throw new JobError(code, response.status >= 500 && code !== 'RECIPE_TABLE_UNCONFIGURED')
    }
    return data
  }

  return {
    isConfigured: () => Boolean(config.recipeTable),
    putUpload: (jobId, reservation) => request('PUT', `/internal/uploads/${encodeURIComponent(jobId)}`, reservation),
    deleteUpload: (jobId) => request('DELETE', `/internal/uploads/${encodeURIComponent(jobId)}`),
    putRecipe: (recipeId, recipe) => request('PUT', `/internal/recipes/${encodeURIComponent(recipeId)}`, recipe),
    getRecipe: (recipeId) => request('GET', `/internal/recipes/${encodeURIComponent(recipeId)}`),
    deleteRecipe: (recipeId) => request('DELETE', `/internal/recipes/${encodeURIComponent(recipeId)}`),
  }
}
