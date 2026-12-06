// bank-feed — plan 169. Månadsavslut's bank feed via Enable Banking (PSD2 AIS).
// AUTHENTICATED endpoint (verify_jwt = true in supabase/config.toml).
//
// Thin runtime shell (plan 170 F7): the request handler (auth, dispatch,
// actions, error vocabulary and logging rules) lives in
// ../_shared/bank-feed-handler.ts, where Vitest covers it. This file only
// wires the real dependencies: Deno.env, the supabase-js clients and the
// Enable Banking client. The caller is resolved from their own JWT (anon-key
// client + auth.getUser); the service-role client is used ONLY for the
// bank_feed_* RPCs (20261203110000_bank_feed_rpc.sql), each of which is scoped
// to that user id.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createEbClient } from '../_shared/bank-feed-api.ts'
import { handleRequest, type HandlerDeps } from '../_shared/bank-feed-handler.ts'

const realDeps: HandlerDeps = {
  env: (name) => Deno.env.get(name),
  getUser: (jwt, { supabaseUrl, anonKey }) => {
    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    })
    return userClient.auth.getUser(jwt)
  },
  rpc: ({ supabaseUrl, serviceKey }) => {
    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    return async (fn, args) => {
      const { data, error } = await db.rpc(fn, args)
      return { data, error }
    }
  },
  eb: ({ appId, privateKeyPem }) => createEbClient({ appId, privateKeyPem }),
}

Deno.serve((req: Request) => handleRequest(req, realDeps))
