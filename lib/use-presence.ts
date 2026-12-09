"use client";

import { useEffect, useRef, useState } from "react";

import { touchLastSeen } from "@/app/actions";
import { createClient } from "@/lib/supabase/client";

const CHANNEL = "presence";

type PresenceUser = { user: string };

function onlineFromState(
  state: Record<string, { user: string }[]>
): Set<string> {
  const out = new Set<string>();
  for (const list of Object.values(state)) {
    for (const p of list) out.add(p.user);
  }
  return out;
}

/**
 * Presence na kanale "presence" (Supabase Realtime Presence):
 * - "online" = użytkownik ma otwartą, widoczną kartę z aplikacją
 * - przy ukryciu/zamknięciu karty opuszczamy presence i zapisujemy last_seen_at
 * - lastSeen: wartości startowe z serwera + znacznik "teraz" dla osób,
 *   które były online w tej sesji i wyszły offline
 */
export function usePresence(
  me: string,
  initialLastSeen: Record<string, string | null | undefined>
) {
  const [online, setOnline] = useState<Set<string>>(() => new Set());
  const [lastSeen, setLastSeen] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(initialLastSeen)) {
      if (v) out[k] = v;
    }
    return out;
  });

  const initialRef = useRef(initialLastSeen);
  initialRef.current = initialLastSeen;
  const seenRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setLastSeen((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [k, v] of Object.entries(initialRef.current)) {
        if (!v) continue;
        if (!next[k] || v > next[k]) {
          next[k] = v;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [initialLastSeen]);

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let left = false;

    const refresh = () => {
      if (!channel) return;
      const nowOnline = onlineFromState(channel.presenceState<PresenceUser>());
      for (const u of nowOnline) seenRef.current.add(u);
      setOnline(nowOnline);
      setLastSeen((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const u of seenRef.current) {
          if (u === me || nowOnline.has(u) || next[u]) continue;
          next[u] = new Date().toISOString();
          changed = true;
        }
        return changed ? next : prev;
      });
    };

    const join = async () => {
      if (channel || cancelled) return;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled || !session) return;
      await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (cancelled) return;
      channel = supabase
        .channel(CHANNEL)
        .on("presence", { event: "sync" }, refresh)
        .on("presence", { event: "join" }, refresh)
        .on("presence", { event: "leave" }, refresh)
        .subscribe(async (status) => {
          if (status === "SUBSCRIBED" && channel) {
            await channel.track({ user: me });
            refresh();
          }
        });
      left = false;
    };

    const leave = () => {
      if (left) return;
      left = true;
      if (channel) {
        void channel.untrack().catch(() => {});
        supabase.removeChannel(channel);
        channel = null;
      }
      setOnline((prev) => {
        if (!prev.has(me)) return prev;
        const next = new Set(prev);
        next.delete(me);
        return next;
      });
      void touchLastSeen();
    };

    void join();

    const onVisibility = () => {
      if (document.visibilityState === "hidden") leave();
      else void join();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", leave);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", leave);
      if (channel) supabase.removeChannel(channel);
    };
  }, [me]);

  return { online, lastSeen };
}
