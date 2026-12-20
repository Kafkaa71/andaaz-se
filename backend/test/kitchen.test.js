import assert from 'node:assert/strict'
import test from 'node:test'
import { membership } from '../src/services/accounts.js'
import { readConfig } from '../src/config/env.js'
import alexa from '../../alexa/index.cjs'
import ingest from '../../iot/ingest.cjs'

test('one family group is required', () => {
  assert.equal(membership({ 'cognito:groups': ['family-one', 'user'] }), 'one')
  assert.throws(() => membership({}))
  assert.throws(() => membership({ 'cognito:groups': ['family-one', 'family-two'] }))
  assert.throws(() => readConfig({ APP_MODE: 'aws', NODE_ENV: 'production' }))
})

test('Alexa links accounts, checks skill identity and navigates a single recipe', async t => {
  process.env.SKILL_ID = 'test'
  process.env.API_ORIGIN = 'https://example.invalid'
  const system = { application: { applicationId: 'test' }, user: {} }
  const event = { context: { System: system }, request: { type: 'LaunchRequest' } }
  await assert.rejects(alexa.handler({}))
  assert.equal((await alexa.handler(event)).response.card.type, 'LinkAccount')
  system.user.accessToken = 'example'
  t.mock.method(global, 'fetch', async url => {
    assert.equal(url.pathname, '/api/voice')
    return Response.json({ id: '1', title: 'Tea', ingredients: ['Water'], steps: ['Boil', 'Serve'] })
  })
  const first = await alexa.handler(event)
  assert.match(first.response.outputSpeech.text, /Boil/)
  event.session = { attributes: first.sessionAttributes }
  event.request = { type: 'IntentRequest', intent: { name: 'AMAZON.NextIntent' } }
  const second = await alexa.handler(event)
  assert.match(second.response.outputSpeech.text, /Serve/)
  event.session.attributes = second.sessionAttributes
  assert.equal((await alexa.handler(event)).response.shouldEndSession, true)
  event.request.intent.name = 'IngredientsIntent'
  assert.equal((await alexa.handler(event)).response.outputSpeech.text, 'Water')
  event.request.intent.name = 'AMAZON.PreviousIntent'
  assert.match((await alexa.handler(event)).response.outputSpeech.text, /Boil/)
})

test('sensor bridge forwards only measurement fields over HTTPS', async t => {
  process.env.INGEST_TOKEN = 'test'
  process.env.API_ORIGIN = 'https://example.invalid'
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/api/readings')
    assert.deepEqual(JSON.parse(options.body), { grams: 3 })
    return new Response(null, { status: 201 })
  })
  await ingest.handler({ grams: 3, unrelated: 'ignore' })
})

test('production rejects local codes and unlinked callers and initiates PKCE', async t => {
  const { createApp } = await import('../src/app.js')
  const { once } = await import('node:events')
  const config = readConfig({ APP_MODE: 'aws', NODE_ENV: 'production', HOST: '0.0.0.0',
    PUBLIC_ORIGIN: 'https://example.invalid', COGNITO_POOL: 'ap-southeast-2_Example',
    COGNITO_DOMAIN: 'https://example.auth.ap-southeast-2.amazoncognito.com', COGNITO_CLIENT: 'web',
    ALEXA_CLIENT: 'voice', S3_BUCKET_NAME: 'test-bucket',
    WORKER_TOKEN: crypto.randomUUID(), INGEST_TOKEN: crypto.randomUUID() })
  assert.equal(config.profile, undefined)
  const server = createApp(config).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const root = 'http://127.0.0.1:' + server.address().port
  const get = path => fetch(root + path, { redirect: 'manual', headers: { Authorization: 'Bearer invalid' } })
  assert.equal((await get('/api/jobs')).status, 401)
  assert.equal((await get('/api/voice')).status, 401)
  assert.equal((await fetch(root + '/api/readings', { method: 'POST' })).status, 401)
  assert.equal((await fetch(root + '/api/jobs/uploads', { method: 'POST' })).status, 403)
  assert.equal((await get('/auth/callback?state=fake')).status, 400)
  const login = await get('/auth/login')
  assert.equal(login.status, 302)
  assert.match(login.headers.get('set-cookie'), /HttpOnly; Secure/)
  assert.equal(new URL(login.headers.get('location')).searchParams.get('code_challenge_method'), 'S256')
})
