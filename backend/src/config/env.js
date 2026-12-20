function integer(value, name, min, max) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`)
  }
  return number
}

export function readConfig(env = process.env) {
  const mode = env.APP_MODE ?? 'local'
  if (!['local', 'aws'].includes(mode)) throw new Error('Unknown APP_MODE')

  const worker = URL.parse(env.WORKER_URL ?? 'http://127.0.0.1:8000')
  if (!worker || !['http:', 'https:'].includes(worker.protocol) || worker.username || worker.password ||
      worker.pathname !== '/' || worker.search || worker.hash) {
    throw new Error('WORKER_URL must be an HTTP(S) origin without credentials')
  }

  const config = {
    host: env.HOST ?? '127.0.0.1',
    port: integer(env.PORT ?? 5000, 'PORT', 1, 65535),
    mode,
    workerUrl: worker.origin,
    timeoutMs: integer(env.HEALTH_TIMEOUT_MS ?? 2000, 'HEALTH_TIMEOUT_MS', 100, 10000),
    awsRegion: env.AWS_REGION || env.AWS_DEFAULT_REGION || 'ap-southeast-2',
    awsAccountId: env.AWS_ACCOUNT_ID?.trim() || '728501498855',
    recipeTable: env.RECIPE_TABLE?.trim() || 'andaaz-se-recipes',
    playbackStateTable: env.PLAYBACK_STATE_TABLE?.trim() || 'RecipePlaybackState',
    defaultAlexaHandleId: env.DEFAULT_ALEXA_HANDLE_ID?.trim() || 'shared_arpit_dadi',
    language: env.TRANSCRIBE_LANGUAGE || 'hi-IN',
    sessionSecret: env.SESSION_SECRET?.trim() || '',
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || '',
    googleRedirectUri: env.GOOGLE_REDIRECT_URI?.trim() || 'http://127.0.0.1:5173/api/auth/google/callback',
    cookieSecure: env.COOKIE_SECURE === 'true' || env.NODE_ENV === 'production',
    corsOrigins: (env.CORS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    frontendOrigin: (env.FRONTEND_ORIGIN || '').trim().replace(/\/+$/, ''),
  }
  config.cookieSameSite =
    env.COOKIE_SAMESITE?.trim() ||
    (config.cookieSecure && config.corsOrigins.length > 0 ? 'None' : 'Lax')
  if (!config.frontendOrigin && config.corsOrigins.length > 0) {
    config.frontendOrigin = config.corsOrigins[0].replace(/\/+$/, '')
  }
  if (mode === 'local') return config
  if (config.awsRegion !== 'ap-southeast-2' || (env.AWS_DEFAULT_REGION && env.AWS_DEFAULT_REGION !== config.awsRegion)) {
    throw new Error('Set AWS_REGION and AWS_DEFAULT_REGION to ap-southeast-2')
  }
  if (!['hi-IN', 'en-IN'].includes(config.language)) throw new Error('Unsupported TRANSCRIBE_LANGUAGE')
  if (env.BEDROCK_MODEL_ID && env.BEDROCK_MODEL_ID !== 'amazon.nova-lite-v1:0') {
    throw new Error('Only direct Sydney Nova Lite is configured')
  }

  const hasCognito = Boolean(env.COGNITO_POOL?.trim())
  const production = env.NODE_ENV === 'production' && hasCognito
  const hosted = env.NODE_ENV === 'production' && !hasCognito
  const hasEnvAwsCreds = Boolean(env.AWS_ACCESS_KEY_ID?.trim() && env.AWS_SECRET_ACCESS_KEY?.trim())
  const useTaskRole = env.USE_TASK_ROLE === 'true'

  if (production) {
    const { COGNITO_POOL: pool, COGNITO_CLIENT: client, ALEXA_CLIENT: voiceClient,
      COGNITO_DOMAIN: domain, PUBLIC_ORIGIN: origin, INGEST_TOKEN: ingestToken } = env
    if (!pool?.startsWith('ap-southeast-2_') || !client || !voiceClient || client === voiceClient ||
        !/^https:\/\/[a-z0-9.-]+$/.test(origin) || !/^https:\/\/[a-z0-9-]+\.auth\.ap-southeast-2\.amazoncognito\.com$/.test(domain) ||
        !ingestToken || ingestToken.length < 32 || ingestToken === env.WORKER_TOKEN) {
      throw Error('Missing production account or database configuration')
    }
    Object.assign(config, { production, cognitoEnabled: true, pool, client, voiceClient, domain, origin, ingestToken })
  } else if (hosted) {
    Object.assign(config, { production: false, hosted: true, cognitoEnabled: false })
  }

  if (!production && !hosted && (config.host !== '127.0.0.1' || worker.hostname !== '127.0.0.1')) {
    throw new Error('AWS development mode requires loopback')
  }
  if (production && worker.hostname !== '127.0.0.1' && worker.protocol !== 'https:') {
    throw new Error('WORKER_URL must use HTTPS in production')
  }
  if (!env.WORKER_TOKEN || env.WORKER_TOKEN.length < 32) {
    throw new Error('Start the protected development services with npm run dev:aws')
  }
  if (!production && !hosted && (!env.DEV_ACCESS_TOKEN || env.DEV_ACCESS_TOKEN.length < 32 || env.DEV_ACCESS_TOKEN === env.WORKER_TOKEN)) {
    throw new Error('Start the protected development services with npm run dev:aws')
  }
  if (hosted && (!config.sessionSecret || config.sessionSecret.length < 16)) {
    throw new Error('Set SESSION_SECRET (at least 16 characters) in hosted production mode')
  }
  const family = env.FAMILY_ID ?? 'home'
  if (!/^[a-z0-9-]{1,48}$/.test(family)) throw new Error('Invalid FAMILY_ID')
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(env.S3_BUCKET_NAME ?? '')) {
    throw new Error('Set S3_BUCKET_NAME to the private project bucket')
  }
  return {
    ...config, family, bucket: env.S3_BUCKET_NAME,
    recipeTable: env.RECIPE_TABLE?.trim() || 'andaaz-se-recipes',
    playbackStateTable: env.PLAYBACK_STATE_TABLE?.trim() || 'RecipePlaybackState',
    defaultAlexaHandleId: env.DEFAULT_ALEXA_HANDLE_ID?.trim() || 'shared_arpit_dadi',
    profile: (production || hosted || hasEnvAwsCreds || useTaskRole) ? undefined : env.AWS_PROFILE || 'andaaz-team',
    accessToken: env.DEV_ACCESS_TOKEN, workerToken: env.WORKER_TOKEN,
    maxBytes: integer(env.MAX_VIDEO_MB ?? 100, 'MAX_VIDEO_MB', 1, 250) * 1024 * 1024,
    maxSeconds: integer(env.MAX_VIDEO_SECONDS ?? 300, 'MAX_VIDEO_SECONDS', 1, 1800),
    pollMs: integer(env.POLL_SECONDS ?? 8, 'POLL_SECONDS', 3, 60) * 1000,
    postSeconds: integer(env.UPLOAD_EXPIRY_SECONDS ?? 300, 'UPLOAD_EXPIRY_SECONDS', 30, 900),
  }
}
