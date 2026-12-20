// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import axios from 'axios'
import { jobMessage, requestJob, submitVideo } from './jobs'

const request = vi.hoisted(() => vi.fn())
vi.mock('axios', () => ({ default: { create: () => ({ request }), post: vi.fn() } }))
const file = new File(['abc'], 'private-name.mp4', { type: 'video/mp4' })

afterEach(() => vi.resetAllMocks())

it('keeps the local access code and original filename out of the signed upload', async () => {
  const job = { id: 'first', status: 'UPLOADING' }
  request.mockResolvedValueOnce({ data: { job, upload: {
    url: 'https://upload.example', fields: { key: 'clips/one/first.mp4', signature: 'test-only' },
  } } }).mockResolvedValueOnce({ data: job })
  axios.post.mockResolvedValue({})
  await submitVideo('local-only', file, 'hi-IN', vi.fn())
  const first = request.mock.calls[0][0]
  expect(first.data.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  expect(first.headers.Authorization).toBe('Bearer local-only')
  const [url, form, options] = axios.post.mock.calls[0]
  expect(url).toBe('https://upload.example')
  expect([...form.keys()]).toEqual(['key', 'signature', 'file'])
  expect(form.get('file').name).toBe('source.mp4')
  expect(options.headers).toBeUndefined()
  expect(options.withCredentials).toBe(false)
  expect(request.mock.calls[1][0].url).toBe('/jobs/first/confirm')
})

it('never posts a file after a project denial or a cache hit', async () => {
  const denied = { response: { data: { error: 'TRANSCRIBE_POLICY' } } }
  request.mockRejectedValueOnce(denied)
  await expect(submitVideo('local', file, 'hi-IN', vi.fn())).rejects.toBe(denied)
  expect(jobMessage(denied)).toContain('No video was uploaded')
  const job = { id: 'first', status: 'COMPLETED' }
  request.mockResolvedValueOnce({ data: { job } }).mockResolvedValueOnce({ data: job })
  expect(await submitVideo('local', file, 'hi-IN', vi.fn())).toEqual(job)
  expect(axios.post).not.toHaveBeenCalled()
})

it('omits Authorization header when token is empty or session', async () => {
  request.mockResolvedValue({ data: { ok: true } })
  await requestJob('', '/123', 'GET')
  expect(request.mock.calls[0][0].headers).toEqual({})
  await requestJob('session', '/123', 'GET')
  expect(request.mock.calls[1][0].headers).toEqual({})
  await requestJob('real-token', '/123', 'GET')
  expect(request.mock.calls[2][0].headers).toEqual({ Authorization: 'Bearer real-token' })
})
