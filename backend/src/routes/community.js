import { storyRoutes } from '../services/stories.js'
import express from 'express'
import { createHash } from 'node:crypto'
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3'
import { pipeline } from 'node:stream/promises'
import { matches } from '../services/accounts.js'
import { createCommunityStore } from '../services/communityStore.js'
import { createDynamoClient, getItemConsistent } from '../services/dynamo.js'

const clean = (v, n = 300) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
const key = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)

export function community(config, auth, options = {}) {
  const r = express.Router()
  const bucket = config.bucket
  const s3 = new S3Client({ profile: config.profile, region: config.awsRegion })
  const ddb = options.docClient || (config.mode === 'aws' ? createDynamoClient(config) : null)
  const store = options.communityStore || (ddb ? createCommunityStore(config, ddb) : null)
  const tableName = config.recipeTable || 'andaaz-se-recipes'

  r.use(express.json({ limit: '256kb' }))
  r.use(async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    if (auth && req.method !== 'GET' && req.get('origin') !== config.origin) return res.sendStatus(403)
    const account = auth
      ? await auth.identity(req)
      : matches(req.get('authorization'), 'Bearer ' + config.accessToken)
        ? { family: config.family, sub: 'dev' }
        : null
    if (!account) return res.sendStatus(401)
    req.me = { id: key(bucket, account.family, account.sub), family: account.family, sub: account.sub }
    next()
  })

  storyRoutes(r, config, s3)

  r.get('/', async ({ me }, res) => {
    if (!store) return res.json({ me: me.id, saved: [], following: [], relatives: [], people: [], posts: [], messages: [] })
    const posts = await store.listPosts({ family: me.family, bucket, limit: 150 })
    const saved = await store.listBookmarks(me.id)
    res.json({
      me: me.id,
      saved,
      following: [],
      relatives: [],
      people: [],
      posts: posts.map(({ pk: _pk, ...p }) => ({
        ...p,
        id: p.id || p._id,
        count: Number(p.likeCount || 0),
        liked: false,
        ...(p.family === me.family && p.job ? { job: p.job } : {}),
      })),
      messages: [],
    })
  })

  r.post('/action', async ({ body, me }, res) => {
    if (!store) return res.sendStatus(503)
    const id = clean(body.id, 64)
    const action = body.action
    const post = await store.getPost(id)
    if (!post) return res.sendStatus(404)
    if (action === 'save') {
      await store.setBookmark(me.id, id, body.on === true)
    } else if (action === 'like') {
      await store.toggleLike(id, me.id, body.on === true)
    } else if (action === 'comment' && clean(body.text, 500)) {
      await store.addComment(id, { authorId: me.id, authorName: 'Home cook', text: clean(body.text, 500) })
    } else if (action === 'delete') {
      if (post.author !== me.id && post.authorId !== me.id) return res.sendStatus(403)
      await store.deletePost(id)
    } else {
      return res.sendStatus(400)
    }
    res.sendStatus(204)
  })

  r.get('/video/:id', async ({ params, me }, res) => {
    if (!store || !ddb) return res.sendStatus(404)
    const post = await store.getPost(params.id)
    if (!post && !/^[a-f0-9]{32}$/.test(params.id)) return res.sendStatus(404)
    const jobId = post?.job || params.id
    const job = await getItemConsistent(ddb, tableName, { pk: `job#${jobId}` })
    if (!job || job.status !== 'COMPLETED') return res.sendStatus(404)
    if (post && post.scope !== 'public' && post.family !== me.family) return res.sendStatus(403)
    const ranges = res.req.range(job.size)
    if (ranges === -1 || ranges === -2) return res.set('Content-Range', 'bytes */' + job.size).sendStatus(416)
    const first = ranges?.type === 'bytes' ? ranges[0] : null
    const Range = first ? 'bytes=' + first.start + '-' + first.end : undefined
    const stream = await s3.send(
      new GetObjectCommand({ Bucket: bucket, Key: 'clips/' + job.family + '/' + job.id + '.mp4', Range })
    )
    res.set('Accept-Ranges', 'bytes')
    if (stream.ContentRange) res.status(206).set('Content-Range', stream.ContentRange)
    res.type('video/mp4').set('Content-Length', String(stream.ContentLength))
    await pipeline(stream.Body, res)
  })

  return r
}
