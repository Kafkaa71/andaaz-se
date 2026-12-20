import express from 'express'

const ERROR_STATUS = {
  INVALID_FAMILY_NAME: [400, 'Please enter a family kitchen name.'],
  INVALID_INVITE_CODE: [400, 'Enter a valid 6-character invite code.'],
  ALREADY_IN_FAMILY: [409, 'You are already part of a family kitchen.'],
  INVITE_NOT_FOUND: [404, 'That invite code was not found or expired.'],
  FAMILY_NOT_FOUND: [404, 'Family kitchen not found.'],
  NOT_IN_FAMILY: [404, 'You are not in a family kitchen yet.'],
  OWNER_REQUIRED: [403, 'Only the family owner can do that.'],
  OWNER_CANNOT_LEAVE: [409, 'Remove other members before leaving as owner.'],
}

function sendFamilyError(res, err) {
  const entry = ERROR_STATUS[err?.code || err?.message]
  if (entry) return res.status(entry[0]).json({ error: err.code || err.message, message: entry[1] })
  return res.status(500).json({ error: 'FAMILY_ERROR', message: 'Could not update family kitchen right now.' })
}

export function familyRoutes(authStore, familyStore) {
  const router = express.Router()
  router.use(express.json({ limit: '16kb' }))
  router.use(authStore.requireAuth)
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  router.get('/', async (req, res) => {
    try {
      const family = await familyStore.getUserFamily(req.user.id)
      return res.json({ family })
    } catch (err) {
      return sendFamilyError(res, err)
    }
  })

  router.post('/', async (req, res) => {
    try {
      const family = await familyStore.createFamily(req.user, {
        name: req.body?.name,
        alexaHandleId: req.body?.alexaHandleId,
      })
      return res.status(201).json({ family })
    } catch (err) {
      return sendFamilyError(res, err)
    }
  })

  router.post('/join', async (req, res) => {
    try {
      const family = await familyStore.joinFamily(req.user, req.body?.inviteCode || req.body?.code)
      return res.json({ family })
    } catch (err) {
      return sendFamilyError(res, err)
    }
  })

  router.post('/invite/regenerate', async (req, res) => {
    try {
      const family = await familyStore.regenerateInvite(req.user.id)
      return res.json({ family })
    } catch (err) {
      return sendFamilyError(res, err)
    }
  })

  router.patch('/', async (req, res) => {
    try {
      const family = await familyStore.updateFamily(req.user.id, {
        name: req.body?.name,
        alexaHandleId: req.body?.alexaHandleId,
      })
      return res.json({ family })
    } catch (err) {
      return sendFamilyError(res, err)
    }
  })

  router.delete('/members/:userId', async (req, res) => {
    try {
      const result = await familyStore.removeMember(req.user.id, req.params.userId)
      return res.json({ ok: true, ...result })
    } catch (err) {
      return sendFamilyError(res, err)
    }
  })

  return router
}
