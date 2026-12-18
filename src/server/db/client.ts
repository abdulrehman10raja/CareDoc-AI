import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DbFault } from "./fault";

let cachedClient: SupabaseClient | null = null;
let cachedKey = "";

export function getSupabaseAdmin(
  env: NodeJS.ProcessEnv = process.env,
): SupabaseClient {
  const url = env.SUPABASE_URL?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !serviceKey) {
    throw new DbFault("CONFIG_MISSING");
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new DbFault("CONFIG_MISSING");
  }

  if (parsed.protocol !== "https:") {
    throw new DbFault("CONFIG_MISSING");
  }

  const cacheFingerprint = `${url}::${serviceKey.length}`;
  if (cachedClient && cachedKey === cacheFingerprint) {
    return cachedClient;
  }

  cachedClient = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedKey = cacheFingerprint;
  return cachedClient;
}
