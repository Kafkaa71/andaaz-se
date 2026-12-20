import { S3Client, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand, GetBucketLocationCommand } from '@aws-sdk/client-s3'
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts'
import { createPresignedPost } from '@aws-sdk/s3-presigned-post'
import { mediaInfoFactory } from 'mediainfo.js'

export class JobError extends Error {
  constructor(code, retryable = false, detail = undefined, upstreamStatus = undefined) {
    super(code)
    this.retryable = retryable
    if (detail !== undefined) this.detail = detail
    if (upstreamStatus !== undefined) this.upstreamStatus = upstreamStatus
  }
}

function awsOptions(config) {
  return { region: config.awsRegion, profile: config.profile, maxAttempts: 2 }
}

export async function callerIdentity(config) {
  const sts = new STSClient(awsOptions(config))
  try {
    const identity = await sts.send(new GetCallerIdentityCommand({}), { abortSignal: AbortSignal.timeout(10000) })
    return { account: identity.Account, region: await sts.config.region() }
  } finally {
    sts.destroy()
  }
}

export async function checkSydney(config) {
  const { account } = await callerIdentity(config)
  const expectedAccount = config.awsAccountId || '728501498855'
  if (account !== expectedAccount) throw new JobError('AWS_ACCESS')
  const s3 = new S3Client(awsOptions(config))
  try {
    const location = await s3.send(new GetBucketLocationCommand({ Bucket: config.bucket }),
      { abortSignal: AbortSignal.timeout(10000) })
    if (location.LocationConstraint !== config.awsRegion) throw new JobError('WRONG_BUCKET_REGION')
  } finally {
    s3.destroy()
  }
}

export function validUpload({ size, sha256, language, type }, maxBytes) {
  return Number.isSafeInteger(size) && size > 0 && size <= maxBytes &&
    typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256) &&
    ['hi-IN', 'en-IN'].includes(language) && type === 'video/mp4'
}

export async function inspectMedia(size, readChunk, maxSeconds) {
  const parser = await mediaInfoFactory()
  try {
    const { media } = await parser.analyzeData(size, readChunk)
    const tracks = media?.track ?? []
    const container = tracks.find(track => track['@type'] === 'General')
    const audio = tracks.find(track => track['@type'] === 'Audio')
    const video = tracks.find(track => track['@type'] === 'Video')
    const hasValidAudio = !audio || (audio.Channels <= 2 && audio.SamplingRate >= 8000 && audio.SamplingRate <= 48000)
    if (container?.Format !== 'MPEG-4' || container.CodecID === 'qt  ' ||
        (!video && !audio) || !hasValidAudio || !Number.isFinite(container.Duration) || container.Duration <= 0) {
      throw new JobError('INVALID_MEDIA')
    }
    if (tracks.some(track => track.Duration > maxSeconds)) throw new JobError('TOO_LONG')
    return { duration: container.Duration, hasAudio: Boolean(audio), ...(!video && {hasVideo:false}) }
  } finally {
    parser.close()
  }
}

export function uploadService(config, client = new S3Client(awsOptions(config))) {
  const object = job => ({ Bucket: config.bucket, Key: `clips/${config.family}/${job.id}.mp4` })
  const checksum = job => Buffer.from(job.sha256, 'hex').toString('base64')

  return {
    sign(job) {
      // The SDK adds exact-match policy conditions for every Fields entry and Key.
      return createPresignedPost(client, {
        ...object(job),
        Expires: config.postSeconds,
        Fields: {
          'Content-Type': 'video/mp4',
          'x-amz-checksum-algorithm': 'SHA256',
          'x-amz-checksum-sha256': checksum(job),
        },
        Conditions: [['content-length-range', job.size, job.size]],
      })
    },

    async verify(job) {
      const target = object(job)
      const signal = AbortSignal.timeout(45000)
      const head = await client.send(new HeadObjectCommand({
        ...target, ChecksumMode: 'ENABLED',
      }), { abortSignal: signal })
      if (head.ContentLength !== job.size || head.ContentLength > config.maxBytes ||
          head.ContentType !== 'video/mp4' || head.ChecksumSHA256 !== checksum(job) || !head.ETag) {
        throw new JobError('UPLOAD_MISMATCH')
      }

      // Read only the ranges requested by the media parser. Pin every read to the verified ETag.
      let reads = 0
      const readChunk = async (length, offset) => {
        if (++reads > 64 || offset < 0 || !Number.isSafeInteger(offset)) throw new JobError('INVALID_MEDIA')
        if (offset >= job.size || !length) return new Uint8Array()
        const end = Math.min(job.size, offset + length) - 1
        const response = await client.send(new GetObjectCommand({
          ...target, IfMatch: head.ETag, Range: `bytes=${offset}-${end}`,
        }), { abortSignal: signal })
        return response.Body.transformToByteArray()
      }
      return inspectMedia(job.size, readChunk, config.maxSeconds)
    },

    async remove(job) {
      await client.send(new DeleteObjectCommand(object(job)), { abortSignal: AbortSignal.timeout(15000) })
    },
  }
}
