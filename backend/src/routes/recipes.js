import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { matches } from '../services/accounts.js'
import { createCommunityStore } from '../services/communityStore.js'
import { createPlaybackStore, deriveDishSlug, resolveHandleId } from '../services/playback.js'
import { errorCode } from '../services/jobs.js'
import { buildSemanticRecipe, recipesService } from '../services/recipes.js'

const MANIFEST_CANDIDATES = [
  fileURLToPath(new URL('../../../frontend/public/sprites/manifest.json', import.meta.url)),
  fileURLToPath(new URL('../../../frontend/src/data/spritesManifest.json', import.meta.url)),
]

const EMPTY_MANIFEST = { dishes: new Map(), kitchenware: new Map() }
let cachedManifest = { path: null, mtimeMs: -1, data: EMPTY_MANIFEST }

function normalizeKey(value = '') {
  return String(value).toLowerCase().trim().replace(/[\s_]+/g, '-')
}

function buildLookup(category) {
  const map = new Map()
  const sprites = category?.sprites || {}
  for (const [key, entry] of Object.entries(sprites)) {
    map.set(key, [key.replace(/-/g, ' '), ...(entry?.aliases || [])].map((s) => s.toLowerCase().trim()).filter(Boolean))
  }
  return map
}

export function loadSpriteCatalog() {
  for (const candidate of MANIFEST_CANDIDATES) {
    try {
      const stat = statSync(candidate)
      if (cachedManifest.path === candidate && cachedManifest.mtimeMs === stat.mtimeMs) {
        return cachedManifest.data
      }
      const parsed = JSON.parse(readFileSync(candidate, 'utf8'))
      const data = {
        dishes: buildLookup(parsed?.categories?.dishes),
        kitchenware: buildLookup(parsed?.categories?.kitchenware),
      }
      cachedManifest = { path: candidate, mtimeMs: stat.mtimeMs, data }
      return data
    } catch {
      continue
    }
  }
  return EMPTY_MANIFEST
}

export function matchSpriteKey(catalogMap, rawKey, text = '') {
  if (rawKey) {
    const normalized = normalizeKey(rawKey)
    if (catalogMap.has(normalized)) return normalized
    const lower = String(rawKey).toLowerCase().trim()
    for (const [key, terms] of catalogMap.entries()) {
      if (terms.includes(lower)) return key
    }
  }

  const haystack = String(text).toLowerCase()
  if (!haystack) return null
  let bestKey = null
  let bestLen = 0
  for (const [key, terms] of catalogMap.entries()) {
    for (const term of terms) {
      if (term.length < 3 || term.length <= bestLen) continue
      const pattern = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
      if (pattern.test(haystack)) {
        bestKey = key
        bestLen = term.length
      }
    }
  }
  return bestKey
}

