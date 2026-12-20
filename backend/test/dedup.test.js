import test from 'node:test'
import assert from 'node:assert/strict'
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
      if (name === 'DeleteCommand') {
        map.delete(inp.Key.pk)
        return {}
      }
      return {}
    },
  }
}

test('deduplicates identical videoSha256 within same handleId and allows different handleId', async () => {
  const doc = createFakeDynamo()
  const store = createCommunityStore(
    { mode: 'aws', recipeTable: 'test-recipes' },
    doc
  )

  const created = await store.createPost({
    _id: 'post-1',
    bucket: 'test-bucket',
    family: 'home',
    handleId: 'shared_arpit_dadi',
    scope: 'family',
    title: 'Amritsari Pindi Chole',
    videoSha256: 'abc123def456',
    contentHash: 'abc123def456',
    job: 'job-1',
    steps: ['Step 1', 'Step 2'],
  })
  assert.equal(created.id, 'post-1')

  // Same handleId + same SHA-256 -> flagged as duplicate
  const sameHandle = await store.findDuplicatePost({
    videoSha256: 'abc123def456',
    handleId: 'shared_arpit_dadi',
    bucket: 'test-bucket',
    title: 'Renamed Pindi Chole',
    stepCount: 2,
  })
  assert.ok(sameHandle)
  assert.equal(sameHandle.reason, 'sha256')
  assert.equal(sameHandle.post.id, 'post-1')

  // Different handleId + same SHA-256 -> NOT a duplicate
  const otherHandle = await store.findDuplicatePost({
    videoSha256: 'abc123def456',
    handleId: 'other_family_handle',
    bucket: 'test-bucket',
    title: 'Amritsari Pindi Chole',
    stepCount: 2,
  })
  assert.equal(otherHandle, null)
})

test('deduplicates by jobId and falls back to normalized title + stepCount when hash absent', async () => {
  const doc = createFakeDynamo()
  const store = createCommunityStore(
    { mode: 'aws', recipeTable: 'test-recipes' },
    doc
  )

  await store.createPost({
    _id: 'legacy-1',
    bucket: 'test-bucket',
    family: 'home',
    handleId: 'shared_arpit_dadi',
    scope: 'family',
    title: '  Aloo   Paratha ',
    job: 'job-legacy',
    steps: ['Knead', 'Roll', 'Cook'],
  })

  const byJob = await store.findDuplicatePost({
    jobId: 'job-legacy',
    handleId: 'shared_arpit_dadi',
    bucket: 'test-bucket',
  })
  assert.ok(byJob)
  assert.equal(byJob.reason, 'job')

  const byTitleSteps = await store.findDuplicatePost({
    handleId: 'shared_arpit_dadi',
    bucket: 'test-bucket',
    title: 'aloo paratha',
    stepCount: 3,
  })
  assert.ok(byTitleSteps)
  assert.equal(byTitleSteps.reason, 'title_steps')

  const differentSteps = await store.findDuplicatePost({
    handleId: 'shared_arpit_dadi',
    bucket: 'test-bucket',
    title: 'aloo paratha',
    stepCount: 5,
  })
  assert.equal(differentSteps, null)
})
