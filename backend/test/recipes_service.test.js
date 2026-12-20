import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSemanticRecipe, recipesService } from '../src/services/recipes.js'

test('buildSemanticRecipe preserves user title and description independently and uses generic fallback', () => {
  const job = {
    id: 'c'.repeat(32),
    recipeId: 'rec-001',
    duration: 60,
    visibility: 'public',
    userTitle: "Dadi's Bedmi Puri",
    userDescription: '',
    transcript: { text: 'bedmi puri recipe' },
    recipe: {
      title: 'AI Title',
      description: 'Crisp spiced breakfast puris served piping hot.',
      dishKey: 'unlisted-regional',
      ingredients: [{ text: 'wheat flour' }],
      steps: [
        {
          time: 0,
          end: 60,
          title: 'Fry Puris',
          text: 'Fry in warm ghee until puffed and golden.',
          action: 'saute',
          heat: 'medium',
          kitchenware: ['kadhai', 'nonexistent-pan'],
          source: 'vision',
        },
      ],
    },
  }

  const result = buildSemanticRecipe(job)
  assert.equal(result.title, "Dadi's Bedmi Puri")
  assert.equal(result.description, 'Crisp spiced breakfast puris served piping hot.')
  assert.equal(result.dishKey, 'generic')
  assert.equal(result.visibility, 'public')
  assert.deepEqual(result.steps[0].kitchenware, ['kadhai'])
  assert.equal(result.steps[0].heat, 'medium')
  assert.equal(result.steps[0].source, 'vision')
})

test('recipesService reports RECIPE_TABLE_UNCONFIGURED when RECIPE_TABLE is empty', async () => {
  const client = recipesService({
    recipeTable: '',
    workerUrl: 'http://127.0.0.1:8000',
    workerToken: 't'.repeat(64),
  })
  assert.equal(client.isConfigured(), false)
  await assert.rejects(() => client.getRecipe('rec-1'), { message: 'RECIPE_TABLE_UNCONFIGURED' })
})

test('recipesService forwards WORKER_TOKEN to FastAPI internal endpoints', async () => {
  const seen = []
  const mockFetch = async (url, init) => {
    seen.push({ url, method: init.method, auth: init.headers.Authorization })
    return new Response(JSON.stringify({ recipeId: 'rec-1' }), { status: 200 })
  }
  const client = recipesService(
    {
      recipeTable: 'andaaz-recipes-physical',
      workerUrl: 'http://127.0.0.1:8000',
      workerToken: 'w'.repeat(64),
    },
    mockFetch
  )
  assert.equal(client.isConfigured(), true)
  const data = await client.getRecipe('rec-1')
  assert.equal(data.recipeId, 'rec-1')
  assert.equal(seen[0].url, 'http://127.0.0.1:8000/internal/recipes/rec-1')
  assert.equal(seen[0].auth, 'Bearer ' + 'w'.repeat(64))
})
