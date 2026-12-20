# Windows setup

Use PowerShell from the folder containing `package.json`. These instructions use `npm.cmd` so PowerShell does not need to run `npm.ps1`. No activation script or change to the execution policy is required.

## 1. Check the tools

```powershell
Set-Location -LiteralPath 'D:\Downloads\Andaz_se'
git --version
node --version
npm.cmd --version
py -0p
```

Use Node 24 LTS with npm 11 and 64-bit CPython 3.12. Install [Node.js](https://nodejs.org/en/download) if needed. This checkout has a private 3.12 interpreter in `.tools\python` because Windows only had 3.14. Keep `.tools` in place while using this virtual environment. Its files are ignored by Git.

## 2. Install on a fresh checkout

Skip this section if this workspace is already set up. Stop any running dev servers before `npm ci`. It replaces installed JavaScript dependencies with the versions in the root lockfile.

```powershell
npm.cmd ci
py -3.12 -m venv ai-worker\.venv
```

If `py -3.12` is missing but you have another recent Python, use the following **instead of** the `py -3.12` command. It installs [uv and a private Python runtime](https://docs.astral.sh/uv/guides/install-python/) within this workspace without changing the system Python or PATH.

```powershell
py -m venv .tools
.\.tools\Scripts\python.exe -m pip install uv==0.13.17
$env:UV_PYTHON_INSTALL_DIR = "$PWD\.tools\python"
.\.tools\Scripts\uv.exe python install 3.12 --no-bin
.\.tools\Scripts\uv.exe venv --python 3.12 --seed ai-worker\.venv
```

Then install worker dependencies and create local settings without replacing an existing file.

```powershell
.\ai-worker\.venv\Scripts\python.exe --version
.\ai-worker\.venv\Scripts\python.exe -m pip install -r ai-worker\requirements-dev.txt
.\ai-worker\.venv\Scripts\python.exe -m pip check
foreach ($service in @('frontend', 'backend', 'ai-worker')) {
    if (-not (Test-Path -LiteralPath "$service\.env")) {
        Copy-Item -LiteralPath "$service\.env.example" -Destination "$service\.env"
    }
}
```

## 3. Start the app

```powershell
npm.cmd run dev
```

Visit [http://127.0.0.1:5173](http://127.0.0.1:5173). Use the **Local mode** control to run a fresh dependency check. Press Ctrl+C in the dev terminal to stop the group. Restart after changing configuration or Python code.

For separate logs run one command per terminal from the root, instead of the group command.

| Terminal | PowerShell command |
| --- | --- |
| Worker | `npm.cmd run worker` |
| API | `npm.cmd run dev -w backend` |
| Web | `npm.cmd run dev -w frontend` |

The direct worker equivalent is `Set-Location ai-worker` followed by `.\.venv\Scripts\python.exe -m app.main`. Open [FastAPI docs](http://127.0.0.1:8000/docs) to inspect the endpoint.

## 4. Verify

```powershell
npm.cmd run test -w backend
npm.cmd run test -w frontend
npm.cmd run test:worker
npm.cmd run build
```

`npm.cmd test` runs the three test suites without live servers. With the servers running, use a second terminal.

```powershell
npm.cmd run smoke
Invoke-RestMethod http://127.0.0.1:5173/api/health | ConvertTo-Json -Depth 4
```

Expect `status=ok`, `worker=ok`, `aws=disabled` and `mongodb=disabled` unless MongoDB was configured. Open **Choose a video** to try a local MP4, WebM or MOV. Playback depends on browser codecs. No video is sent to a server. Close the dialog to release the clip. Under **Family favourites**, use the bookmark to save a sample and select **Saved** to filter it.

## Configuration

| File | Fields |
| --- | --- |
| `frontend/.env` | `HOST`, `PORT`, `API_PROXY_TARGET` for Vite. `VITE_API_BASE_URL=/api` is public in the browser. |
| `backend/.env` | `HOST`, `PORT`, `WORKER_URL`, `HEALTH_TIMEOUT_MS` (100–10000), optional `MONGODB_URI`, `APP_MODE`, `AWS_REGION`. |
| `ai-worker/.env` | `HOST`, `PORT`, `APP_MODE`, `AWS_REGION`. Settings are validated at startup. |
| Root `.env` | Optional [Compose port overrides](DEPLOYMENT.md) only. |

Keep `APP_MODE=local` in the service files. The normal launcher runs offline. Keep credentials out of Git and out of `VITE_*`. The server settings for Sydney are in [AWS setup](AWS_SETUP.md).

### Sydney mode

Stop the local group before switching modes. With MongoDB running and the existing `andaaz-team` profile configured, run the following from the repository root.

```powershell
Get-Service MongoDB
npm.cmd run aws:check
npm.cmd run dev:aws
```

The diagnostic can report denied services while the local application still works. In a second terminal use `Get-Content -Raw backend/.env.token | Set-Clipboard`. Paste the rotating development code into **Choose a video**. The launcher supplies a separate random worker token. Never share either token. Sydney mode uses one family per server instance. The AWS badge indicates configuration only.

The API uses the local database `andaaz_se` by default in this mode. Set `MONGODB_URI` to override it. To test job persistence against a temporary local MongoDB database with offline cloud doubles, run `npm.cmd run test:integration`.

**Optional MongoDB**. Check `Get-Service MongoDB`. To enable a read-only ping, set `MONGODB_URI=mongodb://127.0.0.1:27017/andaaz_se` in `backend/.env` if you run an unauthenticated local instance bound to loopback, then restart the API. Use the correct authenticated URI for other installations. No database, collection or recipe needs to be created. Clear the field to disable the probe.

## Troubleshooting

- Find conflicts with `Get-NetTCPConnection -State Listen -LocalPort 5173,5000,8000`. The servers use loopback and fixed ports. If you change a port, update its upstream URL too. The smoke script accepts `$env:WEB_ORIGIN`, `$env:API_ORIGIN` and `$env:WORKER_ORIGIN`.
- If the panel reports **API offline**, check the backend terminal and `API_PROXY_TARGET`. If **Check services** appears, open the panel and inspect the specific dependency. Retry after startup.
- A virtual environment contains absolute paths. After moving the project, recreate the worker environment in the new location. A local 3.12 installed by uv may not appear in `py -0p`.
- No AWS credentials are required for offline preview. See [AWS setup](AWS_SETUP.md) for live service permissions, CORS and account plan limitations.
