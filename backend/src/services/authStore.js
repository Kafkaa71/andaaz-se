import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import {
  createDynamoClient,
  deleteItem,
  getItemConsistent,
  putItem,
} from './dynamo.js'

export const SESSION_COOKIE = 'andaaz_session'
export const OAUTH_COOKIE = 'andaaz_oauth'
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const OAUTH_TTL_MS = 10 * 60 * 1000

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(String(password), salt, 64).toString('hex')
  return { salt, hash }
}

export function verifyPassword(password, salt, expectedHashHex) {
  if (!password || !salt || !expectedHashHex) return false
  const derived = scryptSync(String(password), salt, 64)
  const expected = Buffer.from(expectedHashHex, 'hex')
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

export function signToken(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

export function verifyToken(token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return null
  const [encoded, sig] = token.split('.')
  if (!encoded || !sig) return null
  const expected = createHmac('sha256', secret).update(encoded).digest('base64url')
  if (!safeEqual(sig, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    if (!payload || typeof payload !== 'object') return null
    if (payload.exp && Date.now() > payload.exp) return null
    return payload
  } catch {
    return null
  }
}

export function parseCookies(cookieHeader = '') {
  const cookies = {}
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (!key) continue
    try {
      cookies[key] = decodeURIComponent(val)
    } catch {
      cookies[key] = val
    }
  }
  return cookies
}

export function serializeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path || '/'}`]
  if (options.httpOnly !== false) parts.push('HttpOnly')
  parts.push(`SameSite=${options.sameSite || 'Lax'}`)
  if (options.secure) parts.push('Secure')
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`)
  if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`)
  return parts.join('; ')
}

export function publicUser(user) {
  if (!user) return null
  return {
    id: user.id || user._id,
    name: user.name,
    email: user.email,
    avatar: user.avatar || null,
    provider: user.provider || 'local',
    state: user.state || null,
    familyId: user.familyId || null,
    familyRole: user.familyRole || null,
    alexaHandle: user.alexaHandle || null,
    hasSeenDadiGreeting: Boolean(user.hasSeenDadiGreeting),
  }
}

function isConditionalFailure(error) {
  return error?.name === 'ConditionalCheckFailedException'
}

export function createAuthService(config, options = {}) {
  const secret = config.sessionSecret || randomBytes(32).toString('hex')
  const isSecure = Boolean(config.cookieSecure ?? config.production)
  const sameSite = config.cookieSameSite || 'Lax'
  const tableName = config.recipeTable || 'andaaz-se-recipes'
  const useDynamo = Boolean(options.docClient) || config.mode === 'aws'
  const ddb = options.docClient || (useDynamo ? createDynamoClient(config) : null)

  // In-memory store strictly for non-AWS unit test mode (`APP_MODE=local`).
  const memoryUsers = new Map()

  async function findByEmail(email) {
    const normalized = String(email || '').toLowerCase().trim()
    if (!normalized) return null
    if (ddb) {
      const ptr = await getItemConsistent(ddb, tableName, { pk: `email#${normalized}` })
      if (!ptr?.userId) return null
      return findById(ptr.userId)
    }
    for (const u of memoryUsers.values()) {
      if (u.email === normalized) return u
    }
    return null
  }

  async function findById(id) {
    if (!id) return null
    if (ddb) {
      const item = await getItemConsistent(ddb, tableName, { pk: `user#${id}` })
      if (!item) return null
      return { ...item, _id: item.id || id, id: item.id || id }
    }
    return memoryUsers.get(id) || null
  }

  async function findByGoogleId(googleId) {
    if (!googleId) return null
    if (ddb) {
      const ptr = await getItemConsistent(ddb, tableName, { pk: `google#${googleId}` })
      if (!ptr?.userId) return null
      return findById(ptr.userId)
    }
    for (const u of memoryUsers.values()) {
      if (u.googleId === googleId) return u
    }
    return null
  }

  async function createUser(data) {
    const id = data._id || data.id || randomUUID()
    const email = String(data.email || '').toLowerCase().trim()
    const now = new Date().toISOString()
    const doc = {
      _id: id,
      id,
      name: String(data.name || '').trim().slice(0, 80),
      email,
      ...(data.passwordHash ? { passwordHash: data.passwordHash } : {}),
      ...(data.passwordSalt ? { passwordSalt: data.passwordSalt } : {}),
      ...(data.googleId ? { googleId: data.googleId } : {}),
      ...(data.avatar ? { avatar: data.avatar } : {}),
      provider: data.provider || 'local',
      state: typeof data.state === 'string' && data.state.trim() ? data.state.trim().slice(0, 60) : null,
      familyId: data.familyId || null,
      familyRole: data.familyRole || null,
      alexaHandle: data.alexaHandle || null,
      hasSeenDadiGreeting: Boolean(data.hasSeenDadiGreeting),
      createdAt: now,
      updatedAt: now,
    }
    if (ddb) {
      // Atomic email uniqueness pointer.
      try {
        await putItem(
          ddb,
          tableName,
          { pk: `email#${email}`, userId: id, createdAt: now },
          'attribute_not_exists(pk)'
        )
      } catch (error) {
        if (isConditionalFailure(error)) {
          const dup = new Error('EMAIL_EXISTS')
          dup.code = 'EMAIL_EXISTS'
          throw dup
        }
        throw error
      }
      try {
        await putItem(ddb, tableName, { pk: `user#${id}`, ...doc }, 'attribute_not_exists(pk)')
        if (doc.googleId) {
          await putItem(ddb, tableName, { pk: `google#${doc.googleId}`, userId: id, createdAt: now })
        }
      } catch (error) {
        await deleteItem(ddb, tableName, { pk: `email#${email}` }).catch(() => {})
        throw error
      }
      return doc
    }
    for (const u of memoryUsers.values()) {
      if (u.email === email) {
        const dup = new Error('EMAIL_EXISTS')
        dup.code = 'EMAIL_EXISTS'
        throw dup
      }
    }
    memoryUsers.set(id, doc)
    return doc
  }

  async function updateUser(id, patch) {
    if (ddb) {
      const existing = await findById(id)
      if (!existing) return null
      const updated = {
        ...existing,
        ...patch,
        _id: id,
        id,
        updatedAt: new Date().toISOString(),
      }
      await putItem(ddb, tableName, { pk: `user#${id}`, ...updated })
      if (patch.googleId) {
        await putItem(ddb, tableName, {
          pk: `google#${patch.googleId}`,
          userId: id,
          createdAt: updated.updatedAt,
        })
      }
      return updated
    }
    const existing = memoryUsers.get(id)
    if (!existing) return null
    const updated = { ...existing, ...patch, updatedAt: new Date().toISOString() }
    memoryUsers.set(id, updated)
    return updated
  }

  function issueSessionCookie(res, user) {
    const token = signToken(
      { uid: user.id || user._id, exp: Date.now() + SESSION_TTL_MS },
      secret
    )
    res.append(
      'Set-Cookie',
      serializeCookie(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite,
        secure: isSecure,
        maxAge: SESSION_TTL_MS / 1000,
      })
    )
  }

  function clearSessionCookie(res) {
    res.append(
      'Set-Cookie',
      serializeCookie(SESSION_COOKIE, '', {
        httpOnly: true,
        sameSite,
        secure: isSecure,
        maxAge: 0,
        expires: new Date(0),
      })
    )
  }

  function issueOAuthCookie(res, payload) {
    const token = signToken({ ...payload, exp: Date.now() + OAUTH_TTL_MS }, secret)
    res.append(
      'Set-Cookie',
      serializeCookie(OAUTH_COOKIE, token, {
        httpOnly: true,
        sameSite,
        secure: isSecure,
        maxAge: OAUTH_TTL_MS / 1000,
      })
    )
  }

  function clearOAuthCookie(res) {
    res.append(
      'Set-Cookie',
      serializeCookie(OAUTH_COOKIE, '', {
        httpOnly: true,
        sameSite,
        secure: isSecure,
        maxAge: 0,
        expires: new Date(0),
      })
    )
  }

  async function getSessionUser(req) {
    const cookies = parseCookies(req.headers?.cookie || '')
    const token = cookies[SESSION_COOKIE]
    if (!token) return null
    const payload = verifyToken(token, secret)
    if (!payload?.uid) return null
    const user = await findById(payload.uid)
    return publicUser(user)
  }

  function readOAuthState(req) {
    const cookies = parseCookies(req.headers?.cookie || '')
    return verifyToken(cookies[OAUTH_COOKIE], secret)
  }

  async function requireAuth(req, res, next) {
    const user = await getSessionUser(req)
    if (!user) return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Please sign in first.' })
    req.user = user
    next()
  }

  return {
    findByEmail,
    findById,
    findByGoogleId,
    createUser,
    updateUser,
    issueSessionCookie,
    clearSessionCookie,
    issueOAuthCookie,
    clearOAuthCookie,
    getSessionUser,
    readOAuthState,
    requireAuth,
    secret,
  }
}
