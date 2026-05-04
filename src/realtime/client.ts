import {
  createClient,
  RealtimeChannel,
  RealtimePostgresChangesPayload,
  SupabaseClient,
} from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../api/config";
import { errorMessage } from "../errors";
import * as log from "../log";

/**
 * Shape of a row in `public.events`. The backend INSERTs these from the
 * edge functions; Realtime broadcasts them to subscribers filtered by
 * `session_id`. Payload shape is `kind`-dependent — callers narrow as
 * needed.
 */
export interface EventRow {
  id: string;
  session_id: string;
  nick: string;
  kind: string;
  payload: Record<string, unknown> | null;
  created_at: string;
}

export interface SessionSubscription {
  dispose: () => void;
}

let cachedClient: SupabaseClient | undefined;

function getClient(): SupabaseClient {
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        // No browser-style session persistence inside the extension host.
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedClient;
}

/**
 * Subscribe to all `events` rows for a given session. `onEvent` is fired
 * for each INSERT row that matches `session_id=eq.<sessionId>`. The
 * returned disposable cancels the channel.
 *
 * The Supabase SDK handles reconnection automatically; we just log
 * channel-state transitions so the Output panel makes the wire visible.
 */
export function subscribeSession(
  sessionId: string,
  onEvent: (row: EventRow) => void
): SessionSubscription {
  const client = getClient();
  const channelName = `events:session:${sessionId}`;
  log.info(`rt subscribe ${channelName}`);

  const channel: RealtimeChannel = client
    .channel(channelName)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "events",
        filter: `session_id=eq.${sessionId}`,
      },
      (payload: RealtimePostgresChangesPayload<EventRow>) => {
        const row = payload.new as EventRow | undefined;
        if (!row) return;
        log.debug(
          `rt event session=${sessionId} kind=${row.kind} nick=${row.nick}`
        );
        try {
          onEvent(row);
        } catch (err: unknown) {
          log.error(
            `rt onEvent threw for kind=${row.kind}: ${errorMessage(err)}`
          );
        }
      }
    )
    .subscribe((status, err) => {
      if (err) {
        log.warn(
          `rt status=${status} session=${sessionId} err=${errorMessage(err)}`
        );
      } else {
        log.debug(`rt status=${status} session=${sessionId}`);
      }
    });

  return {
    dispose: () => {
      log.info(`rt unsubscribe ${channelName}`);
      void client.removeChannel(channel).catch((err: unknown) => {
        log.warn(`rt removeChannel failed: ${errorMessage(err)}`);
      });
    },
  };
}
