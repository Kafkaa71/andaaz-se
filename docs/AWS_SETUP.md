# AWS setup · Sydney

Use the existing project, existing private bucket and existing `andaaz-team` CLI profile. No script creates AWS infrastructure, modifies identity permissions, changes the plan or creates a data access role.

## 1. Verify local settings

The following non-secret settings are in both `backend/.env.example` and `ai-worker/.env.example`. Keep both service files in sync. Start in `APP_MODE=local`. The AWS launcher supplies the mode and session tokens.

```dotenv
AWS_PROFILE=andaaz-team
AWS_REGION=ap-southeast-2
AWS_DEFAULT_REGION=ap-southeast-2
S3_BUCKET_NAME=andaaz-se-bits100-sydney-team2
BEDROCK_MODEL_ID=amazon.nova-lite-v1:0
TRANSCRIBE_LANGUAGE=hi-IN
```

Use [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) and the existing named profile with the SDK credential providers. Keep secrets outside Git, command arguments, frontend settings and chat. Prefer short-lived project credentials. Neither global bucket listing nor IAM role lookup is needed.

```powershell
aws configure get region --profile andaaz-team
aws sts get-caller-identity --profile andaaz-team --region ap-southeast-2 --query 'Account' --output text
aws s3api get-bucket-location --profile andaaz-team --region ap-southeast-2 --bucket andaaz-se-bits100-sydney-team2 --query LocationConstraint --output text
npm.cmd run aws:check
```

The STS command should print only `958772492248`. A successful identity check alone says nothing about object access. The last command checks the bucket, browser POST preflights for both local origins, a random nonexistent Transcribe job name and Bedrock metadata. It never starts a batch job or invokes a model. An access denial yields a diagnostic. Optionally, `npm.cmd run aws:check -- --objects` also performs small writes, reads and deletes under both prefixes. This may incur [S3 request and storage charges](https://aws.amazon.com/s3/pricing/). Use it only when object writes and deletion are authorised.

## 2. Historical checks on the previous profile

| Check | Result on 2026-12-17 |
| --- | --- |
| STS, region and existing bucket | Identity verified with the CLI, Boto3 and JS SDK. GetBucketLocation returned `ap-southeast-2`. |
| S3 object access | PutObject, HeadObject with checksum, and GetObject matched the test bytes under `clips/` and `results/`. DeleteObject now succeeds under both prefixes. All test objects were removed. |
| Browser POST | OPTIONS from `http://127.0.0.1:5173` and `http://localhost:5173` returned 200 for both origins. A real signed browser POST returned 204. The API verified the checksum and two-second duration of the temporary test clip. |
| Transcribe | The original denial cleared. A fresh missing-job probe returned the expected BadRequestException. One standard en-IN batch job completed with 16 words. Both S3 deletes returned 204. DeleteTranscriptionJob was denied by identity policy. |
| Bedrock | Catalog, model detail and availability reads were denied. One approved direct text-only Converse request capped at one output token returned HTTP 400 ValidationException. This does not establish successful invocation or the underlying cause. |
| IAM validation | IAM Access Analyzer ValidatePolicy was denied. The templates remain review drafts. |

## 3. Resolve the live blockers

1. In the project account console, check the plan and the organisational policy with the project administrator. [AWS's new signup service list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html) places Amazon Transcribe on the Paid Plan. Upgrading can incur charges. An IAM allow alone cannot override an [explicit policy deny](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html). The current plan itself was not queried. Verify that the plan and service controls permit Transcribe in Sydney before testing again.
2. CORS is already working. Preserve [the local POST rule](../infrastructure/phase2/cors.json) and unrelated settings. Keep all public access blocked, ACLs disabled, TLS and server-side encryption enabled. [S3 CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html) does not grant object permissions.
3. The [combined AndaazWorker policy draft](../infrastructure/phase2/worker.json) reflects the single-profile setup. The [upload-only subset](../infrastructure/phase2/upload.json) is for future separation. Verify the policy targets account `958772492248` before deployment. The worker explicitly names `results/` output and always uses `andaaz-` job names. There is no PassRole, role assumption or deferred execution. The [Transcribe action table](https://docs.aws.amazon.com/service-authorization/latest/reference/list_transcribe.html) documents why StartTranscriptionJob uses a wildcard resource with region and output conditions.
4. Re-run `npm.cmd run aws:check` and check browser CORS. The access check only verifies read access. The first controlled test with an explicitly consented short MP4 verifies signing, upload and actual billing permissions.

**Policy was NOT validated — manual review required before attachment**. The AWS IAM skill requires this warning because Access Analyzer rejected validation. No policy was attached. An authorised reviewer can validate a prepared local copy with [ValidatePolicy](https://docs.aws.amazon.com/cli/latest/reference/accessanalyzer/validate-policy.html). Review all findings before making changes.

## 4. Test a clip after access is available

1. Run `npm.cmd run dev:aws`. It binds the API and worker to loopback and uses the existing local MongoDB server. From another PowerShell terminal run `Get-Content -Raw backend/.env.token | Set-Clipboard`. The session code is for this developer only.
2. At [the local site](http://127.0.0.1:5173/), choose a short MP4 with clear Hindi or Indian English audio. Paste the development code. Clicking **Upload & transcribe** authorises storage and paid transcription. The browser sends a checksum, language and size to the API. The server checks identity, location and Transcribe read access before signing a new upload.
3. The browser sends the file directly via a [signed S3 POST](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/RESTObjectPOST.html). S3 checks the signed fields, exact size and SHA-256. The API verifies the stored checksum, MIME type and audio, video and duration metadata before submission. Watch the job via **Recent jobs**.
4. Inspect the full text and click a word to seek in the original clip. Delete the completed job to remove the stored source, result and local transcript. Unfinished forms can be reused for the same bytes until expiry. Set a suitable lifecycle rule on disposable test prefixes and verify cleanup, especially if versioning is later enabled.

Use [AWS Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html) before paid tests. Alert on actual and forecast spend. Alerts are delayed and do not stop spending. Review [Transcribe duration pricing](https://aws.amazon.com/transcribe/pricing/) and [Bedrock usage pricing](https://aws.amazon.com/bedrock/pricing/). For deployment consider encrypted S3 access logs, CloudTrail data events and CloudWatch alarms, allowing for their costs. Encrypt log destinations with appropriate keys and keep transcript content and signed requests out of logs.

## Direct Nova Lite

The [Nova Lite model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-lite.html) lists Sydney for in-Region inference. `app/services/nova.py` uses Bedrock Runtime Converse with exactly `amazon.nova-lite-v1:0` in `ap-southeast-2`, with no cross-Region fallback. The [model permission draft](../infrastructure/phase2/nova.json) scopes invocation to that regional foundation model. Metadata read permissions are separate. Phase 2 never invokes Bedrock during transcription. Before the first visual analysis, diagnose the prior request with an approved, bounded test. No automatic retry or model substitution is configured.
