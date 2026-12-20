import { randomUUID } from 'node:crypto'
import {
  batchGetConsistent,
  createDynamoClient,
  deleteItem,
  getItemConsistent,
  putItem,
  updateItem,
} from './dynamo.js'
import { JobError } from './uploads.js'
import { buildSemanticRecipe } from './recipes.js'

const minute = 60_000
const ACTIVE_INDEX_PK = 'jobs#active'
const MAX_JOBS_INDEX = 100

function isConditionalFailure(error) {
  return error?.name === 'ConditionalCheckFailedException'
}

export function publicJob(job, includeTranscript = false) {
  return {
    id: job.id || job._id,
    status: job.status,
    language: job.language,
    createdAt: job.createdAt,
    duration: job.duration,
    error: job.error,
    ...(job.errorMessage ? { errorMessage: job.errorMessage } : {}),
    recipeId: job.recipeId,
    visibility: job.visibility || 'family',
    hasVideo: job.hasVideo !== false,
    hasAudio: job.hasAudio !== false,
    recipeTitle: job.userTitle || job.title || job.recipe?.title,
    canRetry:
      job.status === 'FAILED' &&
      !['INVALID_MEDIA', 'TOO_LONG', 'UPLOAD_MISMATCH', 'TRANSCRIPTION_FAILED', 'UPLOAD_EXPIRED'].includes(job.error),
    ...(includeTranscript && job.status === 'COMPLETED' && {
      transcript: job.transcript,
      readings: job.readings,
      events: job.events,
      revision: Number(job.revision ?? job.__v ?? 0),
      ...(job.recipe?.title && { recipe: job.recipe }),
    }),
  }
}

export function errorCode(error) {
  if (error instanceof JobError) return error.message
  if (error?.$metadata?.httpStatusCode === 403 || error.name === 'CredentialsProviderError') return 'AWS_ACCESS'
  if (error?.$metadata?.httpStatusCode === 404) return 'MISSING_OBJECT'
  return 'SERVICE_UNAVAILABLE'
}

function dedupPk(family, bucket, sha256, language) {
  return `dedup#${family}#${bucket}#${sha256}#${language}`
}

function familyIndexPk(family) {
  return `jobs#index#${family}`
}

