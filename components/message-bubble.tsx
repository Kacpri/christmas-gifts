"use client";

import {
  memo,
  useEffect,
  useRef,
  useState,
  useActionState,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { createPortal } from "react-dom";

import { type ActionResult } from "@/app/actions";
import { ConfirmDialog, type ConfirmState } from "@/components/confirm-dialog";
import { Lightbox } from "@/components/lightbox";
import {
  attachReplies,
  type ChatMessage,
  type ReplyRef,
} from "@/lib/chat-message";
import { timeOf } from "@/lib/format";
import { EXTRA_REACTION_EMOJIS, REACTION_EMOJIS } from "@/lib/reactions";
import { useMediaQuery } from "@/lib/use-media-query";

export { attachReplies };
export type { ChatMessage, ReplyRef };

const empty: ActionResult = { ok: false };

export const dayKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

export function DateSeparator({ createdAt }: { createdAt: string }) {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    const d = new Date(createdAt);
    const now = new Date();
    const startOfDay = (x: Date) =>
      new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
    let text: string;
    if (diffDays <= 0) {
      text = "Dziś";
    } else if (diffDays === 1) {
      text = "Wczoraj";
    } else {
      const opts: Intl.DateTimeFormatOptions = {
        weekday: "long",
        day: "numeric",
        month: "long",
      };
      if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
      text = d.toLocaleDateString("pl-PL", opts);
      text = text.charAt(0).toUpperCase() + text.slice(1);
    }
    setLabel(text);
  }, [createdAt]);
  if (!label) return null;
  return (
    <div className="flex justify-center pt-2 pb-3" aria-hidden>
      <span className="rounded-full bg-[#dcebe1] px-2.5 py-1 text-xs font-medium leading-4 text-[#4a5c50] dark:bg-sage-200 dark:text-muted">
        {label}
      </span>
    </div>
  );
}

const URL_RE = /(https?:\/\/[^\s]+)/g;

function renderMessageText(text: string) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const idx = match.index ?? 0;
    if (idx > last) parts.push(text.slice(last, idx));
    parts.push(
      <a
        key={`${idx}-${match[0]}`}
        href={match[0]}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="underline"
      >
        {match[0]}
      </a>
    );
    last = idx + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export type MessageStatus = "sent" | "delivered" | "read";

function TimeTicks({
  isOwn,
  status,
  createdAt,
  editedAt,
  variant,
}: {
  isOwn: boolean;
  status?: MessageStatus;
  createdAt: string;
  editedAt: string | null;
  variant: "inline" | "below";
}) {
  const label =
    status === "sent"
      ? "Wysłana"
      : status === "delivered"
        ? "Dostarczona"
        : "Odczytana";
  return (
    <span
      suppressHydrationWarning
      className={
        variant === "inline"
          ? `ml-1.5 whitespace-nowrap text-xs tabular-nums ${
              isOwn ? "text-white/80" : "text-[var(--chat-time)]"
            }`
          : `text-xs tabular-nums ${
              isOwn ? "text-white/80" : "text-[var(--chat-time)]"
            }`
      }
    >
      {timeOf(createdAt)}
      {isOwn && status && (
        <span
          title={label}
          aria-label={label}
          className={`ml-1 inline-flex translate-y-[1px] items-center ${
            status === "read" ? "text-sky-300" : "text-white/70"
          }`}
        >
          <TicksIcon double={status !== "sent"} />
        </span>
      )}
      {editedAt ? " · edytowano" : ""}
    </span>
  );
}

