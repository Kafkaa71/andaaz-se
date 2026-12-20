import test from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { readConfig } from '../src/config/env.js'
import { createAuthService } from '../src/services/authStore.js'

function startServer(envOverrides = {}, appOptions = {}) {
  const config = readConfig({
    APP_MODE: 'local',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    GOOGLE_CLIENT_ID: 'test-google-client-id',
    GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:5173/api/auth/google/callback',
    ...envOverrides,
  })
  const authStore = createAuthService(config)
  const app = createApp(config, undefined, undefined, {
    authStore,
    persistAuth: false,
    ...appOptions,
  })
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, origin: `http://127.0.0.1:${port}` })
    })
  })
}

function cookieHeader(setCookies = []) {
  return setCookies.map((c) => c.split(';')[0]).join('; ')
}

test('public feed and comments are readable without login', async () => {
  const { server, origin } = await startServer()
  try {
    const feedRes = await fetch(`${origin}/api/recipes`)
    assert.equal(feedRes.status, 200)
    const feed = await feedRes.json()
    assert.ok(Array.isArray(feed.recipes) && feed.recipes.length > 0)

    const detailRes = await fetch(`${origin}/api/recipes/gajar-halwa-001`)
    assert.equal(detailRes.status, 200)

    const commentsRes = await fetch(`${origin}/api/recipes/gajar-halwa-001/comments`)
    assert.equal(commentsRes.status, 200)
    const data = await commentsRes.json()
    assert.ok(Array.isArray(data.comments))

    const meRes = await fetch(`${origin}/api/auth/me`)
    assert.equal(meRes.status, 200)
    assert.deepEqual(await meRes.json(), { user: null })

    const provRes = await fetch(`${origin}/api/auth/providers`)
    assert.deepEqual(await provRes.json(), { google: true })
  } finally {
    server.close()
  }
})

