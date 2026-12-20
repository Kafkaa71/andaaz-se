import { createDynamoClient, getItemConsistent, putItem } from './dynamo.js'

export async function voiceRecipe(config, id, docClient = null) {
  if (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id))) return null
  const tableName = config.recipeTable || 'andaaz-se-recipes'
  const ddb = docClient || (config.mode === 'aws' ? createDynamoClient(config) : null)
  if (!ddb) return null

  let targetId = id
  if (!targetId) {
    const idx = await getItemConsistent(ddb, tableName, { pk: `jobs#index#${config.family}` })
    targetId = Array.isArray(idx?.ids) ? idx.ids[0] : null
  }
  if (!targetId) return null
  const job = await getItemConsistent(ddb, tableName, { pk: `job#${targetId}` })
  if (!job || job.family !== config.family || job.bucket !== config.bucket || job.status !== 'COMPLETED') {
    return null
  }
  if (!job.recipe?.steps?.length) return null
  const { title, steps, ingredients } = job.recipe
  return {
    id: job.id || targetId,
    title,
    steps: steps.map((s) => s.text),
    ingredients: (ingredients || []).map((i) => i.text),
  }
}

export async function recordReading(config, id, body, device, docClient = null) {
  const { offset, grams, celsius, capturedAt } = body || {}
  const valid = (v, min, max) => Number.isFinite(v) && v >= min && v <= max
  if (
    typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || !valid(offset, 0, 1800) ||
    !Number.isSafeInteger(capturedAt) || !valid(capturedAt, 1, Date.now() + 60000) ||
    (grams === undefined && celsius === undefined) ||
    (grams !== undefined && !valid(grams, 0, 100000)) ||
    (celsius !== undefined && !valid(celsius, -50, 500))
  ) {
    return false
  }
  const tableName = config.recipeTable || 'andaaz-se-recipes'
  const ddb = docClient || (config.mode === 'aws' ? createDynamoClient(config) : null)
  if (!ddb) return false
  const job = await getItemConsistent(ddb, tableName, { pk: `job#${id}` })
  if (!job || job.family !== config.family || job.bucket !== config.bucket || job.status !== 'COMPLETED') {
    return false
  }
  if (!Number.isFinite(job.duration) || job.duration < offset) return false
  const existing = Array.isArray(job.readings) ? job.readings : []
  if (existing.some((r) => r.device === device && r.capturedAt === capturedAt)) return false
  const reading = { offset, grams, celsius, capturedAt, device, simulated: device === 'simulator' }
  const readings = [...existing, reading].sort((a, b) => a.offset - b.offset).slice(-600)
  await putItem(ddb, tableName, { ...job, pk: `job#${id}`, readings, updatedAt: new Date().toISOString() })
  return true
}
