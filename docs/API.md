# Phase 2 API

Everything binds to loopback during native development. Vite proxies `/api` to Express. Authentication uses a development session token that represents the one server-configured family. Do not publish this local development boundary.

## Public health checks

| Method | Address | Purpose |
| --- | --- | --- |
| GET | `http://127.0.0.1:8000/health` | FastAPI liveness |
| GET | `http://127.0.0.1:5000/health` | Express liveness |
| GET | `http://127.0.0.1:5000/api/health` | Worker and MongoDB readiness |
| GET | `http://127.0.0.1:5173/api/health` | Vite proxy to the same readiness check |

Readiness returns 200 for a matching worker and a healthy or disabled database. It returns 503 and `status=degraded` on failure. Worker checks distinguish `invalid`, `timeout` and `unavailable`. The mode fields are `local/disabled` or `aws/configured`. Sydney mode also returns region, language, maxBytes and maxSeconds. Health does not call AWS.

## Protected job endpoints

Only `npm.cmd run dev:aws` mounts these routes. Supply `Authorization: Bearer <development-code>` and JSON requests under 4 KB. Express chooses the bucket, family, key and job ID. Never send the development token to S3 or put a signed form in logs.

| Request | Behaviour |
| --- | --- |
| `GET /api/jobs` | Latest 20 jobs for this family and bucket without transcript text |
| `POST /api/jobs/uploads` | Validate metadata and look up a duplicate. Return 200 with `job` for an existing submission, or 201 with `job` and signed `upload.url` and `upload.fields`. |
| `POST /api/jobs/:id/confirm` | Acknowledge successful S3 POST, schedule media checks, return 202 promptly |
| `GET /api/jobs/:id` | Read state, completed transcript and optional recipe with timestamped ingredients and steps. |
| `POST /api/jobs/:id/captions` | Schedule on-screen text extraction for a completed job without a recipe. Poll the job while its status is EXTRACTING. Existing recipes are preserved. |
| `POST /api/jobs/:id/retry` | Requeue a recoverable failed stage with the original job name, HTTP 202 |
| `DELETE /api/jobs/:id` | Delete source, result, job and local state. Return 204 after cleanup. Active jobs must settle before removal. |

The upload request has four fields. Compute `sha256` as lowercase hex over the original bytes. The preview supports additional formats locally. Only MP4 is sent for transcription.

```json
{
  "size": 102400,
  "type": "video/mp4",
  "language": "hi-IN",
  "sha256": "<64 lowercase hexadecimal characters>"
}
```

After a 201, append the signed fields to FormData followed by `file` and POST to the returned S3 URL. A successful transfer must be confirmed through the API. The server uses [SDK v3 signed POST](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-s3-presigned-post/Function/createPresignedPost3). Do not use an API client configured with your local Authorization header for the S3 request.

The state sequence is `UPLOADING → UPLOADED → TRANSCRIBING → COMPLETED`. A failed stage records `FAILED`, a safe error code and `canRetry`. `COMPLETED` means a validated transcript, with no recipe generation. A deletion failure leaves `DELETING` so the operation can be retried. Interrupted uploads may stay in `UPLOADING`. Reselect the same file to sign it again or delete the reservation.

Each word has `text`, `start` and `end` in seconds and optional confidence. Text preserves punctuation. The player can seek to each word when the matching local file is available. No signed playback URL is exposed.

## Errors and worker boundary

- 400 for invalid metadata, size, JSON or language. 401 for missing or incorrect local code. 404 for unknown or out-of-family IDs.
- 403 `TRANSCRIBE_POLICY` for an explicit project policy denial or `AWS_ACCESS` for other permission problems. No signed form is returned after the read check fails.
- 409 for incompatible states or configuration, 503 for unexpected dependency failures.
- The API uses a separate per-launch bearer token with `GET /internal/access` and `POST /internal/transcribe/{start,poll,delete}` on the worker. Only server-selected identity fields cross that boundary. Each request makes bounded calls. The worker has no endpoint for arbitrary object reads, remote URLs, or model invocation.

## Recipe drafts

Authenticated `POST /api/jobs/:id/recipe` takes no body. It requires a completed job with timed words. The worker sends numbered words to Nova Lite and validates returned ranges before mapping each line to its original timestamp. The API returns the completed job with its recipe. Existing drafts are reused. A failed request leaves the transcript intact.

## Connected kitchen

The authenticated jobs router provides GET /api/jobs/voice for the browser preview, GET /api/jobs/:id/memory for recent relevant family corrections and POST /api/jobs/:id/simulate for timestamped simulated readings. The latter accepts offset, capturedAt and grams or celsius. The linked Alexa skill uses GET /api/voice with its own Cognito client. The IoT bridge uses POST /api/readings with a separate service token. Production rejects development access codes.

## Visual review

Authenticated `POST /api/jobs/:id/visual` analyses a completed clip on demand and caches the events, including empty results. Each event records frame time, action, optional ingredient and estimate, nearby speech and its start time. Frames are discarded after inference.

Authenticated `PUT /api/jobs/:id/review` takes the current revision, title, ingredients and steps (arrays of text and time in seconds), and an optional confirmations array in event order. A stale revision returns HTTP 409. Saving replaces the recipe and updates confirmed amounts. Refresh the job before editing again after a conflict.
