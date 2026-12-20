import test from 'node:test'
import assert from 'node:assert/strict'
import { canViewPost } from '../src/routes/recipes.js'
import { createCommunityStore } from '../src/services/communityStore.js'

function createFakeDynamo() {
  const map = new Map()
  return {
    async send(cmd) {
      const name = cmd.constructor.name
      const inp = cmd.input
      if (name === 'GetCommand') {
        const item = map.get(inp.Key.pk)
        return { Item: item ? structuredClone(item) : undefined }
      }
      if (name === 'PutCommand') {
        const existing = map.get(inp.Item.pk)
        if (inp.ConditionExpression === 'attribute_not_exists(pk)' && existing) {
          const err = new Error('ConditionalCheckFailedException')
          err.name = 'ConditionalCheckFailedException'
          throw err
        }
        map.set(inp.Item.pk, structuredClone(inp.Item))
        return {}
      }
      if (name === 'BatchGetCommand') {
        const tbl = Object.keys(inp.RequestItems)[0]
        const keys = inp.RequestItems[tbl].Keys
        return {
          Responses: {
            [tbl]: keys.map((k) => map.get(k.pk)).filter(Boolean).map((v) => structuredClone(v)),
          },
        }
      }
      return {}
    },
  }
}

test('unlinked users never see each other under Family Only even with shared family=home', () => {
  const arpit = { sub: 'user-arpit', family: 'home', user: { id: 'user-arpit', familyId: null } }
  const arpyeeet = { sub: 'user-arpyeeet', family: 'home', user: { id: 'user-arpyeeet', familyId: null } }

  const postByArpyeeet = {
    scope: 'family',
    family: 'home',
    familyId: null,
    authorId: 'user-arpyeeet',
  }

  assert.equal(canViewPost(postByArpyeeet, arpyeeet), true)
  assert.equal(canViewPost(postByArpyeeet, arpit), false)
  assert.equal(canViewPost(postByArpyeeet, null), false)

  // Public post is always visible.
  assert.equal(canViewPost({ ...postByArpyeeet, scope: 'public' }, arpit), true)
  assert.equal(canViewPost({ ...postByArpyeeet, scope: 'public' }, null), true)
})

test('family members sharing exact familyId see each other; other families and unlinked users do not', () => {
  const ownerA = { sub: 'u1', family: 'home', user: { id: 'u1', familyId: 'fam-A' } }
  const memberA = { sub: 'u2', family: 'home', user: { id: 'u2', familyId: 'fam-A' } }
  const outsiderB = { sub: 'u3', family: 'home', user: { id: 'u3', familyId: 'fam-B' } }
  const unlinked = { sub: 'u4', family: 'home', user: { id: 'u4', familyId: null } }

  const famAPost = {
    scope: 'family',
    family: 'home',
    familyId: 'fam-A',
    authorId: 'u1',
  }
  assert.equal(canViewPost(famAPost, ownerA), true)
  assert.equal(canViewPost(famAPost, memberA), true)
  assert.equal(canViewPost(famAPost, outsiderB), false)
  assert.equal(canViewPost(famAPost, unlinked), false)
})

test('unlinked users uploading same videoSha256 do not collide under DEFAULT_ALEXA_HANDLE_ID', async () => {
  const doc = createFakeDynamo()
  const store = createCommunityStore({ mode: 'aws', recipeTable: 'test-recipes' }, doc)

  await store.createPost({
    _id: 'p-arpyeeet',
    bucket: 'test-bucket',
    family: 'home',
    familyId: null,
    handleId: null,
    authorId: 'user-arpyeeet',
    scope: 'family',
    title: 'Amritsari Pindi Chole',
    videoSha256: 'same-sha-256',
    steps: ['Step 1', 'Step 2'],
  })

  // Unlinked Arpit is NOT blocked by unlinked arpyeeet's private upload
  const forArpit = await store.findDuplicatePost({
    videoSha256: 'same-sha-256',
    handleId: 'user:user-arpit',
    familyId: null,
    authorId: 'user-arpit',
    family: 'home',
    title: 'Amritsari Pindi Chole',
    stepCount: 2,
    bucket: 'test-bucket',
  })
  assert.equal(forArpit, null)

  // arpyeeet re-uploading her own same video IS blocked
  const forArpyeeet = await store.findDuplicatePost({
    videoSha256: 'same-sha-256',
    handleId: 'user:user-arpyeeet',
    familyId: null,
    authorId: 'user-arpyeeet',
    family: 'home',
    title: 'Amritsari Pindi Chole',
    stepCount: 2,
    bucket: 'test-bucket',
  })
  assert.ok(forArpyeeet)
  assert.equal(forArpyeeet.post.id, 'p-arpyeeet')
  assert.equal(forArpyeeet.reason, 'sha256')
})