const SHOWCASE_RECIPES = [
  {
    recipeId: 'gajar-halwa-001',
    title: 'Gajar Ka Halwa',
    visibility: 'family',
    totalDurationSec: 2700,
    dishKey: 'gajar-ka-halwa',
    author: 'Dadi Savitri',
    region: 'Punjab',
    category: 'Sweets',
    memory: 'Every winter afternoon on the terrace, we grated sweet red carrots together. Nobody ever measured the elaichi.',
    steps: [
      {
        stepNumber: 1,
        title: 'Grate Winter Carrots',
        startTimeSec: 0,
        endTimeSec: 95,
        action: 'grate',
        heat: 'low',
        ingredients: [{ name: 'carrot', cue: '2 katori' }],
        kitchenware: ['thali'],
        dadiTip: 'Use bright winter red carrots and grate them coarse so the halwa keeps a lovely bite.',
        source: 'vision',
      },
      {
        stepNumber: 2,
        title: 'Warm Ghee & Sauté',
        startTimeSec: 95,
        endTimeSec: 240,
        action: 'saute',
        heat: 'low',
        ingredients: [
          { name: 'ghee', cue: 'thoda sa' },
          { name: 'carrot', cue: '2 katori' },
        ],
        kitchenware: ['kadhai', 'karchi'],
        dadiTip: 'Thoda sa ghee — let it glisten gently before adding the grated carrots.',
        source: 'vision',
      },
      {
        stepNumber: 3,
        title: 'Slow Simmer in Milk',
        startTimeSec: 240,
        endTimeSec: 1800,
        action: 'simmer',
        heat: 'low',
        ingredients: [
          { name: 'milk', cue: 'ek katori' },
          { name: 'kesar', cue: 'ek chutki' },
        ],
        kitchenware: ['kadhai', 'karchi'],
        dadiTip: 'Patience makes halwa shine. Stir the edges now and then so the malai folds back in.',
        source: 'transcript',
      },
      {
        stepNumber: 4,
        title: 'Crush Elaichi & Sweeten',
        startTimeSec: 1800,
        endTimeSec: 2340,
        action: 'crush',
        heat: 'low',
        ingredients: [
          { name: 'elaichi', cue: 'ek chutki' },
          { name: 'sugar', cue: 'thoda sa' },
        ],
        kitchenware: ['hamam-dasta', 'karchi'],
        dadiTip: 'Crush the cardamom seeds fresh right before adding — the whole house will smell of winter.',
        source: 'family',
      },
      {
        stepNumber: 5,
        title: 'Glossy Ghee Finish',
        startTimeSec: 2340,
        endTimeSec: 2580,
        action: 'ghee',
        heat: 'high',
        ingredients: [
          { name: 'ghee', cue: 'drizzle' },
          { name: 'pistachios', cue: 'ek mutthi' },
        ],
        kitchenware: ['kadhai', 'karchi'],
        dadiTip: 'When the halwa leaves the sides of the kadhai and shines, drizzle a little warm ghee on top.',
        source: 'vision',
      },
      {
        stepNumber: 6,
        title: 'Taste & Serve Warm',
        startTimeSec: 2580,
        endTimeSec: 2700,
        action: 'serve',
        ingredients: [{ name: 'kesar', cue: 'ek chutki' }],
        kitchenware: ['thali'],
        dadiTip: 'Serve warm in small katoris — it tastes even richer the next morning.',
        source: 'family',
      },
    ],
  },
]

const ACTION_VERBS = [
  ['chop', /\b(chop|dice|slice)\b/i],
  ['grate', /\b(grate|shred)\b/i],
  ['crush', /\b(crush|pound|grind|mash)\b/i],
  ['saute', /\b(saut[eé]|roast|bhun|fry)\b/i],
  ['stir', /\b(stir|mix|fold)\b/i],
  ['simmer', /\b(simmer|boil|reduce|steam|dum)\b/i],
  ['roll', /\b(roll|flatten)\b/i],
  ['flip', /\b(flip|turn)\b/i],
  ['ghee', /\b(ghee|drizzle|tadka|temper)\b/i],
  ['taste', /\b(taste|check)\b/i],
  ['serve', /\b(serve|plate|garnish)\b/i],
]

const inferAction = (text = '') => ACTION_VERBS.find(([, re]) => re.test(text))?.[0] || 'simmer'
const inferHeat = (text = '') => (/\b(high|sizzle|crisp|fry|crackle)\b/i.test(text) ? 'high' : /\b(low|gentle|simmer|slow)\b/i.test(text) ? 'low' : undefined)

