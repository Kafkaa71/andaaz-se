# Handoff · Andaaz Se

The native app includes local preview, protected AWS uploads, transcription, local OCR, optional visual analysis, recipe editing, comparison, guided cooking, sensor simulation and Alexa preview. The repository also contains production accounts, deployment templates, the Alexa skill handler and ESP32 firmware. See the [project guide](../README.md). Hosted integrations require separate provisioning. No live deployment or paid retest was performed.

## Decisions to preserve

- AWS uses the existing project-based signup account, CLI profile `andaaz-team`, and private `andaaz-se-bits100-sydney-team2` bucket. All resources and SDK clients use Sydney `ap-southeast-2`. Set both region variables. The base model ID is `amazon.nova-lite-v1:0` with direct regional inference only. No cross-Region routing.
- Use `clips/<family>/<id>.mp4`, `results/<family>/<id>.json` and `andaaz-<id>` job names. Standard Transcribe batch uses the caller's own permissions. Omit deferred execution settings and any role ARN. Default language `hi-IN`, optional `en-IN`. Avoid global bucket listing or IAM role lookups.
- The existing account has real S3 object read/write access. Treat every user clip as private. All temporary S3 probes were deleted. Never log access codes, AWS credentials, signed forms, account IDs or transcript text.

## What works

| Phase | State |
| --- | --- |
| 1 | Complete. React/Vite, Express, FastAPI, local video preview and sample cookbook. |
| 2 | Code complete. Sydney authentication, checksum-bound presigned S3 POST, browser upload and progress, MongoDB jobs, standard Transcribe and validated word timestamps, direct Nova client. Live blockers below. |
| 3 | OpenCV and FFmpeg sampling, local OCR and optional Nova visual observations implemented. Live inference still needs verification. |
| 4 | Speech alignment, validated transcript spans, visual estimates, manual review and recipe persistence implemented. Strands orchestration is a future design. |
| 5 | Cognito groups, versioned edits and expiring MongoDB job leases for multiple replicas. |
| 6?9 | Cooking mode, comparison, Alexa, sensor bridge, ESP32 scale, ECS deployment and CloudWatch code implemented. Live hardware and cloud validation remain separate. |

## Verification

Run the commands in the README, then build the ESP32 project and lint generated CloudFormation templates. The integration test uses a temporary MongoDB database and service doubles. It checks authenticated uploads, competing runners, duplicate inference requests, edits, sensor data, voice guidance, family boundaries and deletion.

## Historical checks on the previous profile

Use the README for the current team profile. The old job below belongs to the previous environment.

- STS and GetBucketLocation worked in Sydney. Both prefixes passed writes, checksum verification, reads and deletion. Both browser preflights now pass. A signed Chrome POST returned 204, the media probe verified two seconds and the clip was removed. IAM Access Analyzer denied validation for the three policy drafts. **Policy was NOT validated — manual review required before attachment**.
- A fresh Sydney read check returned the expected missing-job error. The application then completed one authorised standard en-IN batch job from an 8.869-second synthetic clip. It returned 16 timestamped words. No denial cache exists. Both S3 deletes returned HTTP 204 and the local transcript was cleared. The job record remains in DELETING because transcribe:DeleteTranscriptionJob lacks an identity-based allow. AWS request ID 01780f44-a183-4b15-adc6-3287ef315640.
- Bedrock catalog and model availability calls were denied. The one explicitly approved Sydney direct Converse test, text only with one output token, returned HTTP 400 ValidationException. The retained diagnostic does not identify a more specific cause. No retry is authorised by that one-call approval. Keep the direct model ID. Revisit with a fresh approved test before using images.
- Once permission is available, retry Delete for job 4ee5a4d60502496782673635fbaba5cf in Recent jobs. Do not resubmit the clip. The existing approval covered one job.

## File map

- `backend/src/services/uploads.js` signs forms, verifies checksum and inspects ranged media reads. `jobs.js` manages the leased job runner, cache and failures. `worker.js` checks Sydney access and calls FastAPI. `routes/jobs.js` enforces the session code and family boundary. `models/ProcessingJob.js` defines indexes and embedded transcript.
- `ai-worker/app/routes.py`, `services/transcribe.py` and `schemas/transcription.py` handle protected worker requests, standard batch jobs and validation. `services/nova.py` contains the separate direct model client. `check_aws.py` performs diagnostics.
- `frontend/src/components/VideoPreview.jsx`, `Transcription.jsx` and `services/jobs.js` implement file selection, local playback, direct transfer, status and timestamp navigation. `scripts/dev-aws.js` rotates local session tokens. AWS settings are server-only.
- See [API](API.md), [architecture](ARCHITECTURE.md), [database](DATABASE.md), [AI pipeline](AI_PIPELINE.md) and [deployment](DEPLOYMENT.md) for current boundaries and later designs.
