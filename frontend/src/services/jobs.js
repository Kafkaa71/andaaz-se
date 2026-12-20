import axios from 'axios'
import { API_CREDENTIALS, apiUrl } from './api'

const api = axios.create({
  baseURL: apiUrl('/api'),
  withCredentials: API_CREDENTIALS === 'include',
  timeout: 30000,
})

export async function requestJob(token, path = '', method = 'GET', data, signal) {
  const response = await api.request({
    timeout: (path.endsWith('/visual') || path.endsWith('/motion') || path.endsWith('/combined') || path.endsWith('/english')) ? 220000 : path.endsWith('/recipe') ? 80000 : 30000,
    url: '/jobs' + path, method, data, signal,
    headers: token && token !== 'session' ? { Authorization: 'Bearer ' + token } : {},
  })
  return response.data
}

export async function submitVideo(token, file, language, progress, signal, meta = {}) {
  progress('Checking the clip…')
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  progress('Checking Sydney Transcribe access…')
  const { job, upload } = await requestJob(token, '/uploads', 'POST', {
    size: file.size,
    type: file.type,
    language,
    sha256,
    ...(meta.title?.trim() ? { title: meta.title.trim() } : {}),
    ...(meta.description?.trim() ? { description: meta.description.trim() } : {}),
    ...(meta.visibility ? { visibility: meta.visibility } : {}),
  }, signal)
  if (upload) {
    const form = new FormData()
    for (const [name, value] of Object.entries(upload.fields)) form.append(name, value)
    form.append('file', file, 'source.mp4')
    // Do not forward our local access token or original filename to S3.
    try {
      await axios.post(upload.url, form, {
        signal, timeout: 300000, withCredentials: false,
        onUploadProgress: event => progress(event.total ?
          'Uploading ' + Math.round(100 * event.loaded / event.total) + '%' : 'Uploading…'),
      })
    } catch {
      throw new Error('S3_UPLOAD')
    }
    return requestJob(token, '/' + job.id + '/confirm', 'POST', undefined, signal)
  }
  return requestJob(token, '/' + job.id, 'GET', undefined, signal)
}

const messages = {
  INVALID_READING: 'Use a time inside the clip and a valid weight or temperature.',
  INVALID_VISUAL: 'The visual result could not be verified. Your existing recipe is unchanged.',
  INVALID_REVIEW: 'Enter a title, at least one line and valid timestamps within the clip.',
  STALE_REVIEW: 'The recipe changed. Refresh before editing again.',
  INVALID_RECIPE: 'Nova Lite could not identify a valid recipe. Your transcript is still available.',
  LLM_UNAVAILABLE: "Dadi's AI helper is temporarily busy. Your clip is saved — please try again shortly.",
  GEMINI_UNAVAILABLE: "Dadi's AI helper is temporarily unavailable. Your clip is saved — please try again shortly.",
  GEMINI_ERROR: 'Could not finish analyzing this clip right now. Please try again.',
  BEDROCK_VALIDATION_MODEL: 'Bedrock Converse ValidationException. AWS rejected the model or inference configuration in this region. Your transcript is saved.',
  BEDROCK_VALIDATION_IMAGE: 'Bedrock Converse ValidationException. AWS rejected the video image. Your transcript is saved.',
  BEDROCK_VALIDATION_SIZE: 'Bedrock Converse ValidationException. The request exceeded a size limit. Your transcript is saved.',
  BEDROCK_VALIDATION_CONTENT: 'Bedrock Converse ValidationException. AWS rejected the message format. Your transcript is saved.',
  CLIP_DOWNLOAD: 'S3 clip download failed before analysis. Check the connection and try the frame preview.',
  BEDROCK_TIMEOUT: 'Bedrock Converse timed out waiting for a response. AWS may have processed the request. No automatic retry was made.',
  BEDROCK_CONNECTION: 'Bedrock Converse connection failed. Check network or proxy access to Bedrock Runtime.',
  BEDROCK_TLS: 'Bedrock Converse failed TLS verification. Check the worker certificate configuration.',
  BEDROCK_AUTH: 'Bedrock Converse could not load AWS credentials. Refresh the worker profile.',
  BEDROCK_REQUEST: 'The AWS SDK rejected the Converse request before sending it.',
  BEDROCK_UNAVAILABLE: 'Bedrock Converse was unavailable. Your transcript is saved.',
  TRANSCRIBE_DELETE_DENIED: 'S3 accepted both deletions. Allow transcribe:DeleteTranscriptionJob for this job, then retry Delete.',
  UNAUTHORIZED: 'Sign in again or check the development code. It changes when the local server restarts.',
  TRANSCRIBE_POLICY: 'The AWS project policy blocks Amazon Transcribe. Check the Paid plan and service permissions. No video was uploaded.',
  AWS_ACCESS: 'AWS denied access. Check the project plan and permissions for this operation.',
  WORKER_CONFIG: 'The API and worker need the same Sydney bucket settings.',
  S3_UPLOAD: 'Upload could not be confirmed. Check S3 POST permissions and CORS for this browser origin.',
  INVALID_MEDIA: 'Choose an MP4 with a video track (and optional mono or stereo audio).',
  MISSING_OBJECT: 'The stored video is no longer available. Delete this job and upload again.',
  TOO_LONG: 'This clip exceeds the configured duration limit.',
  UPLOAD_MISMATCH: 'The stored video did not match the selected file.',
  TRANSCRIPTION_FAILED: 'Transcribe could not process the audio. Check the recording before resubmitting.',
  TRANSCRIPTION_TIMEOUT: 'Polling timed out. Retry to check the original job.',
  JOB_ACTIVE: 'This job is still processing. Wait for it to finish before deleting it.',
  TRANSLATION_UNAVAILABLE: 'English translation is unavailable. Original speech is preserved.',
  INVALID_TRANSCRIPT: 'The result could not be validated. No transcript is being displayed.',
  AWS_REJECTED: 'AWS rejected this request. Check the recording format, permissions and job state.',
}

export function jobMessage(error) {
  const code = error?.response?.data?.error ?? error?.message ?? error
  if (/^BEDROCK_[A-Za-z]+Exception$/.test(code)) return 'Bedrock Converse failed with ' + code.slice(8) + '. Your transcript is saved.'
  return messages[code] ?? 'Could not complete this operation. Check the API and worker, then try again.'
}