function MessageBubbleBase({
  message,
  isOwn,
  meId,
  editAction,
  deleteAction,
  onToggleReaction,
  onReply,
  onQuoteClick,
  status,
  showTime = true,
  showName = true,
  hasTail = true,
  inGroup = false,
  isLastMessage = false,
  pinned = false,
  editSignal = null,
  onBubbleClick,
  onLongPress,
  onCopy,
}: {
  message: ChatMessage;
  isOwn: boolean;
  meId: string;
  editAction: (
    prev: ActionResult,
    formData: FormData
  ) => Promise<ActionResult>;
  deleteAction: (formData: FormData) => Promise<ActionResult>;
  onToggleReaction?: (messageId: number, emoji: string) => void;
  onReply?: (message: ChatMessage) => void;
  onQuoteClick?: (messageId: number) => void;
  status?: MessageStatus;
  showTime?: boolean;
  showName?: boolean;
  hasTail?: boolean;
  inGroup?: boolean;
  isLastMessage?: boolean;
  pinned?: boolean;
  editSignal?: { id: number; n: number } | null;
  onBubbleClick?: (id: number) => void;
  onLongPress?: (message: ChatMessage) => void;
  onCopy?: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState("");
  const [editState, editFormAction, editPending] = useActionState(
    editAction,
    empty
  );
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [picker, setPicker] = useState<{
    left: number;
    top: number;
    side: "above" | "below";
  } | null>(null);
  const [pickerExpanded, setPickerExpanded] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const touchTimer = useRef<number | null>(null);
  const touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const lastTouchAtRef = useRef(0);
  const lastTouchEndAtRef = useRef(0);
  const [hovered, setHovered] = useState(false);
  const isDesktop = useMediaQuery("(min-width: 768px)");

  useEffect(() => {
    if (editing) editInputRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (editState.ok) {
      setEditing(false);
      setEditValue("");
    }
  }, [editState]);

  useEffect(() => {
    if (editSignal && editSignal.id === message.id) {
      setEditValue(message.text);
      setEditing(true);
    }
  }, [editSignal, message.id, message.text]);

  useEffect(() => {
    if (!menu && !picker) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(null);
        setPicker(null);
        setPickerExpanded(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [menu, picker]);

  useEffect(() => {
    if (!picker) return;
    const onScroll = () => {
      setPicker(null);
      setPickerExpanded(false);
    };
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [picker]);

  const canMenu = isOwn && !message.deleted && !editing;
  const canTouch = !message.deleted && !editing;

  const hasReactions = message.reactions.length > 0;
  const isFirst = message.replyTo != null || !inGroup;
  const isLast = hasTail;
  const isAlone = isFirst && isLast && !hasReactions;

  const topOuter = isFirst ? "16px" : "2px";
  const bottomOuter = isAlone
    ? "16px"
    : hasReactions || isLast
      ? "6px"
      : "2px";
  const bubbleRadius = isOwn
    ? `16px ${topOuter} ${bottomOuter} 16px`
    : `${topOuter} 16px 16px ${bottomOuter}`;

  const PICKER_W = 244;
  const PICKER_H = 42;
  const PANEL_H = 74;

  function openPickerAt(anchor: DOMRect, prefer: "above" | "below") {
    const c = bubbleRef.current?.closest(".chat-scroll");
    const cRect = c
      ? c.getBoundingClientRect()
      : {
          left: 0,
          right: window.innerWidth,
          top: 0,
          bottom: window.innerHeight,
        };
    const topInset = isDesktop ? 4 : 56;
    const clamp = (v: number, min: number, max: number) =>
      Math.max(min, Math.min(v, max));
    const left = clamp(
      anchor.left + anchor.width / 2 - PICKER_W / 2,
      cRect.left + 4,
      Math.max(cRect.left + 4, cRect.right - PICKER_W - 4)
    );
    const aboveTop = anchor.top - PICKER_H - 10;
    const belowTop = anchor.bottom + 10;
    const fitsAbove = aboveTop >= cRect.top + topInset;
    const fitsBelow = belowTop + PICKER_H <= cRect.bottom - 4;
    let top: number;
    let side: "above" | "below";
    if (prefer === "above" ? fitsAbove : fitsBelow) {
      top = prefer === "above" ? aboveTop : belowTop;
      side = prefer;
    } else if (prefer === "above" ? fitsBelow : fitsAbove) {
      top = prefer === "above" ? belowTop : aboveTop;
      side = prefer === "above" ? "below" : "above";
    } else {
      const t = prefer === "above" ? aboveTop : belowTop;
      top = clamp(
        t,
        cRect.top + topInset,
        Math.max(cRect.top + topInset, cRect.bottom - PICKER_H - 4)
      );
      side = prefer;
    }
    setPickerExpanded(false);
    setPicker({ left, top, side });
  }

  return (
    <>
      <div
        className={`relative z-1 flex max-w-[min(75%,30rem)] flex-col ${
          editing ? "min-w-48" : ""
        }`}
      >
      {!isOwn &&
        showName &&
        !message.deleted &&
        !editing &&
        message.senderName && (
          <p className="mb-1 px-1.5 text-[11px] font-semibold leading-4 text-[#4a5c50] dark:text-muted">
            {message.senderName}
          </p>
        )}
      <div
        ref={bubbleRef}
        style={{ borderRadius: bubbleRadius }}
        className={`group relative w-full select-none px-3 pt-1.5 pb-1.5 ${
          isOwn
            ? "bg-accent text-white"
            : "border border-[var(--chat-bubble-border)] bg-surface"
        }`}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          if (message.deleted || editing) return;
          onBubbleClick?.(message.id);
        }}
        onContextMenu={(e) => {
          if (Date.now() - lastTouchAtRef.current < 1000) {
            e.preventDefault();
            return;
          }
          if (!canMenu) return;
          if (
            e.target instanceof HTMLElement &&
            e.target.closest("a")
          ) {
            return;
          }
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        onTouchStart={
          canTouch
            ? (e) => {
                const t = e.touches[0];
                touchOrigin.current = { x: t.clientX, y: t.clientY };
                lastTouchAtRef.current = Date.now();
                suppressClickRef.current = false;
                if (touchTimer.current != null) {
                  window.clearTimeout(touchTimer.current);
                }
                touchTimer.current = window.setTimeout(() => {
                  touchTimer.current = null;
                  suppressClickRef.current = true;
                  const el = bubbleRef.current;
                  if (el) openPickerAt(el.getBoundingClientRect(), "above");
                  onLongPress?.(message);
                }, 500);
              }
            : undefined
        }
        onTouchMove={
          canTouch
            ? (e) => {
                if (touchTimer.current == null || !touchOrigin.current) {
                  return;
                }
                const t = e.touches[0];
                const o = touchOrigin.current;
                if (
                  Math.abs(t.clientX - o.x) > 10 ||
                  Math.abs(t.clientY - o.y) > 10
                ) {
                  window.clearTimeout(touchTimer.current);
                  touchTimer.current = null;
                }
              }
            : undefined
        }
        onTouchEnd={
          canTouch
            ? () => {
                lastTouchEndAtRef.current = Date.now();
                if (touchTimer.current != null) {
                  window.clearTimeout(touchTimer.current);
                  touchTimer.current = null;
                }
              }
            : undefined
        }
      >
        {message.deleted ? (
          <>
            <p
              className={`text-[15px] italic leading-5 ${
                isOwn ? "text-white/70" : "text-placeholder"
              }`}
            >
              Wiadomość usunięta
            </p>
            <p
              suppressHydrationWarning
              className={`mt-1 text-right text-xs tabular-nums ${
                isOwn ? "text-white/80" : "text-[var(--chat-time)]"
              }`}
            >
              {timeOf(message.createdAt)}
            </p>
          </>
        ) : editing ? (
          <form action={editFormAction} className="flex flex-col gap-2">
            <input type="hidden" name="id" value={message.id} />
            <input
              ref={editInputRef}
              name="text"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              required
              maxLength={500}
              autoComplete="off"
              aria-label="Edytuj wiadomość"
              className="w-full rounded border border-input-line bg-surface px-2 py-1 text-sm text-ink"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={editPending || !editValue.trim()}
                className="text-[10px] font-medium underline disabled:opacity-50"
              >
                Zapisz
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="text-[10px] underline"
              >
                Anuluj
              </button>
              {!editState.ok && editState.error && (
                <span className="text-[10px] text-white/70">
                  {editState.error}
                </span>
              )}
            </div>
          </form>
        ) : (
          <>
            {message.replyTo && (
              <QuoteBlock
                quote={message.replyTo}
                isOwn={isOwn}
                onClick={onQuoteClick}
              />
            )}
            {message.imageUrl && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightbox(true);
                }}
                aria-label="Powiększ zdjęcie"
                className="mb-1 block overflow-hidden rounded-lg"
              >
                <img
                  src={message.imageUrl}
                  alt=""
                  loading="lazy"
                  width={message.imageWidth ?? undefined}
                  height={message.imageHeight ?? undefined}
                  className="block max-h-52 w-auto max-w-full"
                />
              </button>
            )}
            {message.text ? (
              <p className="whitespace-pre-wrap break-words text-[15px] leading-5">
                {renderMessageText(message.text)}
                {showTime && (
                  <span className="inline-flex items-center gap-0.5">
                    <TimeTicks
                      isOwn={isOwn}
                      status={status}
                      createdAt={message.createdAt}
                      editedAt={message.editedAt}
                      variant="inline"
                    />
                    {isLastMessage && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openPickerAt(
                            e.currentTarget.getBoundingClientRect(),
                            "above"
                          );
                        }}
                        aria-label="Dodaj reakcję"
                        title="Dodaj reakcję"
                        className={`-my-1 flex h-5 w-5 items-center justify-center rounded transition-opacity ${
                          isOwn
                            ? "text-white/60 hover:text-white"
                            : "text-faint hover:text-ink"
                        } ${
                          isDesktop
                            ? "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                            : "opacity-100"
                        }`}
                      >
                        <SmileyIcon />
                      </button>
                    )}
                  </span>
                )}
              </p>
            ) : showTime ? (
              <p className="mt-1 flex items-center justify-end gap-0.5">
                <TimeTicks
                  isOwn={isOwn}
                  status={status}
                  createdAt={message.createdAt}
                  editedAt={message.editedAt}
                  variant="below"
                />
                {isLastMessage && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openPickerAt(
                        e.currentTarget.getBoundingClientRect(),
                        "above"
                      );
                    }}
                    aria-label="Dodaj reakcję"
                    title="Dodaj reakcję"
                    className={`-my-1 flex h-5 w-5 items-center justify-center rounded transition-opacity ${
                      isOwn
                        ? "text-white/60 hover:text-white"
                        : "text-faint hover:text-ink"
                    } ${
                      isDesktop
                        ? "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        : "opacity-100"
                    }`}
                  >
                    <SmileyIcon />
                  </button>
                )}
              </p>
            ) : null}
            {isDesktop && (hovered || pinned) && (
              <div
                className={`absolute top-1/2 flex -translate-y-1/2 items-center gap-0.5 ${
                  isOwn ? "right-full pr-1.5" : "left-full pl-1.5"
                }`}
              >
                {canMenu && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setMenu({ x: rect.right - 112, y: rect.bottom + 6 });
                    }}
                    aria-label="Opcje wiadomości"
                    title="Opcje wiadomości"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[#4a5c50] transition-colors hover:bg-icon-hover hover:text-ink dark:text-muted"
                  >
                    <DotsIcon />
                  </button>
                )}
                {onReply && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onReply(message);
                    }}
                    aria-label="Odpowiedz"
                    title="Odpowiedz"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[#4a5c50] transition-colors hover:bg-icon-hover hover:text-ink dark:text-muted"
                  >
                    <ReplyIcon />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const c = e.currentTarget.closest(".chat-scroll");
                    const cRect = c
                      ? c.getBoundingClientRect()
                      : {
                          left: 0,
                          right: window.innerWidth,
                          top: 0,
                          bottom: window.innerHeight,
                        };
                    const clamp = (v: number, min: number, max: number) =>
                      Math.max(min, Math.min(v, max));
                    const left = clamp(
                      isOwn ? rect.right - PICKER_W : rect.left,
                      cRect.left + 4,
                      Math.max(cRect.left + 4, cRect.right - PICKER_W - 4)
                    );
                    const belowTop = rect.bottom + 10;
                    const aboveTop = rect.top - PICKER_H - 10;
                    let top: number;
                    let side: "above" | "below";
                    if (belowTop + PICKER_H <= cRect.bottom - 4) {
                      top = belowTop;
                      side = "below";
                    } else if (aboveTop >= cRect.top + 4) {
                      top = aboveTop;
                      side = "above";
                    } else {
                      top = clamp(
                        belowTop,
                        cRect.top + 4,
                        Math.max(cRect.top + 4, cRect.bottom - PICKER_H - 4)
                      );
                      side = "below";
                    }
                    setPickerExpanded(false);
                    setPicker({ left, top, side });
                  }}
                  aria-label="Dodaj reakcję"
                  title="Dodaj reakcję"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#4a5c50] transition-colors hover:bg-icon-hover hover:text-ink dark:text-muted"
                >
                  <SmileyIcon />
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {!message.deleted && !editing && message.reactions.length > 0 && (
        <div
          className={`reactions ${
            isOwn ? "reactions-own" : "reactions-received"
          }`}
        >
          {message.reactions.map((r) => (
            <button
              key={r.emoji}
              type="button"
              onClick={() => onToggleReaction?.(message.id, r.emoji)}
              aria-label={`Reakcja ${r.emoji}: ${r.users.length}`}
                className={`inline-flex min-w-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[13px] leading-5 ${
                r.users.includes(meId)
                  ? "border-accent bg-surface text-accent-deep"
                  : "border-[var(--chat-chip-border)] bg-[var(--chat-chip-bg)] text-[var(--chat-chip-ink)]"
              }`}
            >
              <span aria-hidden className="text-[15px]">
                {r.emoji}
              </span>
              {r.users.length > 1 && (
                <span className="tabular-nums">{r.users.length}</span>
              )}
            </button>
          ))}
        </div>
      )}
      </div>
      {menu &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[60]"
              onClick={() => setMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu(null);
              }}
            />
            <div
              className="fixed z-[70] min-w-28 overflow-hidden rounded-lg border border-line bg-surface py-1 text-sm shadow-lg"
              style={{
                left: Math.max(8, Math.min(menu.x, window.innerWidth - 128)),
                top: Math.max(8, Math.min(menu.y, window.innerHeight - 96)),
              }}
            >
              <button
                type="button"
                className="block w-full px-3 py-1.5 text-left hover:bg-sage-150"
                onClick={() => {
                  setMenu(null);
                  setEditValue(message.text);
                  setEditing(true);
                }}
              >
                Edytuj
              </button>
              {message.text && (
                <button
                  type="button"
                  className="block w-full px-3 py-1.5 text-left hover:bg-sage-150"
                  onClick={() => {
                    setMenu(null);
                    onCopy?.(message.text);
                  }}
                >
                  Kopiuj
                </button>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  setMenu(null);
                  setConfirm({
                    message: "Usunąć wiadomość?",
                    confirmLabel: "Usuń",
                    tone: "danger",
                    onConfirm: () => deleteAction(fd),
                  });
                }}
              >
                <input type="hidden" name="id" value={message.id} />
                <button
                  type="submit"
                  className="block w-full px-3 py-1.5 text-left text-red-600 hover:bg-sage-150"
                >
                  Usuń
                </button>
              </form>
            </div>
          </>,
          document.body
        )}
      {picker &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[60]"
              onClick={() => {
                if (Date.now() - lastTouchEndAtRef.current < 400) return;
                setPicker(null);
                setPickerExpanded(false);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (Date.now() - lastTouchAtRef.current < 1000) return;
                setPicker(null);
                setPickerExpanded(false);
              }}
            />
            <div
              className="picker-in fixed z-[70] flex gap-0.5 rounded-full border border-line bg-surface p-1 shadow-lg"
              style={{ left: picker.left, top: picker.top }}
            >
              {REACTION_EMOJIS.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => {
                    onToggleReaction?.(message.id, e);
                    setPicker(null);
                    setPickerExpanded(false);
                  }}
                  aria-label={`Reakcja ${e}`}
                  className="grid h-8 w-8 place-items-center rounded-full text-lg hover:bg-mist"
                >
                  {e}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPickerExpanded((x) => !x)}
                aria-label="Więcej reakcji"
                aria-expanded={pickerExpanded}
                className={`grid h-8 w-8 place-items-center rounded-full text-base font-semibold transition-colors hover:bg-mist ${
                  pickerExpanded ? "bg-mist text-ink" : "text-muted"
                }`}
              >
                +
              </button>
            </div>
            {pickerExpanded && (
              <div
                className="picker-in fixed z-[70] grid w-[244px] grid-cols-6 place-items-center gap-0.5 rounded-full border border-line bg-surface p-1 shadow-lg"
                style={{
                  left: picker.left,
                  top:
                    picker.side === "above"
                      ? Math.max(8, picker.top - PANEL_H - 4)
                      : Math.min(
                          window.innerHeight - PANEL_H - 8,
                          picker.top + PICKER_H + 4
                        ),
                }}
              >
                {EXTRA_REACTION_EMOJIS.map((e) => (
                  <button
                    key={e}
                    type="button"
                    onClick={() => {
                      onToggleReaction?.(message.id, e);
                      setPicker(null);
                      setPickerExpanded(false);
                    }}
                    aria-label={`Reakcja ${e}`}
                    className="grid h-8 w-8 place-items-center rounded-full text-lg hover:bg-mist"
                  >
                    {e}
                  </button>
                ))}
              </div>
            )}
          </>,
          document.body
        )}
      {lightbox && message.imageUrl && (
        <Lightbox src={message.imageUrl} onClose={() => setLightbox(false)} />
      )}

      <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}

