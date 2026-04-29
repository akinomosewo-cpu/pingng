// src/lib/supabase.js
// Supabase client — reads keys from .env (VITE_ prefix = exposed to browser)
// If keys are missing, all calls return gracefully so app still works offline.

import { createClient } from '@supabase/supabase-js';

const URL  = import.meta.env.VITE_SUPABASE_URL  ?? '';
const KEY  = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';

// Export null if not configured — callers must handle this
export const supabase = (URL && KEY)
	? createClient(URL, KEY, {
		realtime: { timeout: 10000 },
		auth:     { persistSession: false }
	})
	: null;

export const isSupabaseReady = !!(URL && KEY);
