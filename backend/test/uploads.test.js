import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { S3Client } from '@aws-sdk/client-s3'
import { validUpload, uploadService, inspectMedia } from '../src/services/uploads.js'

const config = { bucket: 'test-bucket', family: 'one', awsRegion: 'ap-southeast-2',
  postSeconds: 90, maxBytes: 1024, maxSeconds: 60 }
const job = { id: 'a'.repeat(32), type: 'video/mp4', sha256: 'a'.repeat(64), size: 432, language: 'en-IN' }

test('the single-profile worker template matches Sydney and project key prefixes', () => {
  const path = new URL('../../infrastructure/phase2/worker.json', import.meta.url)
  const { Statement } = JSON.parse(readFileSync(path, 'utf8'))
  const bucket = 'arn:aws:s3:::andaaz-se-media-728501498855'
  for (const statement of Statement) {
    assert.equal(statement.Condition.StringEquals['aws:RequestedRegion'], 'ap-southeast-2')
    assert.ok(![statement.Action].flat().includes('iam:PassRole'))
  }
  for (const prefix of ['clips', 'results']) {
    const objects = Statement.find(s => s.Resource === bucket + '/' + prefix + '/*')
    for (const operation of ['s3:GetObject', 's3:PutObject', 's3:DeleteObject']) {
      assert.ok(objects.Action.includes(operation))
    }
  }
  const start = Statement.find(s => s.Action === 'transcribe:StartTranscriptionJob')
  assert.equal(start.Condition.StringLike['transcribe:OutputKey'], 'results/*')
  assert.ok(Statement.some(s => s.Resource.endsWith(':transcription-job/andaaz-*')))
})

test('reject malformed metadata, non-MP4, unsupported languages and large files', () => {
  assert.equal(validUpload(job, 1024), true)
  for (const change of [{ size: 0 }, { size: 2048 }, { type: 'text/plain' },
    { size: '432' }, { language: 'auto' }, { sha256: 'bad' }]) {
    assert.equal(validUpload({ ...job, ...change }, 1024), false)
  }
})

test('real SDK signs exact size, type, private key and checksum without contacting AWS', async () => {
  const client = new S3Client({ region: config.awsRegion, credentials: {
    accessKeyId: randomBytes(10).toString('hex'), secretAccessKey: randomBytes(20).toString('hex'),
  } })
  const { fields, url } = await uploadService(config, client).sign(job)
  const policy = JSON.parse(Buffer.from(fields.Policy, 'base64'))
  assert.match(url, /^https:\/\/test-bucket\.s3\.ap-southeast-2\.amazonaws\.com\/?$/)
  assert.ok(Date.parse(policy.expiration) - Date.now() <= 90000)
  assert.ok(Date.parse(policy.expiration) > Date.now())
  for (const condition of [['content-length-range', 432, 432], { 'Content-Type': 'video/mp4' },
    { key: 'clips/one/' + job.id + '.mp4' }, { 'x-amz-checksum-sha256': Buffer.from(job.sha256, 'hex').toString('base64') }]) {
    assert.ok(policy.conditions.some(c => JSON.stringify(c) === JSON.stringify(condition)))
  }
})

test('reject a mismatched S3 checksum before reading media', async () => {
  const storage = uploadService(config, { send: async () => ({
    ContentLength: 432, ContentType: job.type, ETag: 'abc', ChecksumSHA256: 'wrong',
  }) })
  await assert.rejects(storage.verify(job), /UPLOAD_MISMATCH/)
})

test('reject a spoofed MP4 using the actual media parser', async () => {
  const bytes = Buffer.from('not a recording')
  await assert.rejects(inspectMedia(bytes.length, () => bytes, 60), /INVALID_MEDIA/)
})