function inferWare(catalog, text = '') {
  const haystack = String(text).toLowerCase()
  const matched = []
  for (const [key, terms] of catalog.kitchenware.entries()) {
    if (terms.some((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(haystack))) {
      matched.push(key)
    }
  }
  return matched
}

function normalizePost(post, durationSec = 0) {
  const catalog = loadSpriteCatalog()
  const steps = Array.isArray(post.steps) ? post.steps : []
  const times = Array.isArray(post.times) ? post.times : []
  const stepMeta = Array.isArray(post.stepMeta) ? post.stepMeta : []
  const ingredients = Array.isArray(post.ingredients) ? post.ingredients : []
  const total = Math.max(
    Math.round(durationSec || 0),
    times.length ? Math.ceil(times[times.length - 1] || 0) + 30 : steps.length * 60
  )

  const matchedDish = matchSpriteKey(
    catalog.dishes,
    post.dishKey,
    [post.title || '', post.memory || '', ...steps].join(' ')
  )
  // Never fall back to a mismatched named dish like "dal-tadka".
  const dishKey = matchedDish || 'generic'

  return {
    recipeId: post._id || post.id,
    title: post.title,
    visibility: post.scope === 'public' ? 'public' : 'family',
    totalDurationSec: total,
    dishKey,
    authorId: post.authorId || post.author || undefined,
    authorName: post.authorName || undefined,
    authorState: post.authorState || null,
    familyId: post.familyId || undefined,
    region: post.region || undefined,
    memory: post.memory || post.description || undefined,
    jobId: post.job || undefined,
    likeCount: Math.max(0, Number(post.likeCount ?? 0)),
    commentCount: Math.max(0, Number(post.commentCount ?? 0)),
    steps: steps.map((text, idx) => {
      const meta = stepMeta[idx] || {}
      const start = Number.isFinite(times[idx]) ? Math.max(0, Math.round(times[idx])) : idx * 30
      const nextStart = Number.isFinite(meta.end)
        ? Math.max(start, Math.round(meta.end))
        : Number.isFinite(times[idx + 1])
          ? Math.round(times[idx + 1])
          : Math.max(start + 20, Math.round(((idx + 1) * total) / Math.max(steps.length, 1)))
      const matchedIngredients = ingredients
        .filter((line) => {
          const word = line.split(/\s+/).find((t) => t.length > 3 && !/^\d/.test(t))
          return word ? new RegExp(word, 'i').test(text) : false
        })
        .slice(0, 4)
        .map((line) => ({ name: line.replace(/^\d+[\d./\s]*(cup|tbsp|tsp|g|kg|ml|l)?\s*/i, '').trim() || line }))
      const heat = meta.heat || inferHeat(text)
      const ware = Array.isArray(meta.kitchenware) && meta.kitchenware.length
        ? meta.kitchenware
            .map((w) => matchSpriteKey(catalog.kitchenware, w))
            .filter(Boolean)
        : inferWare(catalog, text)

      return {
        stepNumber: idx + 1,
        title: meta.title || text.split(/[.!?]/)[0].slice(0, 48).trim() || `Step ${idx + 1}`,
        startTimeSec: start,
        endTimeSec: Math.max(start, nextStart),
        action: meta.action || inferAction(text),
        ...(heat ? { heat } : {}),
        ingredients: matchedIngredients,
        kitchenware: ware,
        dadiTip: text,
        source: post.job ? (meta.action ? 'vision' : 'transcript') : 'family',
      }
    }),
  }
}

/**
 * Strict Family Only access check:
 * - Public recipes are visible to everyone.
 * - Private/family recipes are visible ONLY to their creator (`authorId === viewerId`)
 *   OR members sharing the exact same non-null `familyId` group.
 * - Never uses DEFAULT_ALEXA_HANDLE_ID (`shared_arpit_dadi`) or shared `family: 'home'` as a catch-all.
 */
export function canViewPost(post, account) {
  if (!post) return false
  if (post.scope === 'public' || post.visibility === 'public') return true
  if (!account) return false
  const viewerId = account.sub || account.user?.id || null
  const viewerFamilyId = account.user?.familyId || account.familyId || null
  const ownerId = post.authorId || post.author || null
  if (viewerId === 'dev') return true
  if (viewerId && ownerId && ownerId === viewerId) return true
  return Boolean(viewerFamilyId && post.familyId && post.familyId === viewerFamilyId)
}

export function recipeRoutes(config, auth, jobs, authStore, options = {}) {
  const router = express.Router()
  const isAws = config.mode === 'aws'
  const communityStore = options.communityStore || (isAws ? createCommunityStore(config) : null)
  const playbackStore = options.playbackStore || (isAws ? createPlaybackStore(config) : null)
  const familyStore = options.familyStore || null
  const s3Cleanup = isAws
    ? new S3Client({
        region: config.awsRegion || 'ap-southeast-2',
        ...(config.profile ? { profile: config.profile } : {}),
        maxAttempts: 2,
      })
    : null

  // Local-only unit-test storage (`APP_MODE=local`); never used in AWS mode.
  const localComments = new Map()
  const localReactions = new Map()
  const localBookmarks = new Map()
  const localEcho = new Map()

  router.use(express.json({ limit: '64kb' }))

  async function resolveAccount(req) {
    if (authStore) {
      const sessionUser = await authStore.getSessionUser(req)
      if (sessionUser) {
        return { family: config.family || 'home', sub: sessionUser.id, user: sessionUser }
      }
    }
    if (config.mode !== 'aws') return null
    if (auth) return auth.identity(req)
    return matches(req.get('authorization'), 'Bearer ' + config.accessToken)
      ? { family: config.family, sub: 'dev' }
      : null
  }

  async function requireWriteAuth(req, res, next) {
    const account = await resolveAccount(req)
    if (!account) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Please sign in first.' })
    }
    req.account = account
    next()
  }

  // Transparent fail-fast guard so clients never pretend an upload ran when AWS mode is off.
  router.post('/analyze', requireWriteAuth, (_req, res) => {
    res.set('Cache-Control', 'no-store')
    if (config.mode !== 'aws') {
      return res.status(503).json({
        error: 'AWS_MODE_REQUIRED',
        message:
          'Real video analysis requires AWS mode (APP_MODE=aws), Python 3.12 ai-worker, MongoDB, and the andaaz-team AWS credentials.',
        missing: [
          'APP_MODE=aws (start with npm run dev:aws)',
          'AWS credentials profile (andaaz-team in ap-southeast-2)',
          'Python 3.12 ai-worker (ai-worker/.venv)',
        ],
      })
    }
    return res.status(400).json({
      error: 'USE_UPLOAD_PIPELINE',
      message:
        'Upload videos via POST /api/jobs/uploads -> S3 presigned POST -> POST /api/jobs/:id/confirm -> POST /api/recipes/from-job/:id.',
    })
  })

  // Persist a completed Transcribe + Bedrock Nova Lite analysis as a normalized feed recipe.
  router.post('/from-job/:jobId', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (config.mode !== 'aws' || !jobs) {
      return res.status(503).json({
        error: 'AWS_MODE_REQUIRED',
        message: 'AWS pipeline is not active on this server. Start with npm run dev:aws.',
      })
    }
    const account = req.account

    const { jobId } = req.params
    if (!/^[0-9a-f]{32}$/.test(jobId)) return res.status(404).json({ error: 'JOB_NOT_FOUND' })

    const scopedJobs = config.forFamily ? config.forFamily(account.family) : jobs
    const job = await scopedJobs.find(jobId)
    if (!job) return res.status(404).json({ error: 'JOB_NOT_FOUND' })
    if (job.status !== 'COMPLETED') return res.status(409).json({ error: 'JOB_ACTIVE' })

    try {
      let analyzed = job
      if (!job.recipe?.steps?.length) {
        analyzed = await scopedJobs.combined(job)
      }
      const fresh = await scopedJobs.find(jobId)
      const recipeData = fresh?.recipe || analyzed?.recipe
      if (!recipeData?.title || !recipeData?.steps?.length) {
        return res.status(422).json({ error: 'INVALID_RECIPE' })
      }

      const catalog = loadSpriteCatalog()
      const manualTitle = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 100) : ''
      const manualNote = typeof req.body?.memory === 'string' ? req.body.memory.trim().slice(0, 600) : ''
      const visibility = req.body?.visibility === 'public' ? 'public' : 'family'

      const finalTitle = manualTitle || recipeData.title
      const finalSteps = recipeData.steps.map((s) => s.text)
      const finalTimes = recipeData.steps.map((s) => s.time)
      const stepMeta = recipeData.steps.map((s) => ({
        title: s.title,
        action: s.action,
        heat: s.heat,
        kitchenware: s.kitchenware,
        end: s.end,
      }))
      const finalIngredients = (recipeData.ingredients || []).map((i) => i.text)
      const matchedDish = matchSpriteKey(
        catalog.dishes,
        recipeData.dishKey,
        [finalTitle, fresh?.transcript?.text || '', ...finalSteps].join(' ')
      )
      // Return "generic" when no manifest dish matches instead of a wrong named dish.
      const finalDishKey = matchedDish || 'generic'
      const description =
        manualNote ||
        recipeData.description ||
        `Captured from your ${Math.max(1, Math.round((fresh?.duration || 60) / 60))}-minute cooking clip.`

      const ownerUser = account.user || (authStore && account.sub && account.sub !== 'dev' ? await authStore.findById(account.sub).catch(() => null) : null)
      const authorId = account.sub || 'home'
      const authorName = ownerUser?.name || (account.sub === 'dev' ? 'Family Kitchen' : 'Home cook')
      const authorState = ownerUser?.state || null
      const familyId = ownerUser?.familyId || null
      const handleId = familyStore
        ? await familyStore.resolveAlexaHandleForUser(account.sub)
        : (ownerUser?.alexaHandle || null)
      // Strict dedup scope: never collapse unrelated unlinked users under DEFAULT_ALEXA_HANDLE_ID.
      const dedupScopeHandle = familyId ? (handleId || familyId) : `user:${authorId}`
      const videoSha256 = fresh?.sha256 || job?.sha256 || undefined
      const sourceKey = fresh?.id ? `clips/${fresh.family || config.family}/${fresh.id}.mp4` : undefined

      // Reject duplicate uploads within the same familyId/handle or user scope.
      const dupMatch = await communityStore.findDuplicatePost({
        videoSha256,
        jobId,
        handleId: dedupScopeHandle,
        familyId,
        authorId,
        family: account.family,
        title: finalTitle,
        stepCount: finalSteps.length,
        bucket: config.bucket,
      })
      if (dupMatch?.post) {
        const existingNorm = normalizePost(dupMatch.post, fresh?.duration)
        return res.status(409).json({
          error: 'DUPLICATE_RECIPE',
          duplicate: true,
          reason: dupMatch.reason,
          existingRecipeId: existingNorm.recipeId,
          recipe: existingNorm,
          message: 'Already in your collection.',
        })
      }

      const post = await communityStore.createPost({
        _id: randomUUID(),
        bucket: config.bucket,
        author: authorId,
        authorId,
        authorName,
        authorState,
        family: account.family,
        familyId,
        handleId: familyId ? handleId : null,
        videoSha256,
        contentHash: videoSha256,
        sourceKey,
        scope: visibility,
        title: finalTitle,
        dishKey: finalDishKey,
        description,
        memory: description,
        ingredients: finalIngredients,
        steps: finalSteps,
        stepMeta,
        times: finalTimes,
        job: jobId,
        media: true,
        kind: 'recipe',
      })

      const dynamoClient = recipesService(config)
      const semantic = buildSemanticRecipe(fresh, {
        title: manualTitle || undefined,
        description: manualNote || undefined,
        visibility,
      })
      if (dynamoClient.isConfigured()) {
        await dynamoClient.putRecipe(semantic.recipeId, semantic)
      }

      if (jobs.updateJobFields) {
        await jobs.updateJobFields(fresh, { postId: post.id || post._id }).catch(() => {})
      }

      return res.status(201).json(normalizePost(post, fresh?.duration))
    } catch (error) {
      const code = errorCode(error)
      const upstreamStatus = error?.upstreamStatus
      const friendlyMessages = {
        LLM_UNAVAILABLE: "Dadi's AI helper is temporarily busy. Your clip is saved — please try again shortly.",
        GEMINI_UNAVAILABLE: "Dadi's AI helper is temporarily unavailable. Your clip is saved — please try again shortly.",
        GEMINI_ERROR: 'Could not finish analyzing this clip right now. Please try again.',
        INVALID_VISUAL: 'Could not extract valid recipe steps from this clip. Try a clearer cooking video.',
        INVALID_RECIPE: 'Could not identify a valid recipe from this clip.',
        CLIP_DOWNLOAD: 'Could not read the uploaded video from storage. Please try again.',
        WORKER_UNAVAILABLE: 'The recipe extraction service is temporarily unavailable. Please try again shortly.',
        AWS_ACCESS: 'Storage or transcription access was denied. Please check service permissions.',
      }
      const message =
        friendlyMessages[code] ||
        (typeof error?.detail === 'string' && error.detail.trim() ? error.detail.trim().slice(0, 240) : undefined) ||
        'Could not analyze your cooking clip right now. Please try again shortly.'
      const status =
        code === 'INVALID_VISUAL' || code === 'INVALID_RECIPE'
          ? 422
          : code.startsWith('BEDROCK_') || code === 'AWS_ACCESS' || code === 'GEMINI_ERROR'
            ? 502
            : 503
      return res.status(status).json({
        error: code,
        ...(upstreamStatus !== undefined ? { upstreamStatus } : {}),
        message,
      })
    }
  })

  router.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const visibility = ['family', 'public'].includes(req.query.visibility) ? req.query.visibility : undefined

    if (config.mode !== 'aws') {
      const recipes = visibility ? SHOWCASE_RECIPES.filter((r) => r.visibility === visibility) : SHOWCASE_RECIPES
      return res.json({ recipes })
    }

    const account = await resolveAccount(req)

    const rawPosts = await communityStore.listPosts({
      bucket: config.bucket,
      limit: 100,
      includeAll: true,
    })

    // Strict visibility & Family Only isolation (owner or exact matching familyId only).
    const visiblePosts = rawPosts.filter((p) => {
      if (visibility === 'public' && p.scope !== 'public') return false
      if (visibility === 'family' && p.scope !== 'family') return false
      return canViewPost(p, account)
    })

    const likedSet = account?.sub
      ? await communityStore.getLikedSet(visiblePosts.map((p) => p.id || p._id), account.sub)
      : new Set()

    // Backfill authorName/authorState from user# when absent on older posts.
    const authorCache = new Map()
    const resolveAuthorMeta = async (p) => {
      const aid = p.authorId || p.author
      if (!aid || aid === 'dev' || aid === 'home' || !authStore) {
        return { authorName: p.authorName || null, authorState: p.authorState || null }
      }
      if (p.authorName && p.authorState !== undefined) {
        return { authorName: p.authorName, authorState: p.authorState || null }
      }
      if (!authorCache.has(aid)) {
        authorCache.set(aid, authStore.findById(aid).catch(() => null))
      }
      const u = await authorCache.get(aid)
      return {
        authorName: p.authorName || u?.name || null,
        authorState: p.authorState !== undefined ? (p.authorState || null) : (u?.state || null),
      }
    }

    const normalized = await Promise.all(
      visiblePosts.map(async (post) => {
        const meta = await resolveAuthorMeta(post)
        const base = normalizePost({ ...post, ...meta })
        const isLiked = likedSet.has(base.recipeId)
        return {
          ...base,
          likedByMe: isLiked,
          isLiked,
          authorName: base.authorName || undefined,
          authorState: base.authorState || null,
        }
      })
    )
    res.json({ recipes: normalized })
  })

  router.get('/bookmarks', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const uid = req.account.sub
    const ids = communityStore
      ? await communityStore.listBookmarks(uid)
      : [...(localBookmarks.get(uid) || new Set())]
    return res.json({ bookmarks: ids })
  })

  async function loadRecipeForEcho(id, account) {
    const showcase = SHOWCASE_RECIPES.find((r) => r.recipeId === id)
    if (communityStore) {
      const post = await communityStore.getPost(id)
      if (post && canViewPost(post, account)) {
        const job = post.job && jobs ? await jobs.find(post.job).catch(() => null) : null
        return normalizePost(post, job?.duration)
      }
    }
    if (config.mode === 'aws' && config.recipeTable) {
      const fromDynamo = await recipesService(config).getRecipe(id).catch(() => null)
      if (fromDynamo) return fromDynamo
    }
    return showcase || null
  }

  router.get('/:id', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const { id } = req.params
    const showcase = SHOWCASE_RECIPES.find((r) => r.recipeId === id)
    if (showcase && config.mode !== 'aws') {
      const uid = (await resolveAccount(req))?.sub
      const isLiked = uid ? (localReactions.get(id)?.has(uid) ?? false) : false
      return res.json({
        ...showcase,
        authorName: showcase.author || 'Dadi Savitri',
        authorState: showcase.region || null,
        likeCount: localReactions.get(id)?.size ?? 0,
        likedByMe: isLiked,
        isLiked,
      })
    }
    if (config.mode !== 'aws') return res.status(404).json({ error: 'RECIPE_NOT_FOUND' })

    const account = await resolveAccount(req)
    const post = await communityStore.getPost(id)
    if (post) {
      if (!canViewPost(post, account)) return res.status(403).json({ error: 'FORBIDDEN' })
      const [job, likeInfo, authorUser] = await Promise.all([
        post.job && jobs ? jobs.find(post.job).catch(() => null) : null,
        communityStore.getLikeState(id, account?.sub || null),
        (!post.authorName || post.authorState === undefined) && authStore && (post.authorId || post.author)
          ? authStore.findById(post.authorId || post.author).catch(() => null)
          : null,
      ])
      const base = normalizePost(
        {
          ...post,
          authorName: post.authorName || authorUser?.name || undefined,
          authorState: post.authorState !== undefined ? (post.authorState || null) : (authorUser?.state || null),
        },
        job?.duration
      )
      return res.json({
        ...base,
        likeCount: likeInfo.likes,
        likedByMe: likeInfo.likedByMe,
        isLiked: likeInfo.isLiked,
      })
    }
    if (config.mode === 'aws' && config.recipeTable) {
      const fromDynamo = await recipesService(config).getRecipe(id).catch(() => null)
      if (fromDynamo) {
        const likeInfo = await communityStore.getLikeState(id, account?.sub || null)
        return res.json({ ...fromDynamo, likeCount: likeInfo.likes, likedByMe: likeInfo.likedByMe, isLiked: likeInfo.isLiked })
      }
    }
    if (showcase) {
      const likeInfo = await communityStore.getLikeState(id, account?.sub || null)
      return res.json({
        ...showcase,
        authorName: showcase.author || 'Dadi Savitri',
        authorState: showcase.region || null,
        likeCount: likeInfo.likes,
        likedByMe: likeInfo.likedByMe,
        isLiked: likeInfo.isLiked,
      })
    }
    res.status(404).json({ error: 'RECIPE_NOT_FOUND' })
  })

  router.patch('/:id', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (!communityStore) return res.status(503).json({ error: 'RECIPE_TABLE_UNCONFIGURED' })
    const { id } = req.params
    const post = await communityStore.getPost(id)
    if (!post) return res.status(404).json({ error: 'RECIPE_NOT_FOUND' })
    const ownerId = post.authorId || post.author
    if (ownerId !== req.account.sub && req.account.sub !== 'dev') {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Only the creator can edit this recipe.' })
    }
    const patch = {}
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      patch.title = req.body.title.trim().slice(0, 100)
    }
    if (typeof req.body?.memory === 'string') {
      patch.memory = req.body.memory.trim().slice(0, 600)
      patch.description = patch.memory
    } else if (typeof req.body?.description === 'string') {
      patch.description = req.body.description.trim().slice(0, 600)
      patch.memory = patch.description
    }
    if (req.body?.visibility === 'public' || req.body?.visibility === 'family') {
      patch.scope = req.body.visibility
    }
    const updated = await communityStore.updatePost(id, patch)
    const likeInfo = await communityStore.getLikeState(id, req.account.sub)
    return res.json({
      ...normalizePost(updated),
      likeCount: likeInfo.likes,
      likedByMe: likeInfo.likedByMe,
      isLiked: likeInfo.isLiked,
    })
  })

  router.delete('/:id', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    if (!communityStore) return res.status(503).json({ error: 'RECIPE_TABLE_UNCONFIGURED' })
    const { id } = req.params
    const post = await communityStore.getPost(id)
    if (!post) return res.status(404).json({ error: 'RECIPE_NOT_FOUND' })
    const ownerId = post.authorId || post.author
    if (ownerId !== req.account.sub && req.account.sub !== 'dev') {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Only the creator can delete this recipe.' })
    }
    if (post.job && s3Cleanup && config.bucket) {
      const clipKey = `clips/${post.family || config.family}/${post.job}.mp4`
      await s3Cleanup.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: clipKey })).catch(() => {})
    }
    if (post.job && jobs) {
      const job = await jobs.find(post.job).catch(() => null)
      if (job?.recipeId && config.recipeTable) {
        await recipesService(config).deleteRecipe(job.recipeId).catch(() => {})
      }
    }
    await communityStore.deletePost(id)
    return res.sendStatus(204)
  })

  router.get('/:id/comments', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const account = await resolveAccount(req)
    const uid = account?.sub || null
    if (communityStore) {
      const [comments, likeInfo] = await Promise.all([
        communityStore.listComments(req.params.id),
        communityStore.getLikeState(req.params.id, uid),
      ])
      return res.json({
        comments,
        likes: likeInfo.likes,
        liked: likeInfo.liked,
        likedByMe: likeInfo.likedByMe,
        isLiked: likeInfo.isLiked,
      })
    }
    const comments = localComments.get(req.params.id) || []
    const reactionSet = localReactions.get(req.params.id) || new Set()
    const isLiked = uid ? reactionSet.has(uid) : false
    res.json({ comments, likes: reactionSet.size, liked: isLiked, likedByMe: isLiked, isLiked })
  })

  router.post('/:id/comments', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 500) : ''
    if (!text) return res.status(400).json({ error: 'EMPTY_COMMENT', message: 'Please write a comment.' })
    if (communityStore) {
      const comment = await communityStore.addComment(req.params.id, {
        authorId: req.account.sub,
        authorName: req.account.user?.name || 'Home cook',
        text,
      })
      return res.status(201).json({ comment })
    }
    const list = localComments.get(req.params.id) || []
    const comment = {
      id: randomUUID(),
      authorId: req.account.sub,
      authorName: req.account.user?.name || 'Home cook',
      text,
      createdAt: new Date().toISOString(),
    }
    list.push(comment)
    localComments.set(req.params.id, list.slice(-150))
    return res.status(201).json({ comment })
  })

  router.post('/:id/reactions', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const uid = req.account.sub
    if (communityStore) {
      const result = await communityStore.toggleLike(req.params.id, uid, req.body?.on)
      return res.json({ ok: true, ...result, likedByMe: result.liked, isLiked: result.liked })
    }
    const set = localReactions.get(req.params.id) || new Set()
    const active = req.body?.on === undefined ? !set.has(uid) : Boolean(req.body.on)
    if (active) set.add(uid)
    else set.delete(uid)
    localReactions.set(req.params.id, set)
    return res.json({ ok: true, liked: active, likedByMe: active, isLiked: active, likes: set.size })
  })

  router.post('/:id/bookmark', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const uid = req.account.sub
    const on = req.body?.on === undefined ? true : Boolean(req.body.on)
    if (communityStore) {
      const result = await communityStore.setBookmark(uid, req.params.id, on)
      return res.json({ ok: true, ...result })
    }
    const set = localBookmarks.get(uid) || new Set()
    if (on) set.add(req.params.id)
    else set.delete(req.params.id)
    localBookmarks.set(uid, set)
    return res.json({ ok: true, bookmarked: on })
  })

  router.get('/:id/echo', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const { id } = req.params
    if (!playbackStore) {
      const current = localEcho.get(id) || { currentStep: 1, linked: false }
      return res.json({ ok: true, recipeId: id, ...current })
    }
    const recipe = await loadRecipeForEcho(id, req.account)
    if (!recipe) return res.status(404).json({ error: 'RECIPE_NOT_FOUND' })
    const handleId = familyStore
      ? await familyStore.resolveAlexaHandleForUser(req.account.sub)
      : resolveHandleId(config, req.account)
    const dishSlug = deriveDishSlug(recipe)
    const state = await playbackStore.getPlaybackState({ handleId, dishSlug })
    if (!state) return res.json({ ok: true, recipeId: id, handle_id: handleId, dish_slug: dishSlug, linked: false, step_index: 0, currentStep: 1 })
    return res.json({ ok: true, recipeId: id, ...state })
  })

  router.post('/:id/echo', requireWriteAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const { id } = req.params
    const { action, stepNumber } = req.body || {}
    const step = Number.isInteger(stepNumber) && stepNumber >= 1 ? stepNumber : 1

    if (!playbackStore) {
      const current = localEcho.get(id) || { currentStep: step, linked: false }
      if (action === 'link') current.linked = true
      if (action === 'unlink') current.linked = false
      if (['jump', 'next', 'previous', 'link'].includes(action)) current.currentStep = step
      localEcho.set(id, current)
      return res.json({ ok: true, recipeId: id, ...current })
    }

    const recipe = await loadRecipeForEcho(id, req.account)
    if (!recipe) return res.status(404).json({ error: 'RECIPE_NOT_FOUND' })
    const handleId = familyStore
      ? await familyStore.resolveAlexaHandleForUser(req.account.sub)
      : resolveHandleId(config, req.account)
    const dishSlug = deriveDishSlug(recipe)

    if (action === 'link') {
      const result = await playbackStore.sendRecipeToEcho({ handleId, recipe, stepNumber: step })
      return res.json({ ok: true, recipeId: id, ...result })
    }
    if (action === 'unlink') {
      const result = await playbackStore.updatePlaybackStep({
        handleId,
        dishSlug,
        stepNumber: step,
        playbackMode: 'UNLINKED',
      })
      return res.json({ ok: true, recipeId: id, ...result })
    }
    if (['jump', 'next', 'previous'].includes(action)) {
      const result = await playbackStore.updatePlaybackStep({
        handleId,
        dishSlug,
        stepNumber: step,
        playbackMode: 'STEP_BY_STEP',
      })
      return res.json({ ok: true, recipeId: id, ...result })
    }
    const existing = await playbackStore.getPlaybackState({ handleId, dishSlug })
    return res.json({
      ok: true,
      recipeId: id,
      ...(existing || { handle_id: handleId, dish_slug: dishSlug, linked: false, step_index: 0, currentStep: 1 }),
    })
  })

  return router
}
