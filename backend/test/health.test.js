import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readConfig } from '../src/config/env.js'
import { createApp } from '../src/app.js'

async function serve(t, handler) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${server.address().port}`
}

const workerHealth = { service: 'ai-worker', mode: 'local', aws: 'disabled', status: 'ok' }

test('configuration defaults to local and rejects invalid settings', () => {
  const config = readConfig({})
  assert.equal(config.port, 5000)
  assert.equal(config.awsRegion, 'ap-southeast-2')
  assert.equal(config.workerUrl, 'http://127.0.0.1:8000')
  assert.throws(() => readConfig({ APP_MODE: 'aws' }))
  assert.throws(() => readConfig({ APP_MODE: 'aws', AWS_REGION: 'other' }), /ap-southeast-2/)
  assert.throws(() => readConfig({ APP_MODE: 'aws', AWS_DEFAULT_REGION: 'other' }), /ap-southeast-2/)
  assert.throws(() => readConfig({ APP_MODE: 'aws', BEDROCK_MODEL_ID: 'other' }), /Sydney/)
  assert.throws(() => readConfig({ PORT: '0' }))
  assert.throws(() => readConfig({ WORKER_URL: 'file:///test' }))
  assert.throws(() => readConfig({ WORKER_URL: 'invalid' }), /WORKER_URL/)
  assert.throws(() => readConfig({ HEALTH_TIMEOUT_MS: '-1' }))
})

test('liveness does not depend on the worker and errors are JSON', async t => {
  const api = await serve(t, createApp(readConfig({})))
  const health = await fetch(api + '/health')
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { ...workerHealth, service: 'backend' })
  const missing = await fetch(api + '/api/no-such-route')
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'Route not found' })
})

test('readiness checks the worker and skips an unconfigured database', async t => {
  const workerUrl = await serve(t, (req, res) => {
    res.statusCode = req.url === '/health' ? 200 : 404
    res.end(JSON.stringify(workerHealth))
  })
  const api = await serve(t, createApp({ ...readConfig({}), workerUrl }))
  const response = await fetch(api + '/api/health')
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).checks, {
    worker: 'ok',
    s3: 'disabled',
    recipesTable: 'disabled',
    playbackStateTable: 'disabled',
  })
})

for (const [expected, handler] of [
  ['invalid', (_req, res) => res.end('{"status":"ok"}')],
  ['unavailable', (_req, res) => res.writeHead(500).end('private error')],
  ['timeout', () => {}],
]) {
  test(`worker ${expected} produces 503 without disclosing internals`, async t => {
    const workerUrl = await serve(t, handler)
    const api = await serve(t, createApp({ ...readConfig({}), workerUrl, timeoutMs: 200 }))
    const response = await fetch(api + '/api/health')
    assert.equal(response.status, 503)
    const data = await response.json()
    assert.equal(data.status, 'degraded')
    assert.equal(data.checks.worker, expected)
    assert.doesNotMatch(JSON.stringify(data), /private error|127\.0\.0\.1/)
  })
}

test('local readiness skips AWS table probes when mode is local', async t => {
  const workerUrl = await serve(t, (_req, res) => res.end(JSON.stringify(workerHealth)))
  const config = readConfig({ HEALTH_TIMEOUT_MS: '300' })
  const api = await serve(t, createApp({ ...config, workerUrl }))
  const response = await fetch(api + '/api/health')
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).checks, {
    worker: 'ok',
    s3: 'disabled',
    recipesTable: 'disabled',
    playbackStateTable: 'disabled',
  })
})