export const MessageBubble = memo(MessageBubbleBase);

const SWIPE_REVEAL = 126;
const ICON_HIDE = 56;

export function SwipeToReply({
  id,
  message,
  isOwn,
  disabled,
  onReply,
  className,
  highlighted = false,
  children,
}: {
  id: number;
  message: ChatMessage;
  isOwn: boolean;
  disabled?: boolean;
  onReply: (message: ChatMessage) => void;
  className?: string;
  highlighted?: boolean;
  children: ReactNode;
}) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const [dragDx, setDragDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const horizontalRef = useRef(false);
  const dir = isOwn ? -1 : 1;

  if (isDesktop || disabled) {
    return (
      <div
        data-msg-id={id}
        className={`${className ?? ""} ${
          highlighted ? "-mx-3 bg-sage-100 px-3 dark:bg-sage-150" : ""
        }`}
      >
        {children}
      </div>
    );
  }

  const onTouchStart = (e: ReactTouchEvent) => {
    const t = e.touches[0];
    startRef.current = { x: t.clientX, y: t.clientY };
    horizontalRef.current = false;
  };

  const onTouchMove = (e: ReactTouchEvent) => {
    const s = startRef.current;
    if (!s) return;
    const t = e.touches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (!horizontalRef.current) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) && dx * dir > 0) {
        horizontalRef.current = true;
        setDragging(true);
      } else if (Math.abs(dy) > 12) {
        startRef.current = null;
        return;
      } else {
        return;
      }
    }
    setDragDx(Math.max(0, Math.abs(dx)) * dir);
  };

  const onTouchEnd = () => {
    if (horizontalRef.current) {
      if (Math.abs(dragDx) >= SWIPE_REVEAL) {
        onReply(message);
      }
      setDragDx(0);
      setDragging(false);
    }
    startRef.current = null;
    horizontalRef.current = false;
  };

  return (
    <div
      data-msg-id={id}
      className="relative touch-pan-y"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute top-1/2 z-0 grid h-10 w-10 place-items-center text-ink ${
          isOwn ? "right-0" : "left-0"
        }`}
        style={{
          opacity: dragging ? Math.min(1, Math.abs(dragDx) / SWIPE_REVEAL) : 0,
          transform: `translate(${
            (isOwn ? 1 : -1) *
            ICON_HIDE *
            (1 - Math.min(1, Math.abs(dragDx) / SWIPE_REVEAL))
          }px, -50%)`,
          transition: dragging
            ? "none"
            : "transform 200ms ease-out, opacity 200ms ease-out",
        }}
      >
        <ReplyIcon />
      </span>
      <div
        className={`${className ?? ""} ${
          highlighted ? "-mx-3 bg-sage-100 px-3 dark:bg-sage-150" : ""
        }`}
        style={{
          transform: dragDx !== 0 ? `translateX(${dragDx}px)` : undefined,
          transition: dragging ? "none" : "transform 200ms ease-out",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function SmileyIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <line x1="9" x2="9.01" y1="9" y2="9" />
      <line x1="15" x2="15.01" y1="9" y2="9" />
    </svg>
  );
}

function DotsIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </svg>
  );
}

function ReplyIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <polyline points="9 17 4 12 9 7" />
      <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
    </svg>
  );
}

function TicksIcon({ double }: { double: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {double ? (
        <>
          <path d="M18 6 7 17l-5-5" />
          <path d="m22 10-7.5 7.5L13 16" />
        </>
      ) : (
        <path d="M20 6 9 17l-5-5" />
      )}
    </svg>
  );
}

function QuoteBlock({
  quote,
  isOwn,
  onClick,
}: {
  quote: ReplyRef;
  isOwn: boolean;
  onClick?: (messageId: number) => void;
}) {
  return (
    <button
      type="button"
      disabled={quote.deleted}
      onClick={(e) => {
        e.stopPropagation();
        if (!quote.deleted) onClick?.(quote.id);
      }}
      className={`mb-1.5 block w-full rounded-lg border-l-2 px-2 py-1 text-left ${
        isOwn ? "border-white/50 bg-white/15" : "border-accent bg-mist"
      } ${quote.deleted ? "cursor-default" : "cursor-pointer"}`}
    >
      <span
        className={`block text-xs font-semibold ${
          isOwn ? "text-white" : "text-ink"
        }`}
      >
        {quote.senderName}
      </span>
      <span
        className={`block truncate text-xs ${
          isOwn ? "text-white/80" : "text-muted"
        }`}
      >
        {quote.deleted ? "Wiadomość usunięta" : quote.text || "Zdjęcie"}
      </span>
    </button>
  );
}
