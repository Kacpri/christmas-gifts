"use client";

import { useCallback, useState } from "react";

function readSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

function writeSet(key: string, set: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify([...set]));
  } catch {
    /* ignore */
  }
}

function useSetState(key: string) {
  const [set, setSet] = useState<Set<string>>(() => readSet(key));

  const toggle = useCallback(
    (item: string) => {
      setSet((prev) => {
        const next = new Set(prev);
        if (next.has(item)) {
          next.delete(item);
        } else {
          next.add(item);
        }
        writeSet(key, next);
        return next;
      });
    },
    [key]
  );

  const add = useCallback(
    (item: string) => {
      setSet((prev) => {
        const next = new Set(prev);
        next.add(item);
        writeSet(key, next);
        return next;
      });
    },
    [key]
  );

  const remove = useCallback(
    (item: string) => {
      setSet((prev) => {
        const next = new Set(prev);
        next.delete(item);
        writeSet(key, next);
        return next;
      });
    },
    [key]
  );

  const has = useCallback((item: string) => set.has(item), [set]);

  return { set, toggle, add, remove, has };
}

export function usePinnedChats() {
  return useSetState("chats-pinned");
}

export function useMutedChats() {
  return useSetState("chats-muted");
}

export function useArchivedChats() {
  return useSetState("chats-archived");
}

export function useHiddenDmPeers() {
  return useSetState("chats-hidden-dm");
}
