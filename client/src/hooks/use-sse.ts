import { useEffect, useRef } from "react";
import { queryClient } from "@/lib/queryClient";

function invalidateThread(relationId?: string, includeUnread = true) {
  queryClient.invalidateQueries({ queryKey: ["/api/messages/conversations"] });
  if (includeUnread) {
    queryClient.invalidateQueries({ queryKey: ["/api/messages/unread-count"] });
  }
  if (relationId) {
    queryClient.invalidateQueries({ queryKey: ["/api/messages/conversations", relationId] });
  }
}

const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 60_000;

export function useSSE(enabled: boolean = true) {
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let delay = RETRY_MIN_MS;

    const connect = () => {
      if (stopped) return;
      const es = new EventSource("/api/messages/stream", { withCredentials: true });
      eventSourceRef.current = es;
      es.onopen = () => {
        delay = RETRY_MIN_MS;
      };

      es.addEventListener("new_message", (event) => {
        try {
          const data = JSON.parse(event.data);
          invalidateThread(data.relationId);
        } catch {
          invalidateThread();
        }
      });

      es.addEventListener("message_sent", (event) => {
        try {
          const data = JSON.parse(event.data);
          invalidateThread(data.relationId, false);
        } catch {
          invalidateThread(undefined, false);
        }
      });

      es.addEventListener("messages_read", (event) => {
        try {
          const data = JSON.parse(event.data);
          invalidateThread(data.relationId);
        } catch {
          invalidateThread();
        }
      });

      es.addEventListener("message_deleted", (event) => {
        try {
          const data = JSON.parse(event.data);
          invalidateThread(data.relationId);
        } catch {
          invalidateThread();
        }
      });

      // EventSource does not expose the HTTP status: ask the session. Logged
      // out (expired, suspended) -> refresh the user, the AuthGuard sends
      // them to the login page and this hook is disabled. Otherwise
      // (network, server restart) retry, slower and slower.
      es.onerror = async () => {
        es.close();
        if (stopped) return;
        try {
          const res = await fetch("/api/auth/me", { credentials: "include" });
          if (res.status === 401) {
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            return;
          }
        } catch {
          // offline: retry below
        }
        if (stopped) return;
        retryTimer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, RETRY_MAX_MS);
      };
    };

    connect();

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
    };
  }, [enabled]);
}
