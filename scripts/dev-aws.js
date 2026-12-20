import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import concurrently from 'concurrently'

// Keep both tokens out of the frontend process and rotate them on each launch.
const access = randomBytes(32).toString('hex')
const shared = { APP_MODE: 'aws', WORKER_TOKEN: randomBytes(32).toString('hex') }
writeFileSync('backend/.env.token', access, { mode: 0o600 })
console.log('AWS development mode. Copy the local access code in PowerShell with:')
console.log('Get-Content -Raw backend/.env.token | Set-Clipboard')

const { result } = concurrently([
  { name: 'web', command: 'npm run dev -w frontend' },
  { name: 'api', command: 'npm run start -w backend', env: { ...shared, DEV_ACCESS_TOKEN: access } },
  { name: 'worker', command: 'npm run worker', env: shared },
], { killOthersOn: ['success', 'failure'] })

result.catch(() => { process.exitCode = 1 })
