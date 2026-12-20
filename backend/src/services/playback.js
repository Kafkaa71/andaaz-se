import {
  batchWriteAll,
  createDynamoClient,
  getItemConsistent,
  updateItem,
} from './dynamo.js'

/**
 * Derive a clean snake_case dish_slug matching the live Alexa RecipePlaybackState schema.
 * Example: "Gajar Ka Halwa" -> "gajar_ka_halwa", "Amritsari Pindi Chole" -> "amritsari_pindi_chole".
 */
export function deriveDishSlug(recipe) {
  const raw = (recipe?.title || recipe?.dishSlug || recipe?.dishKey || recipe?.recipeId || 'recipe')
  const slug = String(raw)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
  return slug || 'recipe'
}

export function resolveHandleId(config, account) {
  const candidate =
    account?.user?.alexaHandle ||
    account?.alexaHandle ||
    config.defaultAlexaHandleId ||
    'shared_arpit_dadi'
  return String(candidate)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'shared_arpit_dadi'
}

export function playbackPk(handleId, dishSlug) {
  return `HANDLE#${handleId}#DISH#${dishSlug}`
}

export function activeDishPk(handleId) {
  return `HANDLE#${handleId}`
}

export function buildActiveDishItem(handleId, dishSlug, updatedAt = new Date().toISOString()) {
  return {
    pk: activeDishPk(handleId),
    sk: 'ACTIVE_DISH',
    handle_id: handleId,
    dish_slug: dishSlug,
    updated_at: updatedAt,
  }
}

function buildIngredientsList(recipe) {
  if (Array.isArray(recipe?.ingredients) && recipe.ingredients.length) {
    return recipe.ingredients
      .map((item) => (typeof item === 'string' ? item.trim() : `${item?.cue ? item.cue + ' ' : ''}${item?.name || ''}`.trim()))
      .filter(Boolean)
  }
  const seen = new Set()
  const list = []
  for (const step of recipe?.steps || []) {
    for (const ing of step?.ingredients || []) {
      const label = typeof ing === 'string'
        ? ing.trim()
        : `${ing?.cue ? ing.cue + ' ' : ''}${ing?.name || ''}`.trim()
      const key = label.toLowerCase()
      if (label && !seen.has(key)) {
        seen.add(key)
        list.push(label)
      }
    }
  }
  return list
}

function stepSortKey(stepNumber) {
  return `STEP#${String(stepNumber).padStart(2, '0')}`
}

export function buildPlaybackItems({ handleId, dishSlug, recipe, stepIndex = 0, playbackMode = 'STEP_BY_STEP' }) {
  const pk = playbackPk(handleId, dishSlug)
  const steps = Array.isArray(recipe?.steps) ? recipe.steps : []
  const safeIndex = Math.max(0, Math.min(Math.max(0, steps.length - 1), Number.isInteger(stepIndex) ? stepIndex : 0))

  const metaItem = {
    pk,
    sk: 'META',
    title: String(recipe?.title || dishSlug),
    ingredients: buildIngredientsList(recipe),
  }

  const stateItem = {
    pk,
    sk: 'PLAYBACK_STATE',
    dish_slug: dishSlug,
    handle_id: handleId,
    playback_mode: playbackMode,
    step_index: safeIndex,
  }

  const stepItems = steps.map((step, idx) => {
    const stepNumber = idx + 1
    const instruction = typeof step === 'string'
      ? step.trim()
      : String(step?.dadiTip || step?.instruction || step?.text || step?.title || `Step ${stepNumber}`).trim()
    const gestureCue =
      (typeof step === 'object' && (step?.gesture_cue || step?.gestureCue)) ||
      (Array.isArray(step?.ingredients) && step.ingredients.find((i) => i?.cue)?.cue) ||
      (typeof step === 'object' && step?.action ? String(step.action) : '') ||
      (typeof step === 'object' && step?.dadiTip ? String(step.dadiTip).slice(0, 120) : '')
    const visualCue =
      (typeof step === 'object' && (step?.visual_cue || step?.visualCue || step?.title)) || ''

    return {
      pk,
      sk: stepSortKey(stepNumber),
      step_number: stepNumber,
      instruction,
      ...(gestureCue ? { gesture_cue: String(gestureCue) } : {}),
      ...(visualCue ? { visual_cue: String(visualCue) } : {}),
    }
  })

  const activeDishItem = buildActiveDishItem(handleId, dishSlug)

  return {
    pk,
    metaItem,
    stateItem,
    stepItems,
    activeDishItem,
    all: [metaItem, stateItem, ...stepItems, activeDishItem],
  }
}

