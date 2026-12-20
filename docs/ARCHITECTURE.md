# Architecture

## High-level design

Vite proxies the browser's `/api` requests to Express. Only Express contacts the worker. Offline previews stay in the browser. In AWS mode, the browser can upload directly to private S3 after access checks. The API and worker use Sydney exclusively.

```mermaid
flowchart LR
  Browser[React in browser] -->|GET /api/health| Vite[Vite 5173]
  Vite --> API[Express 5000]
  API -->|GET /health| Worker[FastAPI 8000]
  API -->|AWS mode jobs| DB[(MongoDB)]
  Browser -->|Signed POST| S3[Private S3 in Sydney]
  API -->|Check media| S3
  API -->|Submit and poll| Worker
  Worker --> ASR[Amazon Transcribe]
  ASR --> S3
  Worker -->|Read transcript| S3
  Browser -->|Local object URL| Player[Browser video player]
```

## Low-level design

```mermaid
flowchart TD
  Home --> LocalStatus
  Home --> useHealth
  useHealth -->|Axios with cancellation| Proxy[Vite proxy]
  Proxy --> App[Express and Helmet]
  App --> Live[GET /health]
  App --> Ready[GET /api/health]
  Ready -->|Parallel| CheckWorker[checkWorker]
  Ready -->|Parallel| CheckMongo[checkMongo]
  CheckWorker -->|Bounded fetch| FastAPI[WorkerHealth response]
  CheckMongo -->|URI configured| Ping[Mongoose ping]
  CheckMongo -->|No URI| Disabled[Disabled]
  Home --> VideoPreview
  VideoPreview --> Transcription --> Proxy
  App --> Auth[Development token] --> Jobs[Family job service]
  Jobs --> Mongo[(MongoDB)]
  Jobs --> Runner[Single local runner] --> Internal[Private FastAPI operations]
  Home --> Walkthrough
  Home --> Cookbook --> Bookmarks[Local sample IDs]
```

**Failure handling.** The liveness endpoints keep working if another process fails. Readiness reports HTTP 503 for an unavailable worker or configured database. A mismatched worker response also fails the check. The browser can retry without reloading. Dependency errors are reduced to short public states.

**Storage.** A local preview uses a temporary object URL. Changing the video or closing the dialog revokes it. Bookmarks use the `andaaz.samples` local storage key. No personal footage goes into local storage. AWS mode keeps a pooled MongoDB connection for jobs, cached transcripts and restart recovery. Offline mode can optionally ping MongoDB.

**Current processing.** A signed POST binds SHA-256, exact size, type and key. Confirmation returns HTTP 202. The single local runner checks the object, inspects media ranges, then submits and polls a standard batch job. It retries transient failures up to three total stage attempts and limits polling to 30 minutes. The same job name is reused after a lost response. See [API details](API.md).

## Planned video processing sequence

This is the target for later phases. The sequence does not describe currently available APIs.

```mermaid
sequenceDiagram
  actor Cook
  participant Web as Browser
  participant API as Express
  participant DB as MongoDB
  participant S3 as Private S3
  participant AI as Worker
  participant ASR as Transcribe
  participant BR as Bedrock
  Cook->>Web: Choose or record video
  Web->>API: Request authorised upload
  API->>DB: Reserve family video and idempotency key
  API-->>Web: Short-lived signed form and ID
  Web->>S3: Direct upload
  Web->>API: Confirm upload
  API->>S3: Verify key and metadata
  API->>DB: Claim or reuse job
  API-->>Web: Accepted with job ID
  API-)AI: Enqueue work via local API or cloud SQS
  AI->>S3: Validate media and check cache
  opt Transcript missing
    AI->>ASR: Start timestamped batch job
    ASR->>S3: Store transcript
    AI->>ASR: Poll with backoff until terminal
  end
  AI->>S3: Read transcript and video
  AI->>AI: Sample frames and build event windows
  AI->>BR: Interpret evidence and draft recipe
  AI->>AI: Validate output and uncertainty
  AI->>API: Send validated result or safe error
  API->>DB: Persist state and evidence links
  Web->>API: Fetch status by family and job ID
  API-->>Web: Recipe, questions or failure
```

Target state order is `CREATED → UPLOADING → UPLOADED → TRANSCRIBING → ANALYSING_VIDEO → ALIGNING_EVENTS → GENERATING_RECIPE`. A validated draft reaches `NEEDS_CLARIFICATION` or `COMPLETED`. Confirming outstanding questions permits completion. Record a safe failure code, attempt count and last successful stage on `FAILED`. Use family-scoped hashes, atomic claims and bounded retries so repeated deliveries and page reloads cannot multiply work.

See [AI processing](AI_PIPELINE.md), [storage](DATABASE.md) and [deployment](DEPLOYMENT.md).
