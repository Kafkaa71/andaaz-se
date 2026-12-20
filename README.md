# Andaaz Se

**Family recipes preserved from video — guided hands-free in the kitchen.**

![React](https://img.shields.io/badge/React-19-20232A?style=flat&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat&logo=typescript&logoColor=white)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?style=flat&logo=nodedotjs&logoColor=white)
![Python 3.12 · FastAPI](https://img.shields.io/badge/Python_3.12-FastAPI-009688?style=flat&logo=fastapi&logoColor=white)
![AWS · DynamoDB & S3](https://img.shields.io/badge/AWS-DynamoDB_%26_S3-FF9900?style=flat&logo=amazonaws&logoColor=white)
![Alexa Skills Kit](https://img.shields.io/badge/Alexa-Skills_Kit-00CAFF?style=flat&logo=amazonalexa&logoColor=white)
![Gemini](https://img.shields.io/badge/Gemini-Vision_%26_JSON-8E75B2?style=flat&logo=googlegemini&logoColor=white)

<img width="908" height="695" alt="image" src="https://github.com/user-attachments/assets/e2c7a2e0-a4e2-4e91-a461-8872f1e0ab9d" />

Live App : https://andaaz-se-ewnipp.amplify.app/

> Grandmothers don't cook from PDFs—they cook from *andaaz*, stories, and gestures. Andaaz Se keeps it that way.

**Andaaz Se** is an **AWS-first, voice-ready kitchen companion** that turns short family cooking clips into structured, English-only step carousels with pixel-art sprites and hands-free Amazon Echo Dot playback.

Upload a cooking video, let the pipeline transcribe speech and inspect key video frames, review the clean step carousel with Dadi's cues, and tap **Hold to Sync to Echo** so voice and screen stay aligned while your hands are covered in flour.

**Hosting checklist:** [`HOSTING.md`](HOSTING.md) · **Render Blueprint:** [`render.yaml`](render.yaml)
**Duplicate audit (dry-run):** [`scripts/find-duplicate-recipes.mjs`](scripts/find-duplicate-recipes.mjs) · **Sprite manifest sync:** [`scripts/build-manifest.mjs`](scripts/build-manifest.mjs)

---

## The problem

Family recipes almost never live as neat ingredient tables. They live inside hurried WhatsApp clips, half-remembered phone calls, and verbal cues like *thoda sa ghee*, *ek chutki hing*, or *jab tak tel chhod na de*. Traditional recipe apps flatten that heritage into rigid tablespoon lists and clutter the screen with ads, timers, and pop-ups while you are actively cooking.

Andaaz Se sits in between: it listens and watches the actual clip, grounds every step to real spoken timestamps and visual frames, resolves ingredients and dishes through deterministic pixel-art sprite manifests, and hands playback off to an Echo Dot when you need both hands free.

---

## Who it's for

| Who | What they get |
| --- | --- |
| **Home Cook / Family Member** | Uploads a cooking video, reviews step-by-step carousels with pixel-art sprites, likes/saves/comments, and edits or deletes owned dishes. |
| **Family Kitchen** | Private **Family Only** feed shared via a 6-character invite code; unlinked accounts stay strictly isolated (`handleId: null`). |
| **Hands-Free Cook (Alexa)** | Syncs any recipe to Echo Dot and navigates steps by voice (*"Alexa, open Recipe Deck"* → *"Resume"*). |

Dish and sprite resolution uses deterministic manifests (`manifest.json` + `overrides.json`) rather than guesswork — unknown dishes fall back cleanly to a generic visual instead of the wrong dish.

---

## What Andaaz Se does

| Capability | Detail |
| --- | --- |
| **Video-to-recipe extraction** | `ai-worker` (FastAPI, OpenCV/`ffmpeg` storyboard sampling, Amazon Transcribe, and Gemini/Bedrock vision behind `LLM_PROVIDER`) turns Hindi, Hinglish, or English clips into strict English-only Pydantic-validated JSON. |
| **Deterministic sprite catalog** | `frontend/public/sprites/manifest.json` + `overrides.json` with explicit aliases (such as `Paratha` and `Gulab Jamun`), synced automatically by `scripts/build-manifest.mjs` with deterministic fallback to the generic sprite. |
| **SHA-256 upload deduplication** | Hashes uploaded video bytes and checks scope (`familyId`/`handleId` or `user:<id>`) before creating a post; duplicate re-uploads return `409 DUPLICATE_RECIPE` and open the existing dish. |
| **Strict Family Only isolation** | `canViewPost` enforces creator ownership (`authorId === viewerId`) or an exact matching non-null `familyId`; never falls back to `DEFAULT_ALEXA_HANDLE_ID` (`shared_arpit_dadi`) or a shared `'home'` bucket. |
| **5-button owned carousels** | Clean time-free cards showing `by <authorName>` (and optional state only when set). Owned dishes show `Read All`, `Like`, `Send to Echo`, `Edit`, and `Delete`; community/sample dishes show `Read All`, `Like`, and `Send to Echo`. |
| **Alexa Echo playback sync** | Writes `META`, `PLAYBACK_STATE`, zero-padded `STEP#01..N` items, and an atomic `ACTIVE_DISH` handle pointer in `RecipePlaybackState` so *"Resume"* on Echo Dot picks up the newly synced dish. |

---

## Example moments

| Moment | What happens | Stack / AWS |
| --- | --- | --- |
| **Upload a family cooking clip** | Presigned POST uploads clip → audio transcribed & motion storyboard extracted → structured English recipe persisted to DynamoDB. | `ai-worker`, `S3`, `Transcribe`, `Gemini`, `DynamoDB` |
| **Re-upload the same clip** | SHA-256 matches an existing record inside the same scope → returns `409 DUPLICATE_RECIPE` without inserting a duplicate card. | `backend`, `DynamoDB (andaaz-se-recipes)` |
| **Click Hold to Sync to Echo** | Writes `META`, `PLAYBACK_STATE`, `STEP#01..N`, and `ACTIVE_DISH` atomically under the user's handle. | `backend`, `DynamoDB (RecipePlaybackState)` |
| **Say *"Resume"* on Echo Dot** | Reads `HANDLE#<handle_id>` / `ACTIVE_DISH` and speaks the current `STEP#` instruction and cue. | `Alexa Lambda (simmer-companion-alexa)`, `DynamoDB` |
| **Unlinked user opens Family Only** | Sees only their own private uploads (`handleId: null`) plus built-in samples — never another unrelated user's private dishes. | `backend (canViewPost)`, `frontend` |

---

## Architecture (AWS-first)

```text
Browser / Mobile Web (React 19 + Vite + TypeScript)
  |
  |  /api/* rewrite (first-party HttpOnly session cookies)
  v
Node 24 / Express Backend (andaaz-backend)
  |-- Auth (email/password scrypt + Google OAuth 2.0 PKCE)
  |-- Strict Family Only scoping (canViewPost) & SHA-256 dedup
  |-- Presigned S3 POST signing & Echo sync writer
  |
  +---> HTTP + Bearer WORKER_TOKEN ---> Python 3.12 / FastAPI (andaaz-ai-worker)
  |                                       |-- OpenCV / ffmpeg storyboard sampling
  |                                       |-- Amazon Transcribe (hi-IN / en-IN)
  |                                       +-- Gemini API (LLM_PROVIDER=gemini)
  |                                           or Bedrock Nova Lite (LLM_PROVIDER=bedrock)
  |
  +---> Amazon S3 (andaaz-se-media-728501498855, ap-southeast-2)
  |       |-- clips/{family}/{jobId}.mp4
  |       +-- results/{family}/{jobId}.json
  |
  +---> Amazon DynamoDB (ap-southeast-2)
          |-- andaaz-se-recipes     (users, families, invites, jobs, dedup, posts, likes, comments, bookmarks)
          +-- RecipePlaybackState   (HANDLE#<id> / ACTIVE_DISH, META, PLAYBACK_STATE, STEP#01..N)
                   ^
                   |  Consistent reads on "Alexa, open Recipe Deck" / "Resume"
                   |
         Alexa Lambda (simmer-companion-alexa)
```

**Design rules**

- **Deterministic manifest fallbacks over heuristics** — dish and kitchenware sprites resolve strictly through `manifest.json` + `overrides.json`; unmatched items degrade cleanly to generic visuals instead of guessing the wrong dish.
- **Strict ownership & family isolation** — private `family` recipes are gated by `authorId` or exact non-null `familyId`; `DEFAULT_ALEXA_HANDLE_ID` is never used as a shared household catch-all.
- **Zero secrets in Git** — `.env`, `.env.*` (except `.env.example`), `.aws/`, keys, and `*accessKeys*.csv` are excluded via `.gitignore`; all runtime secrets live in host env vars.
- **First-party cookies via `/api/*` rewrite** — proxying `/api/*` through the static frontend keeps `andaaz_session` cookies reliable across Safari/iOS.

---

## AWS & external services

| Layer | Services |
| --- | --- |
| **Presentation** | React 19, Vite, TypeScript, Tailwind CSS v4, Framer Motion |
| **Backend API** | Node.js 24, Express 5 (`backend/Dockerfile`) |
| **AI Worker** | Python 3.12, FastAPI, OpenCV, `ffmpeg` (`ai-worker/Dockerfile`) |
| **Storage** | Amazon S3 (`andaaz-se-media-728501498855`, `ap-southeast-2`, presigned POST + CORS) |
| **Database** | Amazon DynamoDB (`andaaz-se-recipes` + `RecipePlaybackState`, `PAY_PER_REQUEST`, `ConsistentRead`) |
| **AI / Transcription** | Amazon Transcribe (`hi-IN` / `en-IN`), Gemini API (`LLM_PROVIDER=gemini`, Bedrock Nova Lite preserved behind `LLM_PROVIDER=bedrock`) |
| **Voice / Alexa** | Alexa Skills Kit + AWS Lambda (`simmer-companion-alexa`, invocation *"Recipe Deck"*) |
| **Auth** | Email/password (`scrypt` + HMAC-SHA256 `HttpOnly` cookie) + Google OAuth 2.0 OIDC (PKCE `S256`) |
| **Hosting** | Render Blueprint ([`render.yaml`](render.yaml)) or Railway (Docker + static site) |

---

## Product surfaces (web)

Verified directly from [`frontend/src/App.tsx`](frontend/src/App.tsx):

| Route / View | Audience | Purpose |
| --- | --- | --- |
| `/` (**Community Dadis** tab) | Everyone | Public feed, editorial hero banner, dish category chips (`Paratha`, `Gulab Jamun`, etc.), search, and Saved bookmark filter. |
| `/` (**Family Only** tab) | Signed-in user / family members | Private household feed strictly scoped to owned recipes and matching `familyId` group. |
| `/upload` (**Family Upload**) | Signed-in users | Minimal MP4/WebM/MOV/M4A uploader with Private/Public toggle, optional AI-filled title/description, and duplicate detection. |
| `/recipe/:id` (**Recipe Carousel**) | Public for community; owner/family for private | Horizontal step carousel with Dadi sprites, Dadi TTS (**Read All**), server-hydrated **Like**, kitchen notes, **Send to Echo**, and owner-only **Edit / Delete**. |
| **Family Kitchen modal** *(header button)* | Signed-in users | Optional Indian state selector (`PATCH /api/me`), create/join family with 6-character invite code, WhatsApp share link, member list, and shared `alexaHandleId`. |
| **Auth modal** *(header button)* | Signed-out users | **Sign in** / **Create account** with optional state picker and **Continue with Google** (OAuth 2.0 PKCE). |

---

## Repository layout

```text
frontend/        React 19 + Vite + TypeScript UI, pixel-art sprites, tests
backend/         Node 24 / Express API, DynamoDB stores, auth, Echo sync, Dockerfile, tests
ai-worker/       Python 3.12 / FastAPI worker (Transcribe, OpenCV storyboard, Gemini/Bedrock), Dockerfile, pytest
alexa/           Alexa skill handler (index.cjs) and interaction model (en-IN.json)
scripts/         build-manifest.mjs (sprite sync), find-duplicate-recipes.mjs (dry-run audit), dev/smoke helpers
infrastructure/  IAM policy templates (phase2/)
iot/             Optional ESP32 sensor bridge reference (not required for web/Alexa hosting)
docs/            Earlier phase notes and architecture docs
render.yaml      3-service Render Blueprint (ai-worker -> backend -> frontend)
HOSTING.md       Short step-by-step hosting & console checklist
```

---

## Deployed (Ship it)

| Piece | Where |
| --- | --- |
| **Web** | `andaaz-frontend` — static site (`frontend/dist`) with `/api/*` rewrite |
| **API** | `andaaz-backend` — Node 24 Docker service (`backend/Dockerfile`) |
| **AI Worker** | `andaaz-ai-worker` — Python 3.12 Docker service (`ai-worker/Dockerfile`) |
| **Data** | DynamoDB `andaaz-se-recipes` + `RecipePlaybackState` (`ap-southeast-2`) |
| **Media** | S3 `andaaz-se-media-728501498855` (`ap-southeast-2`) |
| **Voice** | Alexa Lambda `simmer-companion-alexa` (*"Alexa, open Recipe Deck"*) |

Exact environment variables, Google OAuth callback setup, and S3 CORS settings are documented in [`HOSTING.md`](HOSTING.md).

---

## Local development

```powershell
# 1. Copy env templates and fill local values (never commit .env files)
copy backend\.env.example backend\.env
copy ai-worker\.env.example ai-worker\.env
copy frontend\.env.example frontend\.env

# 2. Install JS dependencies and sync sprite manifest
npm install
npm run sync:sprites

# 3. Set up Python 3.12 ai-worker virtual environment
cd ai-worker
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
cd ..

# 4. Run tests and production build
npm test -w backend     # 27 passed
npm test -w frontend    # 13 passed
cd ai-worker; .\.venv\Scripts\python.exe -m pytest tests/test_cooking_dynamo.py tests/test_fusion.py tests/test_transcribe.py tests/test_recipe.py tests/test_actions.py tests/test_captions.py tests/test_compare.py tests/test_sydney.py; cd ..  # 25 passed
npm run build           # Vite production bundle -> frontend/dist
```

Start each service locally (in separate terminals, or via `npm run dev` once `.env` files and `~/.aws` profile are configured):

```powershell
# ai-worker (http://127.0.0.1:8000)
cd ai-worker; .\.venv\Scripts\python.exe -m app.main

# backend (http://127.0.0.1:5000)
npm run dev -w backend

# frontend (http://127.0.0.1:5173)
npm run dev -w frontend
```

---

## Deploy (Render Blueprint)

Use [`render.yaml`](render.yaml) and follow [`HOSTING.md`](HOSTING.md) in exact order:

1. **`andaaz-ai-worker`** → verify `GET https://<worker-host>/health`
2. **`andaaz-backend`** → verify `GET https://<backend-host>/api/health` and `GET https://<backend-host>/api/recipes`
3. **`andaaz-frontend`** → configure `/api/*` rewrite to `https://<backend-host>/api/*`

Run a read-only duplicate audit against `andaaz-se-recipes` anytime (pass `--apply` only when you intentionally want to remove flagged duplicates):

```powershell
node scripts/find-duplicate-recipes.mjs
```

---

## Team

| Member | Ownership |
| --- | --- |
| **Arpit Saraswat** ([`Kafkaa71`](https://github.com/Kafkaa71)) | Full-stack architecture, `ai-worker` pipeline, Alexa/DynamoDB playback sync, frontend & sprite catalog. |

---

## Limitations

- **SHA-256 deduplication is byte-exact:** re-uploading the same file is blocked (`409 DUPLICATE_RECIPE`), while re-encoded, trimmed, or screen-recorded copies produce a different hash.
- **Unlinked accounts stay isolated:** accounts not joined via a **Family Kitchen** invite code keep `handleId: null` on private dishes and cannot see each other's **Family Only** uploads.
- **Post-cutover console updates:** Google OAuth Authorized Redirect URIs and S3 bucket CORS (`AllowedOrigins`) must include the deployed `https://<frontend-host>` origin after hosting cutover.
- **Bedrock account access:** extraction currently runs on Gemini (`LLM_PROVIDER=gemini`) while Bedrock model access is pending; the Bedrock `converse` code path stays intact behind `LLM_PROVIDER=bedrock`.
