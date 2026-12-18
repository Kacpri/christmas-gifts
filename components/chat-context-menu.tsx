"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ChatMenuAction =
  | "pin"
  | "unpin"
  | "mute"
  | "unmute"
  | "archive"
  | "restore"
  | "delete"
  | "leave-group"
  | "delete-group";

export interface ChatMenuItem {
  action: ChatMenuAction;
  label: string;
  destructive?: boolean;
}

export interface ChatContextMenuState {
  key: string;
  name: string;
  items: ChatMenuItem[];
  position: { x: number; y: number } | null;
}

export function ChatContextMenu({
  state,
  onSelect,
  onClose,
}: {
  state: ChatContextMenuState | null;
  onSelect: (action: ChatMenuAction) => void;
  onClose: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const isDesktop = useRef(false);

  useEffect(() => {
    isDesktop.current = window.matchMedia("(min-width: 768px)").matches;
  }, []);

  useEffect(() => {
    if (state) {
      requestAnimationFrame(() => setVisible(true));
    } else {
      setVisible(false);
    }
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const handler = (e: MouseEvent) => {
      if (isDesktop.current && popoverRef.current) {
        if (!popoverRef.current.contains(e.target as Node)) onClose();
      }
    };
    const escHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", escHandler);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", escHandler);
    };
  }, [state, onClose]);

  const handleSelect = useCallback(
    (action: ChatMenuAction) => {
      setVisible(false);
      setTimeout(() => onSelect(action), 150);
    },
    [onSelect]
  );

  if (!state) return null;

  const isMobile = !isDesktop.current;

  if (isMobile) {
    return (
      <div
        className={`fixed inset-0 z-[80] flex items-end transition-opacity duration-200 ${
          visible ? "opacity-100" : "opacity-0"
        }`}
      >
        <div
          className="absolute inset-0 bg-black/30"
          onClick={() => {
            setVisible(false);
            setTimeout(onClose, 200);
          }}
        />
        <div
          ref={sheetRef}
          className={`relative w-full rounded-t-2xl bg-surface p-4 shadow-lg transition-transform duration-200 ${
            visible ? "translate-y-0" : "translate-y-full"
          }`}
        >
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-input-line" />
          <p className="mb-2 truncate text-sm font-semibold text-ink">
            {state.name}
          </p>
          <div className="flex flex-col gap-0.5">
            {state.items.map((item) => (
              <button
                key={item.action}
                type="button"
                onClick={() => handleSelect(item.action)}
                className={`rounded-xl px-4 py-3 text-left text-sm font-medium transition-colors ${
                  item.destructive
                    ? "text-danger hover:bg-danger/10"
                    : "text-ink hover:bg-mist"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setVisible(false);
              setTimeout(onClose, 200);
            }}
            className="mt-2 w-full rounded-xl bg-mist px-4 py-3 text-sm font-semibold text-muted"
          >
            Anuluj
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={popoverRef}
      className={`fixed z-[80] min-w-[180px] rounded-xl border border-line bg-surface p-1 shadow-lg transition-opacity duration-150 ${
        visible ? "opacity-100" : "opacity-0"
      }`}
      style={{
        left: state.position?.x ?? 0,
        top: state.position?.y ?? 0,
      }}
    >
      <p className="px-3 py-1.5 text-xs font-semibold text-muted">
        {state.name}
      </p>
      {state.items.map((item) => (
        <button
          key={item.action}
          type="button"
          onClick={() => handleSelect(item.action)}
          className={`block w-full rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
            item.destructive
              ? "text-danger hover:bg-danger/10"
              : "text-ink hover:bg-mist"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function useLongPress(onLongPress: () => void, ms = 500) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firedRef = useRef(false);

  const onPointerDown = useCallback(() => {
    firedRef.current = false;
    timerRef.current = setTimeout(() => {
      firedRef.current = true;
      onLongPress();
    }, ms);
  }, [onLongPress, ms]);

  const onPointerUp = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const onPointerLeave = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const wasLongPress = useCallback(() => {
    return firedRef.current;
  }, []);

  return { onPointerDown, onPointerUp, onPointerLeave, wasLongPress };
}