function toIso(value) {
  if (!value) return undefined
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function toMs(value) {
  if (!value) return 0
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : 0
}

export function jobService(config, storage, worker, recipesClient = null, options = {}) {
  const tableName = config.recipeTable || 'andaaz-se-recipes'
  const ddb = options.docClient || createDynamoClient(config)
  const communityStore = options.communityStore || null

  async function mutateIndex(indexPk, fn) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await getItemConsistent(ddb, tableName, { pk: indexPk })
      const existing = Array.isArray(current?.ids) ? current.ids : []
      const rev = Number(current?.rev || 0)
      const nextIds = fn(existing).slice(0, MAX_JOBS_INDEX)
      try {
        await putItem(
          ddb,
          tableName,
          { pk: indexPk, ids: nextIds, rev: rev + 1, updatedAt: new Date().toISOString() },
          current ? '#rev = :rev' : 'attribute_not_exists(pk)',
          current ? { '#rev': 'rev' } : undefined,
          current ? { ':rev': rev } : undefined
        )
        return nextIds
      } catch (error) {
        if (!isConditionalFailure(error)) throw error
      }
    }
    return []
  }

  const addToActive = (id) => mutateIndex(ACTIVE_INDEX_PK, (ids) => [id, ...ids.filter((x) => x !== id)])
  const removeFromActive = (id) => mutateIndex(ACTIVE_INDEX_PK, (ids) => ids.filter((x) => x !== id))
  const addToFamilyIndex = (id) =>
    mutateIndex(familyIndexPk(config.family), (ids) => [id, ...ids.filter((x) => x !== id)])
  const removeFromFamilyIndex = (id) =>
    mutateIndex(familyIndexPk(config.family), (ids) => ids.filter((x) => x !== id))

  function normalizeJob(item) {
    if (!item) return null
    const id = item.id || item._id
    return {
      ...item,
      _id: id,
      id,
      revision: Number(item.revision ?? item.__v ?? 0),
    }
  }

  async function find(id) {
    if (!id) return null
    const item = await getItemConsistent(ddb, tableName, { pk: `job#${id}` })
    const job = normalizeJob(item)
    if (!job) return null
    if (job.family !== config.family || job.bucket !== config.bucket) return null
    return job
  }

  async function saveJobAtomic(job, expectedRevision) {
    const nextRevision = Number(expectedRevision ?? job.revision ?? 0) + 1
    const updated = {
      ...job,
      pk: `job#${job.id}`,
      _id: job.id,
      id: job.id,
      revision: nextRevision,
      updatedAt: new Date().toISOString(),
    }
    await putItem(
      ddb,
      tableName,
      updated,
      expectedRevision === undefined ? undefined : '#revision = :rev',
      expectedRevision === undefined ? undefined : { '#revision': 'revision' },
      expectedRevision === undefined ? undefined : { ':rev': Number(expectedRevision) }
    )
    return normalizeJob(updated)
  }

  async function acquireLease(job, ttlMs) {
    const nowIso = new Date().toISOString()
    const leaseUntil = new Date(Date.now() + ttlMs).toISOString()
    const expectedRev = Number(job.revision ?? 0)
    try {
      const updated = await updateItem(ddb, tableName, {
        Key: { pk: `job#${job.id}` },
        ConditionExpression:
          '#rev = :rev AND (attribute_not_exists(leaseUntil) OR leaseUntil <= :now)',
        UpdateExpression: 'SET leaseUntil = :lease, #rev = :nextRev, updatedAt = :now',
        ExpressionAttributeNames: { '#rev': 'revision' },
        ExpressionAttributeValues: {
          ':rev': expectedRev,
          ':nextRev': expectedRev + 1,
          ':now': nowIso,
          ':lease': leaseUntil,
        },
      })
      return { job: normalizeJob(updated), leaseUntil }
    } catch (error) {
      if (isConditionalFailure(error)) return null
      throw error
    }
  }

  async function releaseLease(jobId, leaseUntil) {
    await updateItem(ddb, tableName, {
      Key: { pk: `job#${jobId}` },
      ConditionExpression: 'leaseUntil = :lease',
      UpdateExpression: 'REMOVE leaseUntil',
      ExpressionAttributeValues: { ':lease': leaseUntil },
    }).catch(() => {})
  }

  async function reserve({ size, sha256, language, title, description, visibility, owner }, checkAccess) {
    const cleanTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : undefined
    const cleanDesc = typeof description === 'string' && description.trim() ? description.trim().slice(0, 400) : undefined
    const vis = visibility === 'public' ? 'public' : 'family'
    const dKey = dedupPk(config.family, config.bucket, sha256, language)

    // Reading an existing transcript should continue working during a cloud outage.
    const existingPtr = await getItemConsistent(ddb, tableName, { pk: dKey })
    const cached = existingPtr?.jobId ? await find(existingPtr.jobId) : null
    if (cached && (cached.status !== 'UPLOADING' || cached.confirmedAt)) {
      if (cached.size !== size) throw new JobError('UPLOAD_MISMATCH')
      const emptySpeech = !cached.transcript?.words?.length && !cached.transcript?.text?.trim()
      if (cached.status === 'COMPLETED' && emptySpeech && !cached.recipe?.title) {
        const nowIso = new Date().toISOString()
        const saved = await saveJobAtomic(
          { ...cached, status: 'EXTRACTING', startedAt: nowIso, nextRunAt: nowIso },
          cached.revision
        )
        await addToActive(saved.id)
        return { job: publicJob(saved) }
      }
      return { job: publicJob(cached) }
    }

    await checkAccess()

    let job = cached
    if (!job) {
      const id = randomUUID().replaceAll('-', '')
      const now = new Date().toISOString()
      try {
        await putItem(
          ddb,
          tableName,
          { pk: dKey, jobId: id, createdAt: now },
          'attribute_not_exists(pk)'
        )
        job = normalizeJob({
          pk: `job#${id}`,
          _id: id,
          id,
          recipeId: randomUUID(),
          family: config.family,
          bucket: config.bucket,
          sha256,
          language,
          size,
          status: 'UPLOADING',
          attempts: 0,
          submitted: false,
          revision: 0,
          visibility: vis,
          owner: typeof owner === 'string' && owner.trim() ? owner.trim().slice(0, 120) : config.family,
          ...(cleanTitle ? { userTitle: cleanTitle, title: cleanTitle } : {}),
          ...(cleanDesc ? { userDescription: cleanDesc, description: cleanDesc } : {}),
          createdAt: now,
          updatedAt: now,
        })
        await putItem(ddb, tableName, job, 'attribute_not_exists(pk)')
        await addToFamilyIndex(id)
      } catch (error) {
        if (!isConditionalFailure(error)) throw error
        const ptr = await getItemConsistent(ddb, tableName, { pk: dKey })
        job = ptr?.jobId ? await find(ptr.jobId) : null
      }
    }

    if (!job) throw new JobError('SERVICE_UNAVAILABLE', true)
    if (job.size !== size) throw new JobError('UPLOAD_MISMATCH')
    if (job.status !== 'UPLOADING' || job.confirmedAt) return { job: publicJob(job) }

    const upload = await storage.sign(job)
    const expiresAt = new Date(Date.now() + config.postSeconds * 1000).toISOString()
    job = await saveJobAtomic({ ...job, expiresAt }, job.revision)

    if (recipesClient?.isConfigured?.()) {
      await recipesClient.putUpload(job.id, {
        recipeId: job.recipeId || job.id,
        owner: job.owner || config.family,
        visibility: job.visibility || vis,
        ...(job.userTitle ? { title: job.userTitle } : {}),
        ...(job.userDescription ? { description: job.userDescription } : {}),
        expiresAt: Math.floor((Date.now() + 7 * 24 * 60 * 60 * 1000) / 1000),
      }).catch(() => {})
    }
    return { job: publicJob(job), upload }
  }

  async function confirm(job) {
    if (job.status === 'UPLOADING' && !job.confirmedAt) {
      if (!job.expiresAt) throw new JobError('UPLOAD_EXPIRED')
      const nowIso = new Date().toISOString()
      const saved = await saveJobAtomic(
        { ...job, confirmedAt: nowIso, nextRunAt: nowIso },
        job.revision
      )
      await addToActive(saved.id)
      return publicJob(saved)
    }
    return publicJob(job)
  }

  async function retry(job) {
    if (!publicJob(job).canRetry) throw new JobError('CANNOT_RETRY')
    const nowIso = new Date().toISOString()
    const saved = await saveJobAtomic(
      {
        ...job,
        status: job.failedStage,
        attempts: 0,
        error: undefined,
        nextRunAt: nowIso,
        ...(job.startedAt ? { startedAt: nowIso } : {}),
      },
      job.revision
    )
    await addToActive(saved.id)
    return publicJob(saved)
  }

  async function extractCaptions(job) {
    if (!['COMPLETED', 'EXTRACTING'].includes(job.status)) throw new JobError('JOB_ACTIVE')
    if (job.status !== 'EXTRACTING' && !job.recipe?.title) {
      const nowIso = new Date().toISOString()
      const saved = await saveJobAtomic(
        { ...job, status: 'EXTRACTING', attempts: 0, error: undefined, startedAt: nowIso, nextRunAt: nowIso },
        job.revision
      )
      await addToActive(saved.id)
      return publicJob(saved)
    }
    return publicJob(job)
  }

  async function infer(job, action, field) {
    if (job.status !== 'COMPLETED') throw new JobError('JOB_ACTIVE')
    if (job.hasVideo === false && action !== 'recipe') throw new JobError('INVALID_MEDIA')
    if (action === 'combined' && job.events?.length) return publicJob(job, true)
    if (field === 'recipe' && !job.transcript?.words?.length) throw new JobError('INVALID_TRANSCRIPT')
    if (field === 'recipe' ? (job.recipe?.ingredients?.length || job.recipe?.steps?.length) : job.events?.length) {
      return publicJob(job, true)
    }
    const leased = await acquireLease(job, 240000)
    if (!leased) throw new JobError('JOB_ACTIVE')
    const { job: locked, leaseUntil } = leased
    try {
      const result = await worker(action, locked)
      const mergedResult = action === 'combined' ? result : { [field]: result }
      if (action === 'combined' && mergedResult.recipe) {
        if (locked.userTitle) mergedResult.recipe.title = locked.userTitle
        if (locked.userDescription) mergedResult.recipe.description = locked.userDescription
      }
      const next = {
        ...locked,
        ...mergedResult,
        leaseUntil: undefined,
        lastError: undefined,
        lastErrorMessage: undefined,
        lastErrorAt: undefined,
      }
      const updated = await saveJobAtomic(next, locked.revision)
      if (action === 'combined' && recipesClient?.isConfigured?.()) {
        const semantic = buildSemanticRecipe(updated)
        await recipesClient.putRecipe(semantic.recipeId, semantic).catch(() => {})
      }
      return publicJob(updated, true)
    } catch (error) {
      if (isConditionalFailure(error)) throw new JobError('STALE_REVIEW')
      const code = errorCode(error)
      const detail = typeof error?.detail === 'string' && error.detail.trim() ? error.detail.trim().slice(0, 240) : undefined
      // Keep job.status === 'COMPLETED' so the verified transcript remains reusable on retry.
      await updateItem(ddb, tableName, {
        Key: { pk: `job#${locked.id}` },
        UpdateExpression: 'SET lastError = :err, lastErrorAt = :now' + (detail ? ', lastErrorMessage = :msg' : ''),
        ExpressionAttributeValues: {
          ':err': code,
          ':now': new Date().toISOString(),
          ...(detail ? { ':msg': detail } : {}),
        },
      }).catch(() => {})
      throw error
    } finally {
      await releaseLease(locked.id, leaseUntil)
    }
  }

  const translating = new Map()
  async function english(job) {
    if (job.status !== 'COMPLETED' || job.language !== 'hi-IN' || !job.transcript?.words?.length) {
      throw new JobError('INVALID_TRANSCRIPT')
    }
    if (job.english?.length) return { segments: job.english }
    if (!translating.has(job.id)) {
      const task = worker('english', job)
        .then(async (segments) => {
          const current = await find(job.id)
          if (!current || current.status !== 'COMPLETED') throw new JobError('JOB_NOT_FOUND')
          await saveJobAtomic({ ...current, english: segments }, current.revision)
          return { segments }
        })
        .finally(() => translating.delete(job.id))
      translating.set(job.id, task)
    }
    return translating.get(job.id)
  }

  const combined = (job) => infer(job, 'combined', 'recipe')
  const draft = (job) => infer(job, 'recipe', 'recipe')
  async function motion(job) {
    if (job.status !== 'COMPLETED') throw new JobError('JOB_ACTIVE')
    return worker('motion', job)
  }
  const visual = (job) => infer(job, 'visual', 'events')

  async function memory(job) {
    const ingredients = new Set((job.events || []).map((e) => e.ingredient?.trim().toLowerCase()).filter(Boolean))
    if (!ingredients.size) return []
    const recentJobs = await recent(true)
    return recentJobs
      .filter((other) => other.status === 'COMPLETED' && other.id !== job.id && Array.isArray(other.events))
      .flatMap((other) =>
        other.events
          .filter((e) => e.confirmed && ingredients.has(e.ingredient?.trim().toLowerCase()))
          .map((e) => ({
            title: other.recipe?.title,
            ingredient: e.ingredient,
            action: e.action,
            confirmed: e.confirmed,
          }))
      )
      .slice(0, 10)
  }

  async function review(job, body) {
    if (toMs(job.leaseUntil) > Date.now()) throw new JobError('JOB_ACTIVE')
    if (job.status !== 'COMPLETED' || body?.revision !== job.revision) throw new JobError('STALE_REVIEW')
    const clean = (text, limit) => {
      if (typeof text !== 'string' || !text.trim() || text.length > limit) throw new JobError('INVALID_REVIEW')
      return text.trim()
    }
    function lines(items) {
      if (!Array.isArray(items) || items.length > 100) throw new JobError('INVALID_REVIEW')
      return items.map((item) => {
        if (!Number.isFinite(item?.time) || item.time < 0 || item.time > job.duration) {
          throw new JobError('INVALID_REVIEW')
        }
        return { time: item.time, text: clean(item.text, 300) }
      })
    }
    const ingredients = lines(body.ingredients)
    const steps = lines(body.steps)
    if (!ingredients.length && !steps.length) throw new JobError('INVALID_REVIEW')
    const events = (job.events || []).map((event, i) => ({
      ...event,
      ...(body.confirmations?.[i] ? { confirmed: clean(body.confirmations[i], 100) } : { confirmed: undefined }),
    }))
    const updated = await saveJobAtomic(
      {
        ...job,
        recipe: {
          title: clean(body.title, 100),
          ingredients,
          steps,
          source: 'Family recipe',
          note: 'Edited by your family. Visual estimates are shown separately.',
        },
        events,
      },
      job.revision
    )
    return publicJob(updated, true)
  }

  async function remove(job) {
    if (toMs(job.leaseUntil) > Date.now()) throw new JobError('JOB_ACTIVE')
    if (
      ['TRANSCRIBING', 'EXTRACTING', 'UPLOADED'].includes(job.status) ||
      (job.status === 'UPLOADING' && job.confirmedAt)
    ) {
      throw new JobError('JOB_ACTIVE')
    }
    let current = await saveJobAtomic(
      {
        ...job,
        status: 'DELETING',
        events: undefined,
        readings: undefined,
        english: undefined,
        transcript: undefined,
        recipe: undefined,
      },
      job.revision
    )
    await removeFromActive(current.id)
    if (communityStore) {
      await communityStore.deletePostsByJob(current.id).catch(() => {})
    }
    await storage.remove(current)
    if (current.submitted) {
      await worker('delete', current)
      current = await saveJobAtomic(
        { ...current, submitted: false, startedAt: undefined },
        current.revision
      )
    }
    if (recipesClient?.isConfigured?.()) {
      await recipesClient.deleteUpload(current.id).catch(() => {})
      if (current.recipeId) await recipesClient.deleteRecipe(current.recipeId).catch(() => {})
    }
    if (current.sha256 && current.language) {
      await deleteItem(ddb, tableName, {
        pk: dedupPk(current.family, current.bucket, current.sha256, current.language),
      }).catch(() => {})
    }
    await removeFromFamilyIndex(current.id)
    await deleteItem(ddb, tableName, { pk: `job#${current.id}` })
  }

  async function processOne() {
    const active = await getItemConsistent(ddb, tableName, { pk: ACTIVE_INDEX_PK })
    const ids = Array.isArray(active?.ids) ? active.ids : []
    if (!ids.length) return
    const docs = await batchGetConsistent(
      ddb,
      tableName,
      ids.map((id) => ({ pk: `job#${id}` }))
    )
    const now = Date.now()
    const due = docs
      .map(normalizeJob)
      .filter(
        (j) =>
          j &&
          j.family === config.family &&
          j.bucket === config.bucket &&
          ['UPLOADING', 'UPLOADED', 'TRANSCRIBING', 'EXTRACTING'].includes(j.status) &&
          toMs(j.nextRunAt) <= now &&
          toMs(j.leaseUntil) <= now
      )
      .sort((a, b) => toMs(a.nextRunAt) - toMs(b.nextRunAt))[0]
    if (!due) return

    const leased = await acquireLease(due, 120000)
    if (!leased) return
    let job = leased.job

    try {
      if (job.status === 'UPLOADING') {
        const media = await storage.verify(job)
        job.duration = typeof media === 'number' ? media : media.duration
        job.hasVideo = media.hasVideo !== false
        job.hasAudio = typeof media === 'number' ? true : Boolean(media.hasAudio)
        job.status = 'UPLOADED'
        job.nextRunAt = new Date().toISOString()
      } else {
        if (job.startedAt && Date.now() - toMs(job.startedAt) > 30 * minute) {
          throw new JobError('TRANSCRIPTION_TIMEOUT')
        }
        job.startedAt ??= new Date().toISOString()
        if (job.status === 'EXTRACTING' || job.hasAudio === false) {
          const result = await worker('captions', job)
          if (result.status === 'FAILED') throw new JobError('TRANSCRIPTION_FAILED')
          if (result.status === 'COMPLETED') {
            job.recipe = result.recipe
            job.transcript ??= { text: '', words: [] }
            job.status = 'COMPLETED'
            job.nextRunAt = undefined
          } else {
            job.status = 'EXTRACTING'
            job.nextRunAt = new Date(Date.now() + Math.min(config.pollMs, 3000)).toISOString()
          }
        } else {
          const result = await worker(job.submitted ? 'poll' : 'start', job)
          job.submitted = true
          if (result.status === 'FAILED') throw new JobError('TRANSCRIPTION_FAILED')
          if (result.status === 'COMPLETED') {
            job.transcript = result.transcript
            const hasSpeech = Boolean(result.transcript?.words?.length || result.transcript?.text?.trim())
            if (hasSpeech || job.hasVideo === false) {
              job.status = 'COMPLETED'
              job.nextRunAt = undefined
            } else {
              job.status = 'EXTRACTING'
              job.nextRunAt = new Date().toISOString()
            }
          } else {
            job.status = 'TRANSCRIBING'
            job.nextRunAt = new Date(Date.now() + config.pollMs).toISOString()
          }
        }
      }
      job.attempts = 0
    } catch (error) {
      const code = errorCode(error)
      job.attempts = Number(job.attempts || 0) + 1
      if ((error.retryable || code === 'SERVICE_UNAVAILABLE') && job.attempts < 3) {
        job.nextRunAt = new Date(Date.now() + 2000 * 2 ** job.attempts).toISOString()
      } else {
        job.failedStage = job.status
        job.error = code
        if (typeof error?.detail === 'string' && error.detail.trim()) {
          job.errorMessage = error.detail.trim().slice(0, 240)
        }
        job.status = 'FAILED'
        job.nextRunAt = undefined
      }
    }

    job.leaseUntil = undefined
    const saved = await saveJobAtomic(job, job.revision)
    if (!['UPLOADING', 'UPLOADED', 'TRANSCRIBING', 'EXTRACTING'].includes(saved.status)) {
      await removeFromActive(saved.id)
    }
    if (config.production) {
      console.log(JSON.stringify({ stage: saved.status, attempts: saved.attempts, error: saved.error }))
    }
  }

  async function recent(includeFull = false) {
    const index = await getItemConsistent(ddb, tableName, { pk: familyIndexPk(config.family) })
    const ids = Array.isArray(index?.ids) ? index.ids.slice(0, 20) : []
    if (!ids.length) return []
    const items = await batchGetConsistent(
      ddb,
      tableName,
      ids.map((id) => ({ pk: `job#${id}` }))
    )
    const byId = new Map(items.map((item) => [item.id || item._id, normalizeJob(item)]))
    return ids
      .map((id) => byId.get(id))
      .filter((j) => j && j.family === config.family && j.bucket === config.bucket)
      .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt))
      .map((j) => (includeFull ? j : j))
  }

  async function updateJobFields(job, patch) {
    return saveJobAtomic({ ...job, ...patch }, job.revision)
  }

  function run() {
    let stopped = false
    let timer
    async function tick() {
      try {
        await processOne()
      } catch (err) {
        console.error('Job runner could not persist progress. Check DynamoDB:', err?.name || err?.message)
      }
      if (!stopped) timer = setTimeout(tick, 1500)
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }

  return {
    find,
    reserve,
    confirm,
    retry,
    extractCaptions,
    draft,
    english,
    combined,
    visual,
    motion,
    review,
    memory,
    remove,
    run,
    processOne,
    recent,
    updateJobFields,
  }
}