test('write endpoints return 401 when logged out and succeed after signup/login', async () => {
  const { server, origin } = await startServer()
  try {
    // Unauthenticated write attempts must all return 401.
    const c401 = await fetch(`${origin}/api/recipes/gajar-halwa-001/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Looks delicious!' }),
    })
    assert.equal(c401.status, 401)

    const r401 = await fetch(`${origin}/api/recipes/gajar-halwa-001/reactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: true }),
    })
    assert.equal(r401.status, 401)

    const u401 = await fetch(`${origin}/api/jobs/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    assert.equal(u401.status, 401)

    const a401 = await fetch(`${origin}/api/recipes/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    assert.equal(a401.status, 401)

    // Weak password rejected with 400.
    const weak = await fetch(`${origin}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dadi', email: 'dadi@example.com', password: '123' }),
    })
    assert.equal(weak.status, 400)

    // Signup succeeds and returns HttpOnly SameSite=Lax session cookie.
    const signupRes = await fetch(`${origin}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Priya', email: 'priya@example.com', password: 'secretpassword' }),
    })
    assert.equal(signupRes.status, 201)
    const setCookies = signupRes.headers.getSetCookie()
    assert.ok(setCookies.some((c) => c.startsWith('andaaz_session=') && /HttpOnly/i.test(c) && /SameSite=Lax/i.test(c)))
    const cookie = cookieHeader(setCookies)

    // Duplicate signup returns 409.
    const dup = await fetch(`${origin}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Priya 2', email: 'priya@example.com', password: 'secretpassword' }),
    })
    assert.equal(dup.status, 409)

    // Wrong password login returns 401.
    const badLogin = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'priya@example.com', password: 'wrongpassword' }),
    })
    assert.equal(badLogin.status, 401)

    // Authenticated comment and reaction succeed.
    const commentRes = await fetch(`${origin}/api/recipes/gajar-halwa-001/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ text: 'Just like my grandmother made!' }),
    })
    assert.equal(commentRes.status, 201)
    const commentData = await commentRes.json()
    assert.equal(commentData.comment.authorName, 'Priya')

    const reactRes = await fetch(`${origin}/api/recipes/gajar-halwa-001/reactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ on: true }),
    })
    assert.equal(reactRes.status, 200)
    assert.deepEqual(await reactRes.json(), {
      ok: true,
      liked: true,
      likedByMe: true,
      isLiked: true,
      likes: 1,
    })

    // Authenticated analyze now passes auth check and returns 503 AWS_MODE_REQUIRED (not 401).
    const analyzeAuthed = await fetch(`${origin}/api/recipes/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({}),
    })
    assert.equal(analyzeAuthed.status, 503)

    // /api/auth/me returns the logged-in user.
    const meAuthed = await fetch(`${origin}/api/auth/me`, { headers: { Cookie: cookie } })
    const meData = await meAuthed.json()
    assert.equal(meData.user.email, 'priya@example.com')

    // Logout clears session cookie with 204.
    const logoutRes = await fetch(`${origin}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } })
    assert.equal(logoutRes.status, 204)
    assert.ok(logoutRes.headers.getSetCookie().some((c) => c.startsWith('andaaz_session=;') && /Max-Age=0/i.test(c)))
  } finally {
    server.close()
  }
})

test('Google OAuth initiates PKCE redirect and creates a session cookie on callback', async () => {
  const mockFetch = async (url) => {
    const target = String(url)
    if (target.startsWith('https://oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-google-token' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (target.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) {
      return new Response(
        JSON.stringify({
          sub: 'google-uid-123',
          email: 'dadi.google@example.com',
          name: 'Savitri Devi',
          picture: 'https://example.com/avatar.png',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    throw new Error(`Unexpected fetch: ${target}`)
  }

  const { server, origin } = await startServer({}, { fetchImpl: mockFetch })
  try {
    // 1. Initiate OAuth flow
    const initRes = await fetch(`${origin}/api/auth/google`, { redirect: 'manual' })
    assert.equal(initRes.status, 302)
    const location = new URL(initRes.headers.get('location'))
    assert.equal(location.origin, 'https://accounts.google.com')
    assert.equal(location.pathname, '/o/oauth2/v2/auth')
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256')
    assert.ok(location.searchParams.get('code_challenge'))
    assert.equal(location.searchParams.get('scope'), 'openid email profile')
    const state = location.searchParams.get('state')
    assert.ok(state)

    const oauthCookie = cookieHeader(initRes.headers.getSetCookie())
    assert.ok(oauthCookie.includes('andaaz_oauth='))

    // 2. Callback with mismatched state fails cleanly
    const badCb = await fetch(`${origin}/api/auth/google/callback?code=abc&state=wrong`, {
      redirect: 'manual',
      headers: { Cookie: oauthCookie },
    })
    assert.equal(badCb.status, 302)
    assert.ok(badCb.headers.get('location').includes('/settings?authError=invalid_state'))

    // 3. Callback with matching state exchanges code & issues HttpOnly session cookie
    const okCb = await fetch(`${origin}/api/auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`, {
      redirect: 'manual',
      headers: { Cookie: oauthCookie },
    })
    assert.equal(okCb.status, 302)
    assert.equal(okCb.headers.get('location'), '/')
    const sessionCookies = okCb.headers.getSetCookie()
    assert.ok(sessionCookies.some((c) => c.startsWith('andaaz_session=') && /HttpOnly/i.test(c)))

    // 4. Session works on /api/auth/me
    const sessionCookie = cookieHeader(sessionCookies.filter((c) => c.startsWith('andaaz_session=')))
    const meRes = await fetch(`${origin}/api/auth/me`, { headers: { Cookie: sessionCookie } })
    const me = await meRes.json()
    assert.equal(me.user.email, 'dadi.google@example.com')
    assert.equal(me.user.name, 'Savitri Devi')
    assert.equal(me.user.provider, 'google')
  } finally {
    server.close()
  }
})
