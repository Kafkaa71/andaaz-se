# Andaaz Se — Hosting Checklist

All code, Dockerfiles, and Render Blueprint (`render.yaml`) are ready. Only these external console steps require your account access.

## 1. Push Repo to GitHub
This folder isn't initialized as a git repo yet. From the repo root:
```powershell
git init
git add .
git commit -m "Ready for hosting"
git branch -M main
git remote add origin https://github.com/<your-user>/<your-repo>.git
git push -u origin main
```
*(All `.env` files, `*.aws/`, and `*accessKeys*.csv` are already gitignored.)*

## 2. Deploy on Render (or Railway) — Order Matters
Create a **Blueprint** from `render.yaml` (or 3 services using the repo root as build context):
1. **`andaaz-ai-worker`** (`ai-worker/Dockerfile`): paste `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `GEMINI_API_KEY`, and a 32+ char `WORKER_TOKEN`.
   - Verify: `curl -fsS https://<worker-host>/health`
2. **`andaaz-backend`** (`backend/Dockerfile`): paste `WORKER_URL=https://<worker-host>`, matching `WORKER_TOKEN`, `SESSION_SECRET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `CORS_ORIGINS=https://<frontend-host>`, `FRONTEND_ORIGIN=https://<frontend-host>`, and `GOOGLE_REDIRECT_URI=https://<frontend-host>/api/auth/google/callback`.
   - Verify: `curl -fsS https://<backend-host>/api/health` and `curl -fsS https://<backend-host>/api/recipes`
3. **`andaaz-frontend`** (static build `npm ci && npm run build` → `frontend/dist`): set the `/api/*` rewrite destination to `https://<backend-host>/api/*` (keeps session cookies first-party on Safari/iOS).

## 3. Update Two External Consoles
1. **Google Cloud Console** → OAuth 2.0 Client → **Authorized redirect URIs**:
   Add `https://<frontend-host>/api/auth/google/callback` (if using the `/api/*` rewrite) or `https://<backend-host>/api/auth/google/callback`.
2. **AWS S3 (`andaaz-se-media-728501498855`)** → Permissions → **CORS**:
   Add `https://<frontend-host>` to `AllowedOrigins`.
   *(Once you have the live `https://<frontend-host>`, send it to me and I can update the S3 CORS rule directly via your local AWS profile.)*

## 4. Smoke Test Live
- Sign in on `https://<frontend-host>` (Google or email/password).
- Check **Paratha** / **Gulab Jamun** category pills and time-free recipe cards.
- Open **Family Kitchen**, confirm invite code / members load (unlinked accounts stay strictly isolated under **Family Only** with `handleId: null`).
- Re-uploading the same video within the same scope returns `409 DUPLICATE_RECIPE` and opens the existing dish (`node scripts/find-duplicate-recipes.mjs` audits duplicates dry-run).
- Tap **Hold to Sync to Echo** → confirm `HANDLE#<handle_id>` / `ACTIVE_DISH` updates in `RecipePlaybackState` (`ap-southeast-2`), then say *"Alexa, open Recipe Deck"* → *"Resume"*.
