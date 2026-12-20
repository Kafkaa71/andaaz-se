import { JobError } from './uploads.js'
import { loadSpriteCatalog, matchSpriteKey } from '../routes/recipes.js'

const VALID_HEAT = new Set(['low', 'medium', 'high', 'off'])
const VALID_SOURCE = new Set(['vision', 'transcript', 'manual'])

const INGREDIENT_STOPWORDS = new Set([
  'chopped', 'grated', 'crushed', 'minced', 'sliced', 'diced', 'soaked', 'boiled',
  'fresh', 'whole', 'dried', 'roasted', 'warm', 'cold', 'powder', 'ground', 'paste',
  'leaves', 'leaf', 'seeds', 'seed', 'pods', 'sticks', 'cloves', 'pieces', 'piece',
  'pinch', 'spoonful', 'spoon', 'handful', 'taste', 'needed', 'some', 'few', 'cup',
  'cups', 'tbsp', 'tsp', 'tablespoon', 'teaspoon', 'katori', 'bowl', 'with', 'from',
  'into', 'your', 'thoda', 'chutki', 'mutthi', 'swaad', 'anusaar',
])

const PREP_PREFIX_RE = /^(chopped|grated|crushed|minced|sliced|diced|soaked|boiled|roasted)\s*,\s+(.+)$/i
const MEASURED_CUE_RE = /^((?:\d+\s+)?\d+(?:[./]\d+)?|[½¼¾])\s*(tsps?|teaspoons?|tbsps?|tablespoons?|cups?|katoris?|bowls?|pinch(?:es)?|handfuls?|spoonfuls?|sprigs?|cloves?|pods?|sticks?|slices?|pieces?|inch(?:es)?|grams?|g|kg|ml|l|litres?|liters?)(?:\s+of)?\s+(.+)$/i
const ANDAAZ_CUE_RE = /^(ek chutki|ek mutthi|ek katori|thoda sa|thodi si|thoda|swaad anusaar|to taste|as needed|a pinch(?:\s+of)?|a handful(?:\s+of)?|a spoonful(?:\s+of)?|a dollop(?:\s+of)?|a drizzle(?:\s+of)?|a splash(?:\s+of)?|a dash(?:\s+of)?|a few|some)\s+(.+)$/i
const TRAILING_CUE_RE = /^(.+?)[,\s]+(to taste|as needed|swaad anusaar)$/i

export function splitIngredientCue(raw, explicitCue) {
  if (typeof raw === 'object' && raw !== null) {
    const rawName = String(raw.name || raw.text || '').trim()
    const rawCue = typeof (explicitCue ?? raw.cue ?? raw.amount) === 'string'
      ? String(explicitCue ?? raw.cue ?? raw.amount).trim()
      : ''
    if (rawCue) {
      return { name: rawName.slice(0, 80), cue: rawCue.slice(0, 40) }
    }
    return splitIngredientCue(rawName)
  }

  let text = String(raw || '').trim()
  if (!text) return { name: '' }
  if (typeof explicitCue === 'string' && explicitCue.trim()) {
    return { name: text.slice(0, 80), cue: explicitCue.trim().slice(0, 40) }
  }

  // Handle "chopped, a spoonful garlic" -> prep="chopped", rest="a spoonful garlic"
  let prep = ''
  const prepMatch = text.match(PREP_PREFIX_RE)
  if (prepMatch) {
    prep = prepMatch[1]
    text = prepMatch[2].trim()
  }

  const attachPrep = (name) => (prep ? `${prep} ${name}` : name).trim().slice(0, 80)

  const measured = text.match(MEASURED_CUE_RE)
  if (measured) {
    return {
      name: attachPrep(measured[3]),
      cue: `${measured[1]} ${measured[2]}`.trim().slice(0, 40),
    }
  }

  const andaaz = text.match(ANDAAZ_CUE_RE)
  if (andaaz) {
    return {
      name: attachPrep(andaaz[2]),
      cue: andaaz[1].replace(/\s+of$/i, '').trim().slice(0, 40),
    }
  }

  const trailing = text.match(TRAILING_CUE_RE)
  if (trailing) {
    return {
      name: attachPrep(trailing[1]),
      cue: trailing[2].trim().slice(0, 40),
    }
  }

  return { name: attachPrep(text) }
}

export function ingredientMatchesStep(ingredientLine, stepText) {
  const haystack = String(stepText || '').toLowerCase()
  if (!haystack) return false
  const { name } = splitIngredientCue(ingredientLine)
  if (!name) return false
  const terms = []
  const parenMatches = name.matchAll(/\(([^)]+)\)/g)
  for (const m of parenMatches) {
    const inner = m[1].trim().toLowerCase()
    if (inner.length >= 3) terms.push(inner)
  }
  const cleanTokens = name
    .replace(/[(),]/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !/^\d/.test(t) && !INGREDIENT_STOPWORDS.has(t))
  terms.push(...cleanTokens)
  return terms.some((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(haystack))
}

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
      .filter((ing) => ingredientMatchesStep(ing, text))
      .slice(0, 4)
      .map((ing) => splitIngredientCue(ing))
      .filter((ing) => Boolean(ing.name))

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
