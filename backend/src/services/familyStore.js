import { randomBytes, randomUUID } from 'node:crypto'
import {
  batchGetConsistent,
  createDynamoClient,
  deleteItem,
  getItemConsistent,
  putItem,
} from './dynamo.js'

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MAX_MEMBERS = 50

function isConditionalFailure(error) {
  return error?.name === 'ConditionalCheckFailedException'
}

export function generateInviteCode() {
  const bytes = randomBytes(6)
  let code = ''
  for (let i = 0; i < 6; i++) {
    code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length]
  }
  return code
}

export function normalizeAlexaHandle(raw, fallback = 'shared_arpit_dadi') {
  const cleaned = String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
  return cleaned || fallback
}

export function createFamilyStore(config, authStore, docClient = null) {
  const tableName = config.recipeTable || 'andaaz-se-recipes'
  const useDynamo = Boolean(docClient) || config.mode === 'aws'
  const ddb = docClient || (useDynamo ? createDynamoClient(config) : null)

  // Local-only fallback for non-AWS unit tests.
  const localFamilies = new Map()
  const localInvites = new Map()
  const localMembers = new Map()

  async function mutateMemberIndex(familyId, fn) {
    if (!ddb) {
      const existing = localMembers.get(familyId) || []
      const next = fn(existing).slice(0, MAX_MEMBERS)
      localMembers.set(familyId, next)
      return next
    }
    const idxPk = `members#index#${familyId}`
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await getItemConsistent(ddb, tableName, { pk: idxPk })
      const existing = Array.isArray(current?.ids) ? current.ids : []
      const rev = Number(current?.rev || 0)
      const nextIds = fn(existing).slice(0, MAX_MEMBERS)
      try {
        await putItem(
          ddb,
          tableName,
          { pk: idxPk, ids: nextIds, rev: rev + 1, updatedAt: new Date().toISOString() },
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

  async function reserveInviteCode(familyId) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = generateInviteCode()
      if (!ddb) {
        if (!localInvites.has(code)) {
          localInvites.set(code, { inviteCode: code, familyId, createdAt: new Date().toISOString() })
          return code
        }
        continue
      }
      try {
        await putItem(
          ddb,
          tableName,
          { pk: `invite#${code}`, inviteCode: code, familyId, createdAt: new Date().toISOString() },
          'attribute_not_exists(pk)'
        )
        return code
      } catch (error) {
        if (!isConditionalFailure(error)) throw error
      }
    }
    throw new Error('INVITE_GENERATION_FAILED')
  }

  async function getFamilyById(familyId) {
    if (!familyId) return null
    if (!ddb) return localFamilies.get(familyId) || null
    const item = await getItemConsistent(ddb, tableName, { pk: `family#${familyId}` })
    if (!item) return null
    const { pk: _pk, ...clean } = item
    return clean
  }

  async function listMembers(familyId) {
    if (!familyId) return []
    if (!ddb) {
      const ids = localMembers.get(familyId) || []
      const list = []
      for (const uid of ids) {
        const u = await authStore.findById(uid)
        if (u) {
          list.push({
            userId: uid,
            name: u.name,
            email: u.email,
            avatar: u.avatar || null,
            state: u.state || null,
            role: u.familyRole || 'member',
          })
        }
      }
      return list
    }
    const idx = await getItemConsistent(ddb, tableName, { pk: `members#index#${familyId}` })
    const ids = Array.isArray(idx?.ids) ? idx.ids : []
    if (!ids.length) return []
    const items = await batchGetConsistent(
      ddb,
      tableName,
      ids.map((uid) => ({ pk: `member#${familyId}#${uid}` }))
    )
    const byId = new Map(items.map((m) => [m.userId, m]))
    const result = []
    for (const uid of ids) {
      const m = byId.get(uid)
      if (!m) continue
      result.push({
        userId: m.userId,
        name: m.name,
        email: m.email,
        avatar: m.avatar || null,
        state: m.state || null,
        role: m.role || 'member',
        joinedAt: m.joinedAt,
      })
    }
    return result
  }

  async function getUserFamily(userId) {
    const user = await authStore.findById(userId)
    if (!user?.familyId) return null
    const family = await getFamilyById(user.familyId)
    if (!family) return null
    const members = await listMembers(family.familyId)
    return { ...family, members, myRole: user.familyRole || (family.ownerId === userId ? 'owner' : 'member') }
  }

  async function createFamily(user, { name, alexaHandleId } = {}) {
    const existingUser = await authStore.findById(user.id)
    if (existingUser?.familyId) {
      const existing = await getFamilyById(existingUser.familyId)
      if (existing) {
        const err = new Error('ALREADY_IN_FAMILY')
        err.code = 'ALREADY_IN_FAMILY'
        throw err
      }
    }
    const cleanName = String(name || '').trim().slice(0, 60)
    if (!cleanName) {
      const err = new Error('INVALID_FAMILY_NAME')
      err.code = 'INVALID_FAMILY_NAME'
      throw err
    }
    const familyId = randomUUID().replaceAll('-', '').slice(0, 16)
    const inviteCode = await reserveInviteCode(familyId)
    const handle = normalizeAlexaHandle(
      alexaHandleId || config.defaultAlexaHandleId || `family_${cleanName}_${familyId.slice(0, 4)}`,
      'shared_arpit_dadi'
    )
    const now = new Date().toISOString()
    const family = {
      familyId,
      name: cleanName,
      ownerId: user.id,
      inviteCode,
      alexaHandleId: handle,
      createdAt: now,
      updatedAt: now,
    }
    const member = {
      familyId,
      userId: user.id,
      role: 'owner',
      name: existingUser?.name || user.name,
      email: existingUser?.email || user.email,
      avatar: existingUser?.avatar || user.avatar || null,
      state: existingUser?.state || null,
      joinedAt: now,
    }
    if (ddb) {
      await putItem(ddb, tableName, { pk: `family#${familyId}`, ...family }, 'attribute_not_exists(pk)')
      await putItem(ddb, tableName, { pk: `member#${familyId}#${user.id}`, ...member })
    } else {
      localFamilies.set(familyId, family)
    }
    await mutateMemberIndex(familyId, (ids) => [user.id, ...ids.filter((x) => x !== user.id)])
    await authStore.updateUser(user.id, {
      familyId,
      familyRole: 'owner',
      alexaHandle: handle,
    })
    return { ...family, members: [member], myRole: 'owner' }
  }

  async function joinFamily(user, rawCode) {
    const code = String(rawCode || '').trim().toUpperCase()
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      const err = new Error('INVALID_INVITE_CODE')
      err.code = 'INVALID_INVITE_CODE'
      throw err
    }
    const existingUser = await authStore.findById(user.id)
    if (existingUser?.familyId) {
      const existing = await getFamilyById(existingUser.familyId)
      if (existing) {
        const err = new Error('ALREADY_IN_FAMILY')
        err.code = 'ALREADY_IN_FAMILY'
        throw err
      }
    }
    const invite = ddb
      ? await getItemConsistent(ddb, tableName, { pk: `invite#${code}` })
      : localInvites.get(code)
    if (!invite?.familyId) {
      const err = new Error('INVITE_NOT_FOUND')
      err.code = 'INVITE_NOT_FOUND'
      throw err
    }
    const family = await getFamilyById(invite.familyId)
    if (!family) {
      const err = new Error('FAMILY_NOT_FOUND')
      err.code = 'FAMILY_NOT_FOUND'
      throw err
    }
    const now = new Date().toISOString()
    const member = {
      familyId: family.familyId,
      userId: user.id,
      role: 'member',
      name: existingUser?.name || user.name,
      email: existingUser?.email || user.email,
      avatar: existingUser?.avatar || user.avatar || null,
      state: existingUser?.state || null,
      joinedAt: now,
    }
    if (ddb) {
      await putItem(ddb, tableName, { pk: `member#${family.familyId}#${user.id}`, ...member })
    }
    await mutateMemberIndex(family.familyId, (ids) => [...ids.filter((x) => x !== user.id), user.id])
    await authStore.updateUser(user.id, {
      familyId: family.familyId,
      familyRole: 'member',
      alexaHandle: family.alexaHandleId,
    })
    const members = await listMembers(family.familyId)
    return { ...family, members, myRole: 'member' }
  }

  async function regenerateInvite(userId) {
    const user = await authStore.findById(userId)
    if (!user?.familyId) throw Object.assign(new Error('NOT_IN_FAMILY'), { code: 'NOT_IN_FAMILY' })
    const family = await getFamilyById(user.familyId)
    if (!family || family.ownerId !== userId) {
      throw Object.assign(new Error('OWNER_REQUIRED'), { code: 'OWNER_REQUIRED' })
    }
    const newCode = await reserveInviteCode(family.familyId)
    const oldCode = family.inviteCode
    const updated = { ...family, inviteCode: newCode, updatedAt: new Date().toISOString() }
    if (ddb) {
      await putItem(ddb, tableName, { pk: `family#${family.familyId}`, ...updated })
      if (oldCode && oldCode !== newCode) {
        await deleteItem(ddb, tableName, { pk: `invite#${oldCode}` }).catch(() => {})
      }
    } else {
      localFamilies.set(family.familyId, updated)
      if (oldCode) localInvites.delete(oldCode)
    }
    const members = await listMembers(family.familyId)
    return { ...updated, members, myRole: 'owner' }
  }

  async function updateFamily(userId, patch = {}) {
    const user = await authStore.findById(userId)
    if (!user?.familyId) throw Object.assign(new Error('NOT_IN_FAMILY'), { code: 'NOT_IN_FAMILY' })
    const family = await getFamilyById(user.familyId)
    if (!family || family.ownerId !== userId) {
      throw Object.assign(new Error('OWNER_REQUIRED'), { code: 'OWNER_REQUIRED' })
    }
    const nextName = patch.name !== undefined ? String(patch.name).trim().slice(0, 60) : family.name
    if (!nextName) throw Object.assign(new Error('INVALID_FAMILY_NAME'), { code: 'INVALID_FAMILY_NAME' })
    const nextHandle = patch.alexaHandleId !== undefined
      ? normalizeAlexaHandle(patch.alexaHandleId, family.alexaHandleId)
      : family.alexaHandleId
    const updated = {
      ...family,
      name: nextName,
      alexaHandleId: nextHandle,
      updatedAt: new Date().toISOString(),
    }
    if (ddb) {
      await putItem(ddb, tableName, { pk: `family#${family.familyId}`, ...updated })
    } else {
      localFamilies.set(family.familyId, updated)
    }
    if (nextHandle !== family.alexaHandleId) {
      const members = await listMembers(family.familyId)
      for (const m of members) {
        await authStore.updateUser(m.userId, { alexaHandle: nextHandle })
      }
    }
    const members = await listMembers(family.familyId)
    return { ...updated, members, myRole: 'owner' }
  }

  async function removeMember(actorId, targetUserId) {
    const actor = await authStore.findById(actorId)
    if (!actor?.familyId) throw Object.assign(new Error('NOT_IN_FAMILY'), { code: 'NOT_IN_FAMILY' })
    const family = await getFamilyById(actor.familyId)
    if (!family) throw Object.assign(new Error('FAMILY_NOT_FOUND'), { code: 'FAMILY_NOT_FOUND' })
    const isOwner = family.ownerId === actorId
    if (!isOwner && actorId !== targetUserId) {
      throw Object.assign(new Error('OWNER_REQUIRED'), { code: 'OWNER_REQUIRED' })
    }
    const members = await listMembers(family.familyId)
    if (targetUserId === family.ownerId && members.length > 1) {
      throw Object.assign(new Error('OWNER_CANNOT_LEAVE'), { code: 'OWNER_CANNOT_LEAVE' })
    }
    if (ddb) {
      await deleteItem(ddb, tableName, { pk: `member#${family.familyId}#${targetUserId}` })
    }
    await mutateMemberIndex(family.familyId, (ids) => ids.filter((x) => x !== targetUserId))
    await authStore.updateUser(targetUserId, {
      familyId: null,
      familyRole: null,
      alexaHandle: null,
    })
    // If the sole owner leaves, remove the empty family & its invite code cleanly.
    if (targetUserId === family.ownerId && members.length <= 1) {
      if (ddb) {
        await deleteItem(ddb, tableName, { pk: `family#${family.familyId}` })
        if (family.inviteCode) {
          await deleteItem(ddb, tableName, { pk: `invite#${family.inviteCode}` }).catch(() => {})
        }
        await deleteItem(ddb, tableName, { pk: `members#index#${family.familyId}` }).catch(() => {})
      } else {
        localFamilies.delete(family.familyId)
        if (family.inviteCode) localInvites.delete(family.inviteCode)
        localMembers.delete(family.familyId)
      }
      return { dissolved: true }
    }
    return { dissolved: false, members: await listMembers(family.familyId) }
  }

  async function resolveAlexaHandleForUser(userId) {
    if (!userId) return config.defaultAlexaHandleId || 'shared_arpit_dadi'
    const user = await authStore.findById(userId)
    if (user?.familyId) {
      const family = await getFamilyById(user.familyId)
      if (family?.alexaHandleId) return family.alexaHandleId
    }
    return user?.alexaHandle || config.defaultAlexaHandleId || 'shared_arpit_dadi'
  }

  return {
    getFamilyById,
    getUserFamily,
    listMembers,
    createFamily,
    joinFamily,
    regenerateInvite,
    updateFamily,
    removeMember,
    resolveAlexaHandleForUser,
  }
}
