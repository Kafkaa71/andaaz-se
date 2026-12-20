import { randomUUID } from 'node:crypto'
import {
  batchGetConsistent,
  createDynamoClient,
  deleteItem,
  getItemConsistent,
  putItem,
  updateItem,
} from './dynamo.js'

const FEED_INDEX_PK = 'feed#index'
const MAX_FEED_IDS = 500
const MAX_COMMENT_IDS = 200

function isConditionalFailure(error) {
  return error?.name === 'ConditionalCheckFailedException'
}

/**
 * Single-table DynamoDB repository for feed posts, likes, comments, bookmarks,
 * and community members inside `andaaz-se-recipes` (pk String HASH).
 */
export function createCommunityStore(config, docClient = null) {
  const tableName = config.recipeTable || 'andaaz-se-recipes'
  const client = docClient || (config.mode === 'aws' ? createDynamoClient(config) : null)

  function requireClient() {
    if (!client) throw new Error('RECIPE_TABLE_UNCONFIGURED')
    return client
  }

  async function prependIndexId(indexPk, id, limit = MAX_FEED_IDS) {
    const ddb = requireClient()
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await getItemConsistent(ddb, tableName, { pk: indexPk })
      const existing = Array.isArray(current?.ids) ? current.ids : []
      const rev = Number(current?.rev || 0)
      const nextIds = [id, ...existing.filter((x) => x !== id)].slice(0, limit)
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
    throw new Error('INDEX_CONFLICT')
  }

  async function removeIndexId(indexPk, id) {
    const ddb = requireClient()
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await getItemConsistent(ddb, tableName, { pk: indexPk })
      if (!current) return []
      const existing = Array.isArray(current.ids) ? current.ids : []
      if (!existing.includes(id)) return existing
      const rev = Number(current.rev || 0)
      const nextIds = existing.filter((x) => x !== id)
      try {
        await putItem(
          ddb,
          tableName,
          { pk: indexPk, ids: nextIds, rev: rev + 1, updatedAt: new Date().toISOString() },
          '#rev = :rev',
          { '#rev': 'rev' },
          { ':rev': rev }
        )
        return nextIds
      } catch (error) {
        if (!isConditionalFailure(error)) throw error
      }
    }
    return []
  }

  async function createPost(postData) {
    const ddb = requireClient()
    const id = postData._id || postData.id || randomUUID()
    const now = new Date().toISOString()
    const item = {
      ...postData,
      pk: `post#${id}`,
      _id: id,
      id,
      recipeId: postData.recipeId || id,
      likeCount: Number(postData.likeCount || 0),
      commentCount: Number(postData.commentCount || 0),
      createdAt: postData.createdAt || now,
      updatedAt: now,
    }
    await putItem(ddb, tableName, item)
    await prependIndexId(FEED_INDEX_PK, id, MAX_FEED_IDS)
    return item
  }

  async function getPost(postId) {
    if (!postId) return null
    const ddb = requireClient()
    return getItemConsistent(ddb, tableName, { pk: `post#${postId}` })
  }

  async function updatePost(postId, patch) {
    const ddb = requireClient()
    const existing = await getPost(postId)
    if (!existing) return null
    const updated = {
      ...existing,
      ...patch,
      pk: `post#${postId}`,
      _id: postId,
      id: postId,
      updatedAt: new Date().toISOString(),
    }
    await putItem(ddb, tableName, updated)
    return updated
  }

  async function deletePost(postId) {
    const ddb = requireClient()
    await deleteItem(ddb, tableName, { pk: `post#${postId}` })
    await removeIndexId(FEED_INDEX_PK, postId)
  }

  async function listPosts({ visibility, family, bucket, limit = 100, includeAll = false } = {}) {
    const ddb = requireClient()
    const index = await getItemConsistent(ddb, tableName, { pk: FEED_INDEX_PK })
    const ids = Array.isArray(index?.ids) ? index.ids.slice(0, MAX_FEED_IDS) : []
    if (!ids.length) return []
    const items = await batchGetConsistent(
      ddb,
      tableName,
      ids.map((id) => ({ pk: `post#${id}` }))
    )
    const byId = new Map(items.map((item) => [item.id || item._id, item]))
    const ordered = ids.map((id) => byId.get(id)).filter(Boolean)
    const filtered = ordered.filter((post) => {
      if (bucket && post.bucket && post.bucket !== bucket) return false
      if (includeAll) return true
      if (visibility === 'public') return post.scope === 'public'
      if (visibility === 'family') return post.scope === 'family' && (!family || post.family === family)
      if (family) return post.scope === 'public' || post.family === family
      return post.scope === 'public'
    })
    filtered.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    return filtered.slice(0, limit)
  }

  async function findDuplicatePost({
    videoSha256,
    contentHash,
    jobId,
    handleId,
    familyId,
    authorId,
    family,
    title,
    stepCount,
    bucket,
  } = {}) {
    const hash = (videoSha256 || contentHash || '').trim().toLowerCase()
    const normTitle = String(title || '').toLowerCase().trim().replace(/\s+/g, ' ')
    const targetHandle = String(handleId || '').trim().toLowerCase()
    const candidates = await listPosts({ limit: MAX_FEED_IDS, bucket, includeAll: true })

    for (const post of candidates) {
      // Strict scope: exact handleId/familyId match for grouped families,
      // or exact authorId match for unlinked users (never collapse unrelated users via default handle).
      const postHandle = String(post.handleId || '').trim().toLowerCase()
      const postOwner = post.authorId || post.author || null
      let sameScope = false
      if (familyId && post.familyId) {
        sameScope = familyId === post.familyId
      } else if (targetHandle.startsWith('user:')) {
        const targetUid = targetHandle.slice(5)
        sameScope = Boolean(!post.familyId && postOwner && postOwner === targetUid)
      } else if (targetHandle && postHandle) {
        sameScope = targetHandle === postHandle
      } else if (authorId && postOwner && !post.familyId && !familyId) {
        sameScope = authorId === postOwner
      } else if (family && post.family === family && !postHandle && !targetHandle && !post.familyId && !familyId && !postOwner) {
        sameScope = true
      }
      if (!sameScope) continue

      const postHash = String(post.videoSha256 || post.contentHash || '').trim().toLowerCase()
      if (hash && postHash && hash === postHash) {
        return { post, reason: 'sha256' }
      }
      if (jobId && post.job && post.job === jobId) {
        return { post, reason: 'job' }
      }
      // Title + stepCount fallback only when no video hash is stored on the existing post.
      if (!postHash && normTitle && Number.isInteger(stepCount) && stepCount > 0) {
        const postTitle = String(post.title || '').toLowerCase().trim().replace(/\s+/g, ' ')
        const postSteps = Array.isArray(post.steps) ? post.steps.length : 0
        if (postTitle === normTitle && postSteps === stepCount) {
          return { post, reason: 'title_steps' }
        }
      }
    }
    return null
  }

  async function deletePostsByJob(jobId) {
    const all = await listPosts({ limit: MAX_FEED_IDS, includeAll: true })
    const matches = all.filter((p) => p.job === jobId)
    for (const p of matches) {
      await deletePost(p.id || p._id)
    }
    return matches.length
  }

  async function toggleLike(postId, userId, forceOn) {
    const ddb = requireClient()
    const likeKey = { pk: `like#${postId}#${userId}` }
    const existing = await getItemConsistent(ddb, tableName, likeKey)
    const shouldLike = forceOn === undefined ? !existing : Boolean(forceOn)
    let delta = 0

    if (shouldLike && !existing) {
      try {
        await putItem(
          ddb,
          tableName,
          { ...likeKey, postId, userId, createdAt: new Date().toISOString() },
          'attribute_not_exists(pk)'
        )
        delta = 1
      } catch (error) {
        if (!isConditionalFailure(error)) throw error
      }
    } else if (!shouldLike && existing) {
      try {
        await deleteItem(ddb, tableName, likeKey, 'attribute_exists(pk)')
        delta = -1
      } catch (error) {
        if (!isConditionalFailure(error)) throw error
      }
    }

    let likes = 0
    if (delta !== 0) {
      const updated = await updateItem(ddb, tableName, {
        Key: { pk: `post#${postId}` },
        UpdateExpression: 'ADD #likeCount :delta',
        ExpressionAttributeNames: { '#likeCount': 'likeCount' },
        ExpressionAttributeValues: { ':delta': delta },
      }).catch(() => null)
      likes = Math.max(0, Number(updated?.likeCount ?? 0))
    } else {
      const post = await getPost(postId)
      likes = Math.max(0, Number(post?.likeCount ?? 0))
    }
    return { liked: shouldLike, likes }
  }

  async function getLikeState(postId, userId) {
    const ddb = requireClient()
    const post = await getPost(postId)
    const like = userId ? await getItemConsistent(ddb, tableName, { pk: `like#${postId}#${userId}` }) : null
    const liked = Boolean(like)
    return { liked, likedByMe: liked, isLiked: liked, likes: Math.max(0, Number(post?.likeCount ?? 0)) }
  }

  async function getLikedSet(postIds, userId) {
    if (!userId || !Array.isArray(postIds) || !postIds.length) return new Set()
    const ddb = requireClient()
    const unique = [...new Set(postIds.filter(Boolean))]
    const items = await batchGetConsistent(
      ddb,
      tableName,
      unique.map((pid) => ({ pk: `like#${pid}#${userId}` }))
    )
    return new Set(items.map((item) => item.postId || String(item.pk || '').split('#')[1]).filter(Boolean))
  }

  async function addComment(postId, { authorId, authorName, text }) {
    const ddb = requireClient()
    const id = randomUUID()
    const comment = {
      pk: `comment#${postId}#${id}`,
      id,
      postId,
      authorId,
      authorName: authorName || 'Home cook',
      text: String(text || '').trim().slice(0, 500),
      createdAt: new Date().toISOString(),
    }
    await putItem(ddb, tableName, comment)
    await prependIndexId(`comments#index#${postId}`, id, MAX_COMMENT_IDS)
    await updateItem(ddb, tableName, {
      Key: { pk: `post#${postId}` },
      UpdateExpression: 'ADD #commentCount :one',
      ExpressionAttributeNames: { '#commentCount': 'commentCount' },
      ExpressionAttributeValues: { ':one': 1 },
    }).catch(() => null)
    const { pk: _pk, ...clean } = comment
    return clean
  }

  async function listComments(postId, limit = 150) {
    const ddb = requireClient()
    const index = await getItemConsistent(ddb, tableName, { pk: `comments#index#${postId}` })
    const ids = Array.isArray(index?.ids) ? index.ids.slice(0, limit) : []
    if (!ids.length) return []
    const items = await batchGetConsistent(
      ddb,
      tableName,
      ids.map((id) => ({ pk: `comment#${postId}#${id}` }))
    )
    const byId = new Map(items.map((item) => [item.id, item]))
    // Return oldest-first for comment threads.
    return ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .reverse()
      .map(({ pk: _pk, ...clean }) => clean)
  }

  async function setBookmark(userId, postId, on = true) {
    const ddb = requireClient()
    const key = { pk: `bookmark#${userId}#${postId}` }
    const idxPk = `bookmarks#index#${userId}`
    if (on) {
      await putItem(ddb, tableName, { ...key, userId, postId, createdAt: new Date().toISOString() })
      await prependIndexId(idxPk, postId, MAX_FEED_IDS)
      return { bookmarked: true }
    }
    await deleteItem(ddb, tableName, key)
    await removeIndexId(idxPk, postId)
    return { bookmarked: false }
  }

  async function listBookmarks(userId) {
    const ddb = requireClient()
    const index = await getItemConsistent(ddb, tableName, { pk: `bookmarks#index#${userId}` })
    return Array.isArray(index?.ids) ? index.ids : []
  }

  return {
    tableName,
    createPost,
    getPost,
    updatePost,
    deletePost,
    listPosts,
    findDuplicatePost,
    deletePostsByJob,
    toggleLike,
    getLikeState,
    getLikedSet,
    addComment,
    listComments,
    setBookmark,
    listBookmarks,
  }
}