export function createPlaybackStore(config, docClient = null) {
  const tableName = config.playbackStateTable || 'RecipePlaybackState'
  const client = docClient || (config.mode === 'aws' ? createDynamoClient(config) : null)

  function requireClient() {
    if (!client) throw new Error('PLAYBACK_TABLE_UNCONFIGURED')
    return client
  }

  async function sendRecipeToEcho({ handleId, recipe, stepNumber = 1 }) {
    const ddb = requireClient()
    const dishSlug = deriveDishSlug(recipe)
    const stepIndex = Math.max(0, (Number.isInteger(stepNumber) ? stepNumber : 1) - 1)
    const built = buildPlaybackItems({
      handleId,
      dishSlug,
      recipe,
      stepIndex,
      playbackMode: 'STEP_BY_STEP',
    })
    await batchWriteAll(ddb, tableName, built.all)
    return {
      pk: built.pk,
      active_dish_pk: built.activeDishItem.pk,
      handle_id: handleId,
      dish_slug: dishSlug,
      playback_mode: built.stateItem.playback_mode,
      step_index: built.stateItem.step_index,
      currentStep: built.stateItem.step_index + 1,
      stepCount: built.stepItems.length,
      linked: true,
    }
  }

  async function updatePlaybackStep({ handleId, dishSlug, stepNumber, playbackMode = 'STEP_BY_STEP' }) {
    const ddb = requireClient()
    const pk = playbackPk(handleId, dishSlug)
    const stepIndex = Math.max(0, (Number.isInteger(stepNumber) ? stepNumber : 1) - 1)
    const updated = await updateItem(ddb, tableName, {
      Key: { pk, sk: 'PLAYBACK_STATE' },
      UpdateExpression:
        'SET #step_index = :idx, #playback_mode = :mode, #dish_slug = :slug, #handle_id = :hid',
      ExpressionAttributeNames: {
        '#step_index': 'step_index',
        '#playback_mode': 'playback_mode',
        '#dish_slug': 'dish_slug',
        '#handle_id': 'handle_id',
      },
      ExpressionAttributeValues: {
        ':idx': stepIndex,
        ':mode': playbackMode,
        ':slug': dishSlug,
        ':hid': handleId,
      },
    })
    if (playbackMode !== 'UNLINKED') {
      const updatedAt = new Date().toISOString()
      await updateItem(ddb, tableName, {
        Key: { pk: activeDishPk(handleId), sk: 'ACTIVE_DISH' },
        UpdateExpression: 'SET #dish_slug = :slug, #handle_id = :hid, #updated_at = :ts',
        ExpressionAttributeNames: {
          '#dish_slug': 'dish_slug',
          '#handle_id': 'handle_id',
          '#updated_at': 'updated_at',
        },
        ExpressionAttributeValues: {
          ':slug': dishSlug,
          ':hid': handleId,
          ':ts': updatedAt,
        },
      })
    }
    return {
      pk,
      active_dish_pk: activeDishPk(handleId),
      handle_id: updated.handle_id,
      dish_slug: updated.dish_slug,
      playback_mode: updated.playback_mode,
      step_index: Number(updated.step_index ?? stepIndex),
      currentStep: Number(updated.step_index ?? stepIndex) + 1,
      linked: playbackMode !== 'UNLINKED',
    }
  }

  async function getPlaybackState({ handleId, dishSlug }) {
    const ddb = requireClient()
    const pk = playbackPk(handleId, dishSlug)
    const item = await getItemConsistent(ddb, tableName, { pk, sk: 'PLAYBACK_STATE' })
    if (!item) return null
    const idx = Number(item.step_index ?? 0)
    return {
      pk,
      handle_id: item.handle_id || handleId,
      dish_slug: item.dish_slug || dishSlug,
      playback_mode: item.playback_mode || 'STEP_BY_STEP',
      step_index: idx,
      currentStep: idx + 1,
      linked: item.playback_mode !== 'UNLINKED',
    }
  }

  return {
    tableName,
    sendRecipeToEcho,
    updatePlaybackStep,
    getPlaybackState,
  }
}
