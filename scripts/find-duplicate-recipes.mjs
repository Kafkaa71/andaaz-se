#!/usr/bin/env node
/**
 * Dry-run duplicate recipe audit script for `andaaz-se-recipes`.
 * Usage:
 *   node scripts/find-duplicate-recipes.mjs          (dry-run report only; never modifies AWS)
 *   node scripts/find-duplicate-recipes.mjs --apply  (deletes flagged duplicates, keeping oldest/most-engaged)
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand, DeleteCommand, PutCommand } from '@aws-sdk/lib-dynamodb'

const APPLY = process.argv.includes('--apply')
const region = process.env.AWS_REGION || 'ap-southeast-2'
const tableName = process.env.RECIPE_TABLE || 'andaaz-se-recipes'
const profile = process.env.AWS_ACCESS_KEY_ID ? undefined : (process.env.AWS_PROFILE || 'andaaz-team')

const ddb = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region, ...(profile ? { profile } : {}) }),
  { marshallOptions: { removeUndefinedValues: true } }
)

const feedRes = await ddb.send(new GetCommand({ TableName: tableName, Key: { pk: 'feed#index' }, ConsistentRead: true }))
const ids = Array.isArray(feedRes.Item?.ids) ? feedRes.Item.ids : []
const posts = []
for (const id of ids) {
  const res = await ddb.send(new GetCommand({ TableName: tableName, Key: { pk: `post#${id}` }, ConsistentRead: true }))
  if (res.Item) posts.push(res.Item)
}

function signature(post) {
  const scope = post.handleId || post.familyId || post.family || 'home'
  const hash = (post.videoSha256 || post.contentHash || '').trim().toLowerCase()
  if (hash) return `${scope}|sha256:${hash}`
  if (post.job) return `${scope}|job:${post.job}`
  const title = String(post.title || '').toLowerCase().trim().replace(/\s+/g, ' ')
  const steps = Array.isArray(post.steps) ? post.steps.length : 0
  return `${scope}|title:${title}|steps:${steps}`
}

const groups = new Map()
for (const post of posts) {
  const sig = signature(post)
  const list = groups.get(sig) || []
  list.push(post)
  groups.set(sig, list)
}

const toDelete = []
for (const [sig, list] of groups.entries()) {
  if (list.length <= 1) continue
  // Keep record with most engagement (comments + likes), tie-breaking by oldest createdAt.
  list.sort((a, b) => {
    const scoreA = Number(a.commentCount || 0) + Number(a.likeCount || 0)
    const scoreB = Number(b.commentCount || 0) + Number(b.likeCount || 0)
    if (scoreB !== scoreA) return scoreB - scoreA
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  })
  const [keep, ...dups] = list
  console.log(`\nDUPLICATE GROUP [${sig}]`)
  console.log(`  KEEP:   ${keep.pk} | "${keep.title}" | by ${keep.authorName || keep.authorId} | comments=${keep.commentCount || 0} | likes=${keep.likeCount || 0} | ${keep.createdAt}`)
  for (const d of dups) {
    console.log(`  REMOVE: ${d.pk} | "${d.title}" | by ${d.authorName || d.authorId} | comments=${d.commentCount || 0} | likes=${d.likeCount || 0} | ${d.createdAt}`)
    toDelete.push(d)
  }
}

if (!toDelete.length) {
  console.log(`Checked ${posts.length} indexed posts — 0 duplicates found.`)
  process.exit(0)
}

if (!APPLY) {
  console.log(`\nDry-run only. Found ${toDelete.length} duplicate(s). Re-run with --apply to remove them.`)
  process.exit(0)
}

for (const d of toDelete) {
  const id = d.id || d._id
  await ddb.send(new DeleteCommand({ TableName: tableName, Key: { pk: `post#${id}` } }))
  console.log(`Deleted post#${id}`)
}
const delSet = new Set(toDelete.map((d) => d.id || d._id))
const nextIds = ids.filter((id) => !delSet.has(id))
await ddb.send(new PutCommand({
  TableName: tableName,
  Item: { ...feedRes.Item, ids: nextIds, rev: Number(feedRes.Item?.rev || 0) + 1, updatedAt: new Date().toISOString() },
}))
console.log(`Updated feed#index (${nextIds.length} posts remaining).`)
