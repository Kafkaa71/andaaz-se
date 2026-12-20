# Database design

AWS mode persists [ProcessingJob](../backend/src/models/ProcessingJob.js) in MongoDB. A unique index on family, bucket, SHA-256 and language prevents duplicate jobs. A second index supports status and next-run queries. Each document contains a random ID, media metadata, stage state, retry counters, timestamps, safe errors and an optional embedded transcript with word times. The job ID determines both private object keys. Offline mode only issues an optional ping.

The remaining relationships below are planned. The development runner supports a single backend process. Add distributed leases and full family membership checks before scaling out.

```mermaid
erDiagram
    USER }o--o{ FAMILY : membership
    FAMILY ||--o{ VIDEO : owns
    VIDEO ||--o{ PROCESSING_JOB : triggers
    VIDEO ||--o| RECIPE : informs
    FAMILY ||--o{ RECIPE : owns
    RECIPE ||--o{ INGREDIENT : embeds
    RECIPE ||--o{ COOKING_STEP : embeds
    RECIPE ||--o{ CLARIFICATION : embeds
    FAMILY ||--o{ GESTURE_MEMORY : verifies
    USER ||--o{ COOKING_SESSION : operates
    RECIPE ||--o{ COOKING_SESSION : guides
    VIDEO ||--o{ SENSOR_READING : aligns
```

| Proposed model | Fields and constraints |
| --- | --- |
| User, Family | Authentication subject, membership and role. Derive family access from authenticated membership on every request. |
| Video | Family, owner, opaque S3 key, verified media type, size, content hash, consent and deletion state. Unique family and hash for accepted media. |
| ProcessingJob | Video, family, pipeline version, state, stage times, lease, attempts and sanitised failure code. Enforce a unique idempotency key and index family, status and update time. |
| Recipe | Family, video, title, language, optional servings, tips, tags, revision and timestamps. Index family plus creation time and family plus cook. |
| Ingredient, CookingStep, Clarification | Embed bounded lists in a recipe. Retain source, certainty, quotes, separate speech/action times, private evidence keys and verified corrections. Use null for missing values. |
| GestureMemory | Family, cook, utensil, ingredient, confirmed value, unit, provenance and optional future embedding. Restrict retrieval by family before similarity scoring. |
| CookingSession | Family, user, recipe revision, current step and timers. Index by family and user. |
| SensorReading | Family, device, video, UTC time, video offset, measurement, unit and simulator flag. Index by family, device and time. |

Keep footage, extracted frames and transcript blobs in private object storage. Persist keys instead of expiring URLs. A deletion request must revoke access, stop work, remove the original and derived objects, and remove related records and cached evidence. Use a retryable cleanup record if a service is temporarily unavailable. Test authorisation and deletion across two distinct families before using private footage.
