// Structured JSON logger for Supabase Edge Functions.
// All entries are single-line JSON so they are queryable in Functions Logs.

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogArgs {
  level: LogLevel;
  fn: string;
  request_id: string;
  session_id?: string;
  nick?: string;
  msg: string;
  extra?: Record<string, unknown>;
}

export function log(args: LogArgs): void {
  const { level, fn, request_id, session_id, nick, msg, extra } = args;
  const record: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    fn,
    request_id,
    msg,
  };
  if (session_id !== undefined) record.session_id = session_id;
  if (nick !== undefined) record.nick = nick;
  if (extra !== undefined) record.extra = extra;
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(record));
}

export function logDebug(args: Omit<LogArgs, "level">): void {
  log({ level: "debug", ...args });
}
export function logInfo(args: Omit<LogArgs, "level">): void {
  log({ level: "info", ...args });
}
export function logWarn(args: Omit<LogArgs, "level">): void {
  log({ level: "warn", ...args });
}
export function logError(args: Omit<LogArgs, "level">): void {
  log({ level: "error", ...args });
}
