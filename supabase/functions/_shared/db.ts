// Service-role Supabase client + tiny typed helpers for ext-luz edge functions.
// The service role key bypasses RLS, so these helpers are the trusted layer
// where all authorization decisions must already have happened upstream.

import {
  createClient,
  SupabaseClient,
} from "https://esm.sh/@supabase/supabase-js@2.45.0";

export type EventKind =
  | "joined"
  | "cloning"
  | "typing"
  | "tests-running"
  | "tests-done"
  | "attention-requested"
  | "submitted";

export interface SessionRow {
  id: string;
  professor_login: string;
  base_repo: string;
  title: string;
  created_at: string;
  ended_at: string | null;
}

export interface StudentRow {
  session_id: string;
  nick: string;
  display_name: string;
  avatar_url: string;
  fork_url: string | null;
  joined_at: string;
}

export interface SnapshotRow {
  session_id: string;
  nick: string;
  kind: EventKind;
  payload: Record<string, unknown>;
  created_at: string;
}

let cached: SupabaseClient | null = null;

export function createServiceClient(): SupabaseClient {
  if (cached) return cached;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) {
    throw new Error(
      "missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in edge function env"
    );
  }
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}

export interface CreateSessionInput {
  id: string;
  professor_login: string;
  base_repo: string;
  title: string;
}

export async function createSession(
  input: CreateSessionInput
): Promise<SessionRow> {
  const sb = createServiceClient();
  const { data, error } = await sb
    .from("sessions")
    .insert({
      id: input.id,
      professor_login: input.professor_login,
      base_repo: input.base_repo,
      title: input.title,
    })
    .select("*")
    .single();
  if (error) throw new Error(`createSession: ${error.message}`);
  return data as SessionRow;
}

export async function getSession(id: string): Promise<SessionRow | null> {
  const sb = createServiceClient();
  const { data, error } = await sb
    .from("sessions")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`getSession: ${error.message}`);
  return (data as SessionRow | null) ?? null;
}

export async function getSnapshots(session_id: string): Promise<SnapshotRow[]> {
  const sb = createServiceClient();
  const { data, error } = await sb
    .from("student_snapshots")
    .select("*")
    .eq("session_id", session_id);
  if (error) throw new Error(`getSnapshots: ${error.message}`);
  return (data ?? []) as SnapshotRow[];
}

export interface UpsertStudentInput {
  session_id: string;
  nick: string;
  display_name: string;
  avatar_url: string;
  fork_url?: string | null;
}

export async function upsertStudent(
  input: UpsertStudentInput
): Promise<StudentRow> {
  const sb = createServiceClient();
  const { data, error } = await sb
    .from("students")
    .upsert(
      {
        session_id: input.session_id,
        nick: input.nick,
        display_name: input.display_name,
        avatar_url: input.avatar_url,
        fork_url: input.fork_url ?? null,
      },
      { onConflict: "session_id,nick" }
    )
    .select("*")
    .single();
  if (error) throw new Error(`upsertStudent: ${error.message}`);
  return data as StudentRow;
}

export interface InsertEventInput {
  session_id: string;
  nick: string;
  kind: EventKind;
  payload?: Record<string, unknown>;
}

export async function insertEvent(input: InsertEventInput): Promise<void> {
  const sb = createServiceClient();
  const { error } = await sb.from("events").insert({
    session_id: input.session_id,
    nick: input.nick,
    kind: input.kind,
    payload: input.payload ?? {},
  });
  if (error) throw new Error(`insertEvent: ${error.message}`);
}
