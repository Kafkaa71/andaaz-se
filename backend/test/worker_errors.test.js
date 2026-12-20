import test from 'node:test'
import assert from 'node:assert/strict'
import { workerClient } from '../src/services/worker.js'
import { JobError } from '../src/services/uploads.js'

const config = {
  workerUrl: 'http://127.0.0.1:8000',
  workerToken: 'x'.repeat(64),
  family: 'home',
  bucket: 'test-bucket',
  awsRegion: 'ap-southeast-2',
}

const job = {
  id: '0123456789abcdef0123456789abcdef',
  language: 'hi-IN',
  transcript: { text: 'hello', words: [] },
}

test('workerClient preserves structured LLM_UNAVAILABLE detail and upstreamStatus', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        detail: {
          code: 'LLM_UNAVAILABLE',
          message: 'AI extraction service temporarily unavailable (503) after 4 attempts.',
          upstreamStatus: 503,
          attempts: 4,
        },
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    )

  const client = workerClient(config)
  await assert.rejects(
    () => client('combined', job),
    (err) => {
      assert.ok(err instanceof JobError)
      assert.equal(err.message, 'LLM_UNAVAILABLE')
      assert.equal(err.retryable, true)
      assert.equal(err.upstreamStatus, 503)
      assert.match(err.detail, /temporarily unavailable/i)
      return true
    }
  )
})

test('workerClient handles non-JSON 502 responses cleanly', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () => new Response('<html>Bad Gateway</html>', { status: 502 })

  const client = workerClient(config)
  await assert.rejects(
    () => client('combined', job),
    (err) => {
      assert.ok(err instanceof JobError)
      assert.equal(err.message, 'WORKER_UNAVAILABLE')
      assert.equal(err.retryable, true)
      assert.equal(err.upstreamStatus, 502)
      return true
    }
  )
})

test('workerClient preserves legacy string GEMINI_ERROR detail', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ detail: 'GEMINI_ERROR' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    })

  const client = workerClient(config)
  await assert.rejects(
    () => client('combined', job),
    (err) => {
      assert.ok(err instanceof JobError)
      assert.equal(err.message, 'GEMINI_ERROR')
      assert.equal(err.upstreamStatus, 502)
      return true
    }
  )
})
