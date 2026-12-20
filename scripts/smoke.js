import assert from 'node:assert/strict'

const web = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173'
const api = process.env.API_ORIGIN ?? 'http://127.0.0.1:5000'
const worker = process.env.WORKER_ORIGIN ?? 'http://127.0.0.1:8000'
let mode

async function check(url, service) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) })
  assert.equal(response.status, 200, `${url} returned HTTP ${response.status}`)
  const data = await response.json()
  assert.equal(data.service, service)
  assert.equal(data.status, 'ok')
  mode ??= data.mode
  assert.ok(['local', 'aws'].includes(mode))
  assert.equal(data.mode, mode)
  assert.equal(data.aws, mode === 'aws' ? 'configured' : 'disabled')
  console.log('OK', url, data.checks ?? service)
  return data
}

try {
  const page = await fetch(web, { signal: AbortSignal.timeout(5000) })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /<title>Andaaz Se/)
  console.log('OK', web)
  await check(worker + '/health', 'ai-worker')
  await check(api + '/health', 'backend')
  for (const origin of [api, web]) {
    const result = await check(origin + '/api/health', 'backend')
    assert.equal(result.checks.worker, 'ok')
    assert.ok(['disabled', 'ok'].includes(result.checks.mongodb))
    if (mode === 'aws') {
      assert.equal(result.region, 'ap-southeast-2')
      assert.equal(result.checks.mongodb, 'ok')
      assert.equal((await fetch(origin + '/api/jobs')).status, 401)
    }
  }
} catch (error) {
  console.error('Smoke check failed. Start the three services first.', error.message, error.cause?.code ?? '')
  process.exitCode = 1
}
