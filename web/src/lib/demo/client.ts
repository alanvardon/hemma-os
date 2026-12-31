// client.ts — how the Supabase client is set up in demo mode: signed in as a
// fictional person, with every request answered in memory (backend.ts). The data
// is loaded with the first request, so it costs the normal app nothing.
import type { SupabaseClientOptions } from '@supabase/supabase-js'
import { DEMO_USER } from './people'

export const DEMO_URL = 'https://demo.invalid'
// Its own key: supabase-js tells other tabs about sign-ins by this name.
const STORAGE_KEY = 'hemma-demo-auth'
const FAR_FUTURE = 4102444800 // 2100-01-01, so the token is never renewed

export const demoUser = {
  id: DEMO_USER.id, aud: 'authenticated', role: 'authenticated', email: DEMO_USER.email,
  app_metadata: {}, user_metadata: {}, factors: [], created_at: '2026-01-01T00:00:00Z',
}

function demoSession(): string {
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const token = [
    part({ alg: 'HS256', typ: 'JWT' }),
    part({ sub: demoUser.id, email: demoUser.email, role: 'authenticated', aud: 'authenticated', aal: 'aal1', exp: FAR_FUTURE }),
    'demo-signature-0', // never checked, but its length has to be possible
  ].join('.')
  return JSON.stringify({
    access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: FAR_FUTURE, refresh_token: 'demo', user: demoUser,
  })
}

let backend: Promise<(request: Request) => Promise<Response>> | null = null

const demoFetch: typeof fetch = async (input, init) => {
  backend ??= import('./backend').then((b) => b.createDemoBackend())
  return (await backend)(new Request(input, init))
}

export function demoClientOptions(): SupabaseClientOptions<'public'> {
  const auth = new Map([[STORAGE_KEY, demoSession()]])
  return {
    global: { fetch: demoFetch },
    auth: {
      storageKey: STORAGE_KEY,
      storage: {
        getItem: (key) => auth.get(key) ?? null,
        setItem: (key, value) => { auth.set(key, value) },
        removeItem: (key) => { auth.delete(key) },
      },
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }
}
