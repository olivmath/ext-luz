/**
 * Hardcoded Supabase project coordinates. VS Code extensions don't have
 * a runtime env mechanism (no `.env`, no shell vars), so the public
 * project URL and the anon key live as constants. The anon key is safe
 * to ship — RLS deny-all + service-role-only edge functions guarantee
 * the anon key can only invoke functions, never read tables directly.
 */

export const SUPABASE_URL = "https://infoyuyekawclobqcmpe.supabase.co";

// Public anon key (JWT). Pulled from `supabase projects api-keys` for
// project ref `infoyuyekawclobqcmpe`. Safe to commit — see RLS in the
// `20260504020000_rls.sql` migration.
export const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImluZm95dXlla2F3Y2xvYnFjbXBlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc4NDU2NzEsImV4cCI6MjA5MzQyMTY3MX0.MH600If8BUqQIAg7dmwLKbNUIJAsxQaFyojOJeA3n-4";

export const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;
