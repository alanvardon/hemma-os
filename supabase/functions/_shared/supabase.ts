// The single place where the Edge Functions' Supabase library version is
// pinned. It is an exact version because these functions hold the service key:
// a deploy must not pick up whatever was published last. It matched
// web/package-lock.json when it was set. To upgrade: change it here, regenerate
// ../deno.lock (see README.md, "Dependencies") and redeploy the functions.
export { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.110.0'
