"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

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

function ActionIcon({ action }: { action: ChatMenuAction }) {
  const cls = "h-4 w-4 shrink-0";
  switch (action) {
    case "pin":
    case "unpin":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={cls} aria-hidden>
          <path d="M12 17v5M9 10.76V7a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3.76a2 2 0 0 0 .59 1.42l1.7 1.7A1 1 0 0 1 16.6 15H7.4a1 1 0 0 1-.7-1.7l1.7-1.7A2 2 0 0 0 9 10.76Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      );
    case "mute":
    case "unmute":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={cls} aria-hidden>
          <path d="M13.73 21a2 2 0 0 1-3.46 0M18.63 13A17.89 17.89 0 0 1 18 8M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.33-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          {action === "mute" && <path d="M1 1l22 22" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>}
        </svg>
      );
    case "archive":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={cls} aria-hidden>
          <path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      );
    case "restore":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={cls} aria-hidden>
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      );
    case "delete":
    case "leave-group":
    case "delete-group":
      return (
        <svg viewBox="0 0 24 24" fill="none" className={cls} aria-hidden>
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      );
  }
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

  if (!isDesktop.current) {
    return createPortal(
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
                className={`flex items-center gap-3 rounded-xl px-4 py-3 text-left text-sm font-medium transition-colors ${
                  item.destructive
                    ? "text-danger hover:bg-danger/10"
                    : "text-ink hover:bg-mist"
                }`}
              >
                <ActionIcon action={item.action} />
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
      </div>,
      document.body
    );
  }

  const x = state.position?.x ?? 0;
  const y = state.position?.y ?? 0;

  return createPortal(
    <div
      ref={popoverRef}
      className={`fixed z-[80] min-w-[190px] rounded-xl border border-line bg-surface p-1 shadow-lg transition-opacity duration-100 ${
        visible ? "opacity-100" : "opacity-0"
      }`}
      style={{ left: x, top: y }}
    >
      <p className="px-3 py-1.5 text-xs font-semibold text-muted">
        {state.name}
      </p>
      {state.items.map((item) => (
        <button
          key={item.action}
          type="button"
          onClick={() => handleSelect(item.action)}
          className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
            item.destructive
              ? "text-danger hover:bg-danger/10"
              : "text-ink hover:bg-mist"
          }`}
        >
          <ActionIcon action={item.action} />
          {item.label}
        </button>
      ))}
    </div>,
    document.body
  );
}
