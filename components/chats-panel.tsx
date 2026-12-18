"use client";

import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useActionState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  addGroupMembers,
  deleteAnonDm,
  deleteChildChatMessage,
  deleteDm,
  deleteGroupChatMessage,
  deleteMessage,
  deleteZrutkaMessage,
  editAnonDm,
  editChildChatMessage,
  editDm,
  editGroupChatMessage,
  editMessage,
  editZrutkaMessage,
  leaveGroupChat,
  markAnonDmRead,
  markChildChatRead,
  markDmRead,
  markGroupChatRead,
  markThreadRead,
  markZrutkaRead,
  removeGroupMember,
  sendAnonDm,
  sendChildChatMessage,
  sendDm,
  sendGroupChatMessage,
  sendMessage,
  sendZrutkaMessage,
  type ActionResult,
} from "@/app/actions";
import { Avatar } from "@/components/avatar";
import { BottomSheet } from "@/components/bottom-sheet";
import { ConfirmDialog, type ConfirmState } from "@/components/confirm-dialog";
import {
  DateSeparator,
  MessageBubble,
  SwipeToReply,
  attachReplies,
  dayKey,
  type ChatMessage,
  type MessageStatus,
} from "@/components/message-bubble";
import { Presence } from "@/components/presence";
import { ScrollToBottomButton } from "@/components/scroll-to-bottom-button";
import { lastSeenOf, listTimeOf, plural } from "@/lib/format";
import { declineName, firstWord } from "@/lib/declension";
import { notify } from "@/lib/notify";
import { chatPhotoUrl } from "@/lib/chat-photo";
import { applyReaction } from "@/lib/reactions";
import { createClient } from "@/lib/supabase/client";
import { usePhotoAttachment } from "@/lib/use-photo-attachment";
import { useMediaQuery } from "@/lib/use-media-query";
import { usePresence } from "@/lib/use-presence";
import {
  usePinnedChats,
  useMutedChats,
  useArchivedChats,
  useHiddenDmPeers,
} from "@/lib/use-chat-list-state";
import {
  ChatContextMenu,
  type ChatContextMenuState,
  type ChatMenuAction,
} from "@/components/chat-context-menu";

export type Thread = {
  lotteryType: number;
  drawerId: string;
  draweeId: string;
  label: string;
  messages: ChatMessage[];
  unread: number;
};

export type DmThread = {
  peerId: string;
  label: string;
  avatarUrl: string | null;
  peerLastSeenAt: string | null;
  peerLastReadAt: string | null;
  messages: ChatMessage[];
  unread: number;
};

export type DmParticipant = {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  lastSeenAt: string | null;
};

export type AnonDmThread = {
  conversationId: number;
  isAnonSender: boolean;
  peerName: string;
  peerAvatarUrl: string | null;
  messages: ChatMessage[];
  unread: number;
};

export type ChildChatThread = {
  conversationId: number;
  childId: number;
  isOpener: boolean;
  peerName: string;
  peerAvatarUrl: string | null;
  isAnon: boolean;
  peerIds: string[];
  peerLastSeenAt: string | null;
  peerLastReadAt: string | null;
  senderNames: Record<string, string>;
  messages: ChatMessage[];
  unread: number;
};

export type ZrutkaChatThread = {
  zrutkaId: number;
  childName: string;
  wishText: string;
  target: number;
  status: "active" | "closed";
  messages: ChatMessage[];
  unread: number;
};

export type GroupChatThread = {
  groupId: number;
  name: string;
  creatorId: string;
  memberIds: string[];
  messages: ChatMessage[];
  unread: number;
};

export type ChildPickerItem = {
  id: number;
  name: string;
  avatarUrl: string | null;
  isMyChild: boolean;
  hasNamedReservation: boolean;
};

type ChildInfo = {
  childId: number;
  isOpener: boolean;
  peerName: string;
  peerAvatarUrl: string | null;
  isAnon: boolean;
  senderNames: Record<string, string>;
};

const empty: ActionResult = { ok: false };

const ltKey = (t: {
  lotteryType: number;
  drawerId: string;
  draweeId: string;
}) => `lt:${t.lotteryType}-${t.drawerId}-${t.draweeId}`;

const dmKey = (peerId: string) => `dm:${peerId}`;
const dmPeerOf = (key: string) => key.slice(3);

const anonKey = (conversationId: number) => `anon:${conversationId}`;
const anonConvOf = (key: string) => Number(key.slice(5));

const childKey = (conversationId: number) => `child:${conversationId}`;
const childConvOf = (key: string) => Number(key.slice(6));

const zrutkaKey = (zrutkaId: number) => `zr:${zrutkaId}`;
const zrutkaOf = (key: string) => Number(key.slice(3));

const groupKey = (groupId: number) => `gc:${groupId}`;
const groupOf = (key: string) => Number(key.slice(3));

function applyReactionToMessages(
  list: ChatMessage[],
  messageId: number,
  emoji: string,
  userId: string,
  add: boolean
): ChatMessage[] {
  return list.map((m) =>
    m.id === messageId
      ? { ...m, reactions: applyReaction(m.reactions, emoji, userId, add) }
      : m
  );
}

type DbMessage = {
  id: number;
  lottery_type: number;
  drawer_id: string;
  drawee_id: string;
  sender_id: string;
  text: string;
  image_path: string | null;
  image_width: number | null;
  image_height: number | null;
  reply_to_id: number | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
};

type DbRead = {
  lottery_type: number;
  drawer_id: string;
  drawee_id: string;
  last_read_at: string;
};

type Tag = "z listy" | "tematyczny" | "anonimowy" | "dziecko" | "zrzutka" | "grupa";

type ListItem = {
  key: string;
  name: string;
  tag?: Tag;
  last: ChatMessage | null;
  unread: number;
  kind: "lottery" | "dm" | "anon" | "child" | "zrutka" | "group";
  avatarUrl?: string | null;
  lotteryType?: number;
  drawerId?: string;
  draweeId?: string;
  peerId?: string;
  conversationId?: number;
  zrutkaId?: number;
  groupId?: number;
  isAnon?: boolean;
  online?: boolean;
};

const FILTER_TAGS: ("all" | Tag | "archiwum")[] = [
  "all",
  "z listy",
  "tematyczny",
  "anonimowy",
  "dziecko",
  "zrzutka",
  "grupa",
  "archiwum",
];

const GROUP_GAP_MS = 60_000;

function tagBgClass(tag: Tag) {
  if (tag === "z listy") return "bg-sage-200";
  if (tag === "tematyczny") return "bg-honey-200";
  if (tag === "anonimowy") return "bg-violet-200";
  if (tag === "zrzutka") return "bg-blue-100 dark:bg-[#1a2a3a]";
  if (tag === "grupa") return "bg-sage-100";
  return "bg-rose-200";
}

function tagTextClass(tag: Tag) {
  if (tag === "z listy") return "text-list-ink";
  if (tag === "tematyczny") return "text-honey-800";
  if (tag === "anonimowy") return "text-violet-800";
  if (tag === "zrzutka") return "text-blue-700 dark:text-[#8ab0d0]";
  if (tag === "grupa") return "text-sage-800";
  return "text-rose-800";
}

function TagPillIcon({ tag, size = 12 }: { tag: Tag; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2.4,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (tag === "z listy") {
    return (
      <svg {...common}>
        <line x1="8" x2="21" y1="6" y2="6" />
        <line x1="8" x2="21" y1="12" y2="12" />
        <line x1="8" x2="21" y1="18" y2="18" />
        <line x1="3" x2="3.01" y1="6" y2="6" />
        <line x1="3" x2="3.01" y1="12" y2="12" />
        <line x1="3" x2="3.01" y1="18" y2="18" />
      </svg>
    );
  }
  if (tag === "tematyczny") {
    return (
      <svg {...common}>
        <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
        <circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />
      </svg>
    );
  }
  if (tag === "anonimowy") {
    return (
      <svg {...common}>
        <path d="M9 10h.01" />
        <path d="M15 10h.01" />
        <path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z" />
      </svg>
    );
  }
  if (tag === "dziecko") {
    return (
      <svg {...common}>
        <path d="M9 12h.01" />
        <path d="M15 12h.01" />
        <path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5" />
        <path d="M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 2c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1" />
      </svg>
    );
  }
  if (tag === "zrzutka") {
    return (
      <svg {...common}>
        <path d="M11 17h3v2a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a3.16 3.16 0 0 0 2-2h1a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1a5 5 0 0 0-2-4V3a4 4 0 0 0-3.2 1.6l-.3.4H11a6 6 0 0 0-6 6v1a5 5 0 0 0 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1z" />
        <path d="M16 10h.01" />
        <path d="M2 8v1a2 2 0 0 0 2 2h1" />
      </svg>
    );
  }
  if (tag === "grupa") {
    return (
      <svg {...common}>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M9 10h.01" />
      <path d="M15 10h.01" />
      <path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z" />
    </svg>
  );
}

function TopReplyIcon() {
  return (
    <svg
      width="18"
      height="18"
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

function TopPencilIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

function TopTrashIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
      <line x1="10" x2="10" y1="11" y2="17" />
      <line x1="14" x2="14" y1="11" y2="17" />
    </svg>
  );
}

function TopCopyIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  );
}

function TagPill({ tag, iconOnly = false }: { tag: Tag; iconOnly?: boolean }) {
  return (
    <span
      title={tag}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full ${
        iconOnly ? "h-5 w-5 justify-center" : "px-2 py-1 text-xs font-bold leading-4"
      } ${tagTextClass(tag)} ${iconOnly ? "" : tagBgClass(tag)}`}
    >
      <TagPillIcon tag={tag} size={iconOnly ? 16 : 12} />
      {!iconOnly && tag}
    </span>
  );
}

function AnonBadge({ iconOnly = false }: { iconOnly?: boolean }) {
  if (iconOnly) {
    return (
      <span
        title="anonimowy"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-violet-800"
      >
        <TagPillIcon tag="anonimowy" size={16} />
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-200 px-2 py-1 text-xs font-bold leading-4 text-violet-800">
      <TagPillIcon tag="anonimowy" />
      anonimowy
    </span>
  );
}

function LotteryAvatar({
  mystery,
  tag,
  size = 48,
}: {
  mystery: boolean;
  tag: Tag;
  size?: number;
}) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full ${tagBgClass(tag)} ${tagTextClass(tag)}`}
      style={{ width: size, height: size }}
    >
      {mystery ? (
        <span
          className="font-bold leading-none"
          style={{ fontSize: Math.round(size * 0.5) }}
        >
          ?
        </span>
      ) : (
        <svg
          width={Math.round(size * 0.5)}
          height={Math.round(size * 0.5)}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="8" width="18" height="4" rx="1" />
          <path d="M12 8v13" />
          <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
          <path d="M7.5 8a2.5 2.5 0 0 1 0-5C9.5 3 12 5 12 8c0-3 2.5-5 4.5-5a2.5 2.5 0 0 1 0 5" />
        </svg>
      )}
    </span>
  );
}

function ZrutkaAvatar({ size = 48 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-blue-100 text-blue-700"
      style={{ width: size, height: size }}
    >
      <svg
        width={Math.round(size * 0.5)}
        height={Math.round(size * 0.5)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M11 17h3v2a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a3.16 3.16 0 0 0 2-2h1a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1a5 5 0 0 0-2-4V3a4 4 0 0 0-3.2 1.6l-.3.4H11a6 6 0 0 0-6 6v1a5 5 0 0 0 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1z" />
        <path d="M16 10h.01" />
        <path d="M2 8v1a2 2 0 0 0 2 2h1" />
      </svg>
    </span>
  );
}

function GroupAvatar({ size = 48 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-sage-100 text-sage-800"
      style={{ width: size, height: size }}
    >
      <svg
        width={Math.round(size * 0.5)}
        height={Math.round(size * 0.5)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    </span>
  );
}

function ChatBubbleIcon() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M22 2L11 13" />
      <path d="M22 2l-7 20-4-9-9-4 20-7z" />
    </svg>
  );
}

function ImageIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </svg>
  );
}

function ArrowLeftIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M19 12H5" />
      <path d="M12 19l-7-7 7-7" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

const draftStorageKey = (me: string, key: string) =>
  `chat-draft-v1:${me}:${key}`;

function loadDraft(me: string, key: string): string {
  try {
    return localStorage.getItem(draftStorageKey(me, key)) ?? "";
  } catch {
    return "";
  }
}

function saveDraft(me: string, key: string, text: string) {
  try {
    if (text) {
      localStorage.setItem(draftStorageKey(me, key), text);
    } else {
      localStorage.removeItem(draftStorageKey(me, key));
    }
  } catch {
    // localStorage niedostępny — ignoruj
  }
}

export type ChatsPanelHandle = {
  openNewChat: () => void;
  goBack: () => boolean;
  toggleListCollapsed: () => void;
  readonly level: number;
};

type ChatsPanelProps = {
  me: string;
  threads: Thread[];
  lotteryDone: boolean;
  collapsed: boolean;
  participants: DmParticipant[];
  dmThreads: DmThread[];
  anonThreads: AnonDmThread[];
  childThreads: ChildChatThread[];
  zrutkaThreads: ZrutkaChatThread[];
  groupChatThreads: GroupChatThread[];
  kids: ChildPickerItem[];
  openChildRequest?: { childId: number } | null;
  onOpenChildHandled?: () => void;
  onUnreadChange?: (total: number) => void;
  onListCollapsedChange?: (collapsed: boolean) => void;
};

export const ChatsPanel = forwardRef<ChatsPanelHandle, ChatsPanelProps>(
  function ChatsPanel(
    {
      me,
      threads,
      lotteryDone,
      collapsed,
      participants,
      dmThreads,
      anonThreads,
      childThreads,
      zrutkaThreads,
      groupChatThreads,
      kids,
      openChildRequest,
      onOpenChildHandled,
      onUnreadChange,
      onListCollapsedChange,
    },
    ref
  ) {
  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    try {
      return localStorage.getItem("chats-selected-key");
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (selectedKey) {
        localStorage.setItem("chats-selected-key", selectedKey);
      } else {
        localStorage.removeItem("chats-selected-key");
      }
    } catch {
      // localStorage niedostępny — ignoruj
    }
  }, [selectedKey]);
  const [listCollapsed, setListCollapsed] = useState(false);
  const [listCollapsedReady, setListCollapsedReady] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem("chats-list-collapsed") === "1") {
        setListCollapsed(true);
      }
    } catch {
      // localStorage niedostępny — ignoruj
    }
    setListCollapsedReady(true);
  }, []);
  useEffect(() => {
    if (!listCollapsedReady) return;
    try {
      if (listCollapsed) {
        localStorage.setItem("chats-list-collapsed", "1");
      } else {
        localStorage.removeItem("chats-list-collapsed");
      }
    } catch {
      // localStorage niedostępny — ignoruj
    }
  }, [listCollapsed, listCollapsedReady]);
  useEffect(() => {
    if (!listCollapsedReady) return;
    onListCollapsedChange?.(listCollapsed);
  }, [listCollapsed, listCollapsedReady, onListCollapsedChange]);
  const [lotteryMsgs, setLotteryMsgs] = useState<
    Record<string, ChatMessage[]>
  >(() => Object.fromEntries(threads.map((t) => [ltKey(t), t.messages])));
  const [dmMsgs, setDmMsgs] = useState<Record<string, ChatMessage[]>>(
    () => Object.fromEntries(dmThreads.map((t) => [t.peerId, t.messages]))
  );
  const [anonMsgs, setAnonMsgs] = useState<Record<string, ChatMessage[]>>(
    () =>
      Object.fromEntries(
        anonThreads.map((t) => [anonKey(t.conversationId), t.messages])
      )
  );
  const [lotteryUnread, setLotteryUnread] = useState<Record<string, number>>(
    () => Object.fromEntries(threads.map((t) => [ltKey(t), t.unread]))
  );
  const [dmUnread, setDmUnread] = useState<Record<string, number>>(
    () => Object.fromEntries(dmThreads.map((t) => [t.peerId, t.unread]))
  );
  const [anonUnread, setAnonUnread] = useState<Record<string, number>>(
    () =>
      Object.fromEntries(
        anonThreads.map((t) => [anonKey(t.conversationId), t.unread])
      )
  );
  const [childMsgs, setChildMsgs] = useState<Record<string, ChatMessage[]>>(
    () =>
      Object.fromEntries(
        childThreads.map((t) => [childKey(t.conversationId), t.messages])
      )
  );
  const [childUnread, setChildUnread] = useState<Record<string, number>>(
    () =>
      Object.fromEntries(
        childThreads.map((t) => [childKey(t.conversationId), t.unread])
      )
  );
  const [zrutkaMsgs, setZrutkaMsgs] = useState<Record<string, ChatMessage[]>>(
    () =>
      Object.fromEntries(
        zrutkaThreads.map((t) => [zrutkaKey(t.zrutkaId), t.messages])
      )
  );
  const [zrutkaUnread, setZrutkaUnread] = useState<Record<string, number>>(
    () =>
      Object.fromEntries(
        zrutkaThreads.map((t) => [zrutkaKey(t.zrutkaId), t.unread])
      )
  );
  const [groupMsgs, setGroupMsgs] = useState<Record<string, ChatMessage[]>>(
    () =>
      Object.fromEntries(
        groupChatThreads.map((t) => [groupKey(t.groupId), t.messages])
      )
  );
  const [groupUnread, setGroupUnread] = useState<Record<string, number>>(
    () =>
      Object.fromEntries(
        groupChatThreads.map((t) => [groupKey(t.groupId), t.unread])
      )
  );
  const [groupMembers, setGroupMembers] = useState<Record<number, string[]>>(
    () =>
      Object.fromEntries(
        groupChatThreads.map((t) => [t.groupId, t.memberIds])
      )
  );
  const [groupNew, setGroupNew] = useState<Record<number, GroupChatThread>>(
    {}
  );
  const [childNew, setChildNew] = useState<Record<number, ChildInfo>>({});
  const initialLastSeen = useMemo(
    () =>
      Object.fromEntries(
        participants.map((p) => [p.id, p.lastSeenAt ?? null])
      ),
    [participants]
  );
  const { online: onlineSet, lastSeen } = usePresence(me, initialLastSeen);
  const [dmPeerReads, setDmPeerReads] = useState<
    Record<string, string | undefined>
  >(() =>
    Object.fromEntries(
      dmThreads.map((t) => [t.peerId, t.peerLastReadAt ?? undefined])
    )
  );
  const [childPeerReads, setChildPeerReads] = useState<
    Record<number, string | undefined>
  >(() => {
    const out: Record<number, string | undefined> = {};
    for (const t of childThreads) {
      out[t.conversationId] = t.peerLastReadAt ?? undefined;
    }
    return out;
  });
  const [value, setValue] = useState("");
  const [draftsReady, setDraftsReady] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [lotteryState, lotterySend, lotteryPending] = useActionState(
    sendMessage,
    empty
  );
  const [dmState, dmSend, dmPending] = useActionState(sendDm, empty);
  const [anonState, anonSend, anonPending] = useActionState(sendAnonDm, empty);
  const [childState, childSend, childPending] = useActionState(
    sendChildChatMessage,
    empty
  );
  const [zrutkaState, zrutkaSend, zrutkaPending] = useActionState(
    sendZrutkaMessage,
    empty
  );
  const [groupState, groupSend, groupPending] = useActionState(
    sendGroupChatMessage,
    empty
  );
  const [tagFilter, setTagFilter] = useState<"all" | Tag | "archiwum">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const { set: pinnedSet, toggle: togglePinned, has: isPinned } = usePinnedChats();
  const { set: mutedSet, toggle: toggleMuted, has: isMuted } = useMutedChats();
  const mutedRef = useRef(mutedSet);
  mutedRef.current = mutedSet;
  const { set: archivedSet, toggle: toggleArchived, has: isArchived } = useArchivedChats();
  const { set: hiddenDmSet, add: hideDm, remove: unhideDm, has: isHiddenDm } = useHiddenDmPeers();
  const hiddenDmRef = useRef(hiddenDmSet);
  hiddenDmRef.current = hiddenDmSet;
  const [ctxMenu, setCtxMenu] = useState<ChatContextMenuState | null>(null);
  const photo = usePhotoAttachment();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<"dm" | "anon" | "group">(
    "dm"
  );
  const [groupName, setGroupName] = useState("");
  const [groupSelected, setGroupSelected] = useState<Set<string>>(
    () => new Set()
  );
  const [groupCreating, setGroupCreating] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [membersPanelOpen, setMembersPanelOpen] = useState(false);
  const [groupAddOpen, setGroupAddOpen] = useState(false);
  const [groupAddSelected, setGroupAddSelected] = useState<Set<string>>(
    () => new Set()
  );
  const [anonNewPeers, setAnonNewPeers] = useState<Record<number, string>>({});
  const [listFade, setListFade] = useState({ top: false, bottom: false });
  const [chipsFade, setChipsFade] = useState({ left: false, right: false });
  const [visibleCount, setVisibleCount] = useState(30);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const useMobileLayout = !isDesktop;
  const boxRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [scrolled, setScrolled] = useState(false);
  const [overlayThumb, setOverlayThumb] = useState({
    top: 0,
    height: 0,
    visible: false,
  });
  const overlayTrackRef = useRef<HTMLDivElement>(null);
  const overlayDragRef = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [pinnedMsgId, setPinnedMsgId] = useState<number | null>(null);
  const [selectedMsgId, setSelectedMsgId] = useState<number | null>(null);
  const [editSignal, setEditSignal] = useState<{
    id: number;
    n: number;
  } | null>(null);
  const [topConfirm, setTopConfirm] = useState<ConfirmState | null>(null);
  const [copyToast, setCopyToast] = useState(false);
  const copyToastTimer = useRef<number | null>(null);

  const updateOverlayBar = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const canScroll = scrollHeight > clientHeight + 1;
    if (!canScroll || !isDesktop) {
      setOverlayThumb({ top: 0, height: 0, visible: false });
      return;
    }
    const trackHeight = clientHeight;
    const thumbH = Math.max(32, (clientHeight / scrollHeight) * trackHeight);
    const maxTop = trackHeight - thumbH;
    const ratio = scrollTop / (scrollHeight - clientHeight);
    setOverlayThumb({ top: ratio * maxTop, height: thumbH, visible: true });
  }, [isDesktop]);

  const handleOverlayTrackClick = (e: ReactMouseEvent) => {
    const el = boxRef.current;
    const track = overlayTrackRef.current;
    if (!el || !track) return;
    const rect = track.getBoundingClientRect();
    const clickY = e.clientY - rect.top;
    const ratio = clickY / rect.height;
    el.scrollTop = ratio * (el.scrollHeight - el.clientHeight);
  };

  const handleOverlayThumbMouseDown = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = boxRef.current;
    if (!el) return;
    overlayDragRef.current = true;
    const startY = e.clientY;
    const startScrollTop = el.scrollTop;
    const onMove = (ev: MouseEvent) => {
      if (!overlayDragRef.current) return;
      const deltaY = ev.clientY - startY;
      const trackHeight = el.clientHeight;
      const thumbH = Math.max(
        32,
        (el.clientHeight / el.scrollHeight) * trackHeight
      );
      const maxTop = trackHeight - thumbH;
      const scrollRange = el.scrollHeight - el.clientHeight;
      el.scrollTop = startScrollTop + (deltaY / maxTop) * scrollRange;
    };
    const onUp = () => {
      overlayDragRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  useImperativeHandle(
    ref,
    () => ({
      openNewChat: () => {
        setPickerMode("dm");
        setPickerOpen(true);
      },
      goBack: () => {
        if (!useMobileLayout) return false;
        if (pickerOpen) {
          setPickerOpen(false);
          return true;
        }
        if (!selectedKey) return false;
        setSelectedKey(null);
        return true;
      },
      toggleListCollapsed: () => {
        setListCollapsed((c) => !c);
      },
      get level() {
        return pickerOpen || selectedKey ? 1 : 0;
      },
    }),
    [useMobileLayout, pickerOpen, selectedKey]
  );
  const chatLevel = pickerOpen || selectedKey ? 1 : 0;
  const prevChatLevelRef = useRef(0);
  useEffect(() => {
    if (!useMobileLayout) {
      prevChatLevelRef.current = chatLevel;
      return;
    }
    if (chatLevel > prevChatLevelRef.current) {
      window.history.pushState({ chat: 1, level: 1 }, "");
    }
    prevChatLevelRef.current = chatLevel;
  }, [chatLevel, useMobileLayout]);
  const loadOlderAnchorRef = useRef<{ top: number; height: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const lastSentRef = useRef("");
  const replyToRef = useRef<ChatMessage | null>(null);
  const selectedRef = useRef(selectedKey);
  selectedRef.current = selectedKey;
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;

  const nameById = useMemo(
    () => new Map(participants.map((p) => [p.id, p.fullName])),
    [participants]
  );
  const nameByIdRef = useRef(nameById);
  nameByIdRef.current = nameById;

  const anonInfo = useMemo(
    () =>
      new Map(
        anonThreads.map((t) => [
          t.conversationId,
          { name: t.peerName, isAnonSender: t.isAnonSender },
        ])
      ),
    [anonThreads]
  );
  const anonInfoRef = useRef(anonInfo);
  anonInfoRef.current = anonInfo;

  const childInfo = useMemo(
    () =>
      new Map<number, ChildInfo>(
        childThreads.map((t) => [
          t.conversationId,
          {
            childId: t.childId,
            isOpener: t.isOpener,
            peerName: t.peerName,
            peerAvatarUrl: t.peerAvatarUrl,
            isAnon: t.isAnon,
            senderNames: t.senderNames,
          },
        ])
      ),
    [childThreads]
  );
  const childInfoRef = useRef(childInfo);
  childInfoRef.current = childInfo;

  const zrutkaThreadsRef = useRef(zrutkaThreads);
  zrutkaThreadsRef.current = zrutkaThreads;

  const groupThreadsRef = useRef(groupChatThreads);
  groupThreadsRef.current = groupChatThreads;

  const draftPeerIds = useMemo(() => {
    const out = new Set<string>();
    if (!draftsReady) return out;
    for (const t of dmThreads) {
      if (loadDraft(me, dmKey(t.peerId)).trim() !== "") out.add(t.peerId);
    }
    return out;
    // draftVersion: cache buster — drafty siedzą w localStorage, licznik
    // wymusza przeliczenie, gdy pojawia/znika wersja robocza
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftsReady, draftVersion, dmThreads, me]);

  const listItems = useMemo<ListItem[]>(() => {
    const items: ListItem[] = [];
    if (lotteryDone) {
      for (const t of threads) {
        const key = ltKey(t);
        const msgs = lotteryMsgs[key] ?? [];
        const last = msgs.length ? msgs[msgs.length - 1] : null;
        items.push({
          key,
          name: t.label.replace(/ — (z listy|tematyczny)$/, ""),
          tag: t.lotteryType === 1 ? "z listy" : "tematyczny",
          last,
          unread: lotteryUnread[key] ?? 0,
          kind: "lottery",
          lotteryType: t.lotteryType,
          drawerId: t.drawerId,
          draweeId: t.draweeId,
        });
      }
    }
    const dmAvatarById = new Map(dmThreads.map((t) => [t.peerId, t.avatarUrl]));
    const peerIds = new Set(dmThreads.map((t) => t.peerId));
    const selectedDmPeer = selectedKey?.startsWith("dm:")
      ? dmPeerOf(selectedKey)
      : null;
    if (selectedDmPeer) peerIds.add(selectedDmPeer);
    for (const peerId of peerIds) {
      if (hiddenDmSet.has(peerId)) continue;
      const msgs = dmMsgs[peerId] ?? [];
      if (
        msgs.length === 0 &&
        !draftPeerIds.has(peerId) &&
        peerId !== selectedDmPeer
      ) {
        continue;
      }
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      items.push({
        key: dmKey(peerId),
        name: nameById.get(peerId) ?? peerId,
        last,
        unread: dmUnread[peerId] ?? 0,
        kind: "dm",
        avatarUrl: dmAvatarById.get(peerId) ?? null,
        peerId,
        online: onlineSet.has(peerId),
      });
    }
    const anonConvIds = new Set(anonThreads.map((t) => t.conversationId));
    if (selectedKey?.startsWith("anon:")) {
      const cid = anonConvOf(selectedKey);
      if (Number.isInteger(cid) && cid > 0) anonConvIds.add(cid);
    }
    for (const cid of anonConvIds) {
      const t = anonThreads.find((x) => x.conversationId === cid);
      const key = anonKey(cid);
      const msgs = anonMsgs[key] ?? [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      items.push({
        key,
        name: t?.peerName ?? nameById.get(anonNewPeers[cid] ?? "") ?? "Anonim",
        tag: "anonimowy",
        last,
        unread: anonUnread[key] ?? 0,
        kind: "anon",
        avatarUrl: t?.peerAvatarUrl ?? null,
        conversationId: cid,
      });
    }
    const childCids = new Set(childThreads.map((t) => t.conversationId));
    for (const cid of Object.keys(childNew)) childCids.add(Number(cid));
    if (selectedKey?.startsWith("child:")) {
      const cid = childConvOf(selectedKey);
      if (Number.isInteger(cid) && cid > 0) childCids.add(cid);
    }
    for (const cid of childCids) {
      const t = childThreads.find((x) => x.conversationId === cid);
      const info: ChildInfo | undefined = t
        ? {
            childId: t.childId,
            isOpener: t.isOpener,
            peerName: t.peerName,
            peerAvatarUrl: t.peerAvatarUrl,
            isAnon: t.isAnon,
            senderNames: t.senderNames,
          }
        : childNew[cid];
      if (!info) continue;
      const key = childKey(cid);
      const msgs = childMsgs[key] ?? [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      items.push({
        key,
        name: info.peerName,
        tag: "dziecko",
        last,
        unread: childUnread[key] ?? 0,
        kind: "child",
        avatarUrl: info.peerAvatarUrl,
        conversationId: cid,
        isAnon: info.isAnon,
        online:
          !info.isAnon && t
            ? t.peerIds.some((id) => onlineSet.has(id))
            : false,
      });
    }
    const zrutkaIds = new Set(zrutkaThreads.map((t) => t.zrutkaId));
    if (selectedKey?.startsWith("zr:")) {
      const zid = zrutkaOf(selectedKey);
      if (Number.isInteger(zid) && zid > 0) zrutkaIds.add(zid);
    }
    for (const zid of zrutkaIds) {
      const t = zrutkaThreads.find((x) => x.zrutkaId === zid);
      if (!t) continue;
      const key = zrutkaKey(zid);
      const msgs = zrutkaMsgs[key] ?? [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      items.push({
        key,
        name: t.wishText ? `${t.childName}: ${t.wishText}` : t.childName,
        tag: "zrzutka",
        last,
        unread: zrutkaUnread[key] ?? 0,
        kind: "zrutka",
        zrutkaId: zid,
      });
    }
    const groupIds = new Set(groupChatThreads.map((t) => t.groupId));
    for (const gid of Object.keys(groupNew)) groupIds.add(Number(gid));
    if (selectedKey?.startsWith("gc:")) {
      const gid = groupOf(selectedKey);
      if (Number.isInteger(gid) && gid > 0) groupIds.add(gid);
    }
    for (const gid of groupIds) {
      const t =
        groupChatThreads.find((x) => x.groupId === gid) ?? groupNew[gid];
      if (!t) continue;
      const key = groupKey(gid);
      const msgs = groupMsgs[key] ?? [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      items.push({
        key,
        name: t.name,
        tag: "grupa",
        last,
        unread: groupUnread[key] ?? 0,
        kind: "group",
        groupId: gid,
      });
    }
    return items.sort((a, b) => {
      const la = a.last?.createdAt ?? "";
      const lb = b.last?.createdAt ?? "";
      if (la === lb) return a.name.localeCompare(b.name, "pl");
      return la < lb ? 1 : -1;
    });
  }, [
    lotteryDone,
    threads,
    dmThreads,
    anonThreads,
    childThreads,
    zrutkaThreads,
    groupChatThreads,
    groupNew,
    childNew,
    selectedKey,
    draftPeerIds,
    lotteryMsgs,
    dmMsgs,
    anonMsgs,
    childMsgs,
    zrutkaMsgs,
    groupMsgs,
    lotteryUnread,
    dmUnread,
    anonUnread,
    childUnread,
    zrutkaUnread,
    groupUnread,
    nameById,
    anonNewPeers,
    onlineSet,
  ]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return listItems.filter((item) =>
        item.name.toLowerCase().includes(q)
      );
    }
    if (tagFilter === "archiwum") {
      return listItems.filter((item) => isArchived(item.key));
    }
    const active = listItems.filter((item) => !isArchived(item.key));
    if (tagFilter === "all") return active;
    return active.filter((item) => {
      if (tagFilter === "anonimowy") {
        return (
          item.tag === "anonimowy" ||
          (item.kind === "child" && item.isAnon) ||
          (item.kind === "lottery" && item.drawerId === me)
        );
      }
      return item.tag === tagFilter;
    });
  }, [listItems, tagFilter, me, searchQuery, isArchived]);

  const archivedUnread = useMemo(
    () =>
      listItems
        .filter((i) => isArchived(i.key))
        .reduce((sum, i) => sum + i.unread, 0),
    [listItems, isArchived]
  );

  const buildMenuItems = useCallback(
    (item: ListItem): { action: ChatMenuAction; label: string; destructive?: boolean }[] => {
      const items: { action: ChatMenuAction; label: string; destructive?: boolean }[] = [];
      if (isArchived(item.key)) {
        items.push({ action: "restore", label: "Przywróć" });
        if (item.kind === "dm") {
          items.push({ action: "delete", label: "Usuń", destructive: true });
        }
        return items;
      }
      items.push({
        action: isPinned(item.key) ? "unpin" : "pin",
        label: isPinned(item.key) ? "Odepnij" : "Przypnij",
      });
      items.push({
        action: isMuted(item.key) ? "unmute" : "mute",
        label: isMuted(item.key) ? "Włącz powiadomienia" : "Wycisz",
      });
      items.push({ action: "archive", label: "Zarchiwizuj" });
      if (item.kind === "dm") {
        items.push({ action: "delete", label: "Usuń czat", destructive: true });
      } else if (item.kind === "group") {
        items.push({ action: "leave-group", label: "Odejść z grupy", destructive: true });
      }
      return items;
    },
    [isArchived, isPinned, isMuted]
  );

  const openCtxMenu = useCallback(
    (item: ListItem, position: { x: number; y: number } | null) => {
      setCtxMenu({
        key: item.key,
        name: item.name,
        items: buildMenuItems(item),
        position,
      });
    },
    [buildMenuItems]
  );

  const handleCtxAction = useCallback(
    (action: ChatMenuAction) => {
      if (!ctxMenu) return;
      const item = listItems.find((x) => x.key === ctxMenu.key);
      setCtxMenu(null);
      if (!item) return;
      switch (action) {
        case "pin":
          togglePinned(item.key);
          break;
        case "unpin":
          togglePinned(item.key);
          break;
        case "mute":
          toggleMuted(item.key);
          break;
        case "unmute":
          toggleMuted(item.key);
          break;
        case "archive":
          toggleArchived(item.key);
          if (isPinned(item.key)) togglePinned(item.key);
          break;
        case "restore":
          toggleArchived(item.key);
          break;
        case "delete":
          if (item.kind === "dm" && item.peerId) {
            hideDm(item.peerId);
            if (selectedKey === item.key) setSelectedKey(null);
          }
          break;
        case "leave-group":
          if (item.groupId) {
            const supabase = createClient();
            supabase.from("group_chat_members").delete().eq("group_chat_id", item.groupId).eq("user_id", me);
            if (selectedKey === item.key) setSelectedKey(null);
          }
          break;
        case "delete-group":
          if (item.groupId) {
            const supabase = createClient();
            supabase.from("group_chats").delete().eq("id", item.groupId);
            if (selectedKey === item.key) setSelectedKey(null);
          }
          break;
      }
    },
    [ctxMenu, listItems, togglePinned, toggleMuted, toggleArchived, isPinned, hideDm, selectedKey, setSelectedKey, me]
  );

  const updateListFade = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const canScroll = el.scrollHeight > el.clientHeight;
    setListFade({
      top: canScroll && el.scrollTop > 4,
      bottom: canScroll && el.scrollHeight - el.scrollTop - el.clientHeight > 4,
    });
  }, []);

  useEffect(() => {
    updateListFade();
  }, [listItems, updateListFade]);

  const updateChipsFade = useCallback(() => {
    const el = chipsRef.current;
    if (!el) return;
    const canScroll = el.scrollWidth > el.clientWidth;
    setChipsFade({
      left: canScroll && el.scrollLeft > 4,
      right: canScroll && el.scrollLeft < el.scrollWidth - el.clientWidth - 4,
    });
  }, []);

  useEffect(() => {
    const el = chipsRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => updateChipsFade());
    const ro = new ResizeObserver(() => updateChipsFade());
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, [updateChipsFade, listCollapsed]);

  const chipsDragRef = useRef<{
    x: number;
    sl: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const suppressChipsClickRef = useRef(false);

  function suppressChipsClick() {
    suppressChipsClickRef.current = true;
    window.setTimeout(() => {
      suppressChipsClickRef.current = false;
    }, 150);
  }

  function onChipsPointerDown(e: ReactPointerEvent) {
    if (e.pointerType !== "mouse") return;
    chipsDragRef.current = {
      x: e.clientX,
      sl: e.currentTarget.scrollLeft,
      moved: false,
      pointerId: e.pointerId,
    };
  }

  function onChipsPointerMove(e: ReactPointerEvent) {
    const drag = chipsDragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 5) {
      drag.moved = true;
      e.currentTarget.setPointerCapture(drag.pointerId);
    }
    if (drag.moved) {
      e.currentTarget.scrollLeft = drag.sl - dx;
    }
  }

  function onChipsPointerUp(e: ReactPointerEvent) {
    const drag = chipsDragRef.current;
    if (drag?.moved) {
      suppressChipsClick();
      if (e.currentTarget.hasPointerCapture(drag.pointerId)) {
        e.currentTarget.releasePointerCapture(drag.pointerId);
      }
    }
    chipsDragRef.current = null;
  }

  function onChipsClickCapture(e: ReactMouseEvent) {
    if (suppressChipsClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  const latestActivity = useMemo(() => {
    let max = "";
    for (const item of listItems) {
      const t = item.last?.createdAt ?? "";
      if (t > max) max = t;
    }
    return max;
  }, [listItems]);

  const prevLatestRef = useRef(latestActivity);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const isNew = latestActivity > prevLatestRef.current;
    prevLatestRef.current = latestActivity;
    if (!isNew || el.scrollTop <= 0) return;
    el.scrollTo({ top: 0, behavior: "smooth" });
  }, [latestActivity]);

  const selectedItem = useMemo(() => {
    if (!selectedKey) return null;
    if (selectedKey.startsWith("dm:")) {
      const peerId = dmPeerOf(selectedKey);
      return {
        kind: "dm" as const,
        key: selectedKey,
        name: nameById.get(peerId) ?? peerId,
        tag: undefined as Tag | undefined,
        peerId,
        messages: dmMsgs[peerId] ?? [],
      };
    }
    if (selectedKey.startsWith("anon:")) {
      const cid = anonConvOf(selectedKey);
      const t = anonThreads.find((x) => x.conversationId === cid);
      return {
        kind: "anon" as const,
        key: selectedKey,
        name: t?.peerName ?? nameById.get(anonNewPeers[cid] ?? "") ?? "Anonim",
        tag: "anonimowy" as Tag,
        conversationId: cid,
        isAnonSender: t?.isAnonSender ?? true,
        messages: anonMsgs[anonKey(cid)] ?? [],
      };
    }
    if (selectedKey.startsWith("child:")) {
      const cid = childConvOf(selectedKey);
      const t = childThreads.find((x) => x.conversationId === cid);
      const info: ChildInfo | undefined = t
        ? {
            childId: t.childId,
            isOpener: t.isOpener,
            peerName: t.peerName,
            peerAvatarUrl: t.peerAvatarUrl,
            isAnon: t.isAnon,
            senderNames: t.senderNames,
          }
        : childNew[cid];
      return {
        kind: "child" as const,
        key: selectedKey,
        name: info?.peerName ?? "??",
        tag: "dziecko" as Tag,
        conversationId: cid,
        isAnon: info?.isAnon ?? false,
        isOpener: info?.isOpener ?? true,
        messages: childMsgs[childKey(cid)] ?? [],
      };
    }
    if (selectedKey.startsWith("zr:")) {
      const zid = zrutkaOf(selectedKey);
      const t = zrutkaThreads.find((x) => x.zrutkaId === zid);
      return {
        kind: "zrutka" as const,
        key: selectedKey,
        name: t
          ? t.wishText
            ? `${t.childName}: ${t.wishText}`
            : t.childName
          : "Zrzutka",
        tag: "zrzutka" as Tag,
        zrutkaId: zid,
        status: t?.status ?? "active",
        messages: zrutkaMsgs[zrutkaKey(zid)] ?? [],
      };
    }
    if (selectedKey.startsWith("gc:")) {
      const gid = groupOf(selectedKey);
      const t =
        groupChatThreads.find((x) => x.groupId === gid) ?? groupNew[gid];
      return {
        kind: "group" as const,
        key: selectedKey,
        name: t?.name ?? "??",
        tag: "grupa" as Tag,
        groupId: gid,
        creatorId: t?.creatorId ?? "",
        memberIds: groupMembers[gid] ?? t?.memberIds ?? [],
        messages: groupMsgs[groupKey(gid)] ?? [],
      };
    }
    const t = threads.find((x) => ltKey(x) === selectedKey);
    if (!t) return null;
    return {
      kind: "lottery" as const,
      key: selectedKey,
      name: t.label.replace(/ — (z listy|tematyczny)$/, ""),
      tag: (t.lotteryType === 1 ? "z listy" : "tematyczny") as Tag,
      lotteryType: t.lotteryType,
      drawerId: t.drawerId,
      draweeId: t.draweeId,
      messages: lotteryMsgs[selectedKey] ?? [],
    };
  }, [
    selectedKey,
    threads,
    dmMsgs,
    anonMsgs,
    anonThreads,
    anonNewPeers,
    childMsgs,
    childThreads,
    childNew,
    zrutkaThreads,
    zrutkaMsgs,
    groupChatThreads,
    groupNew,
    groupMsgs,
    groupMembers,
    lotteryMsgs,
    nameById,
  ]);

  const visibleMsgs = selectedItem
    ? selectedItem.messages.slice(-visibleCount)
    : [];
  const hasOlder = selectedItem
    ? selectedItem.messages.length > visibleCount
    : false;

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) return;
      await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (cancelled) return;
      channel = supabase
        .channel("chat-messages")
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "messages" },
          (payload) => {
            const m = payload.new as {
              id: number;
              lottery_type: number;
              drawer_id: string;
              drawee_id: string;
              sender_id: string;
              text: string;
              image_path: string | null;
              image_width: number | null;
              image_height: number | null;
              reply_to_id: number | null;
              created_at: string;
            };
            const key = `lt:${m.lottery_type}-${m.drawer_id}-${m.drawee_id}`;
            const knowOther = m.drawer_id === me;
            setLotteryMsgs((prev) => {
              const list = prev[key];
              if (!list || list.some((x) => x.id === m.id)) return prev;
              return {
                ...prev,
                [key]: attachReplies(
                  [
                    ...list,
                    {
                      id: m.id,
                      senderId: m.sender_id,
                      text: m.text,
                      createdAt: m.created_at,
                      editedAt: null,
                      deleted: false,
                      imageUrl: m.image_path
                        ? chatPhotoUrl(m.image_path)
                        : null,
                      imageWidth: m.image_width,
                      imageHeight: m.image_height,
                      reactions: [],
                      replyToId: m.reply_to_id ?? null,
                      replyTo: null,
                    },
                  ],
                  me,
                  (id) =>
                    knowOther
                      ? (nameByIdRef.current.get(id) ?? "Anonim")
                      : "Anonim"
                ),
              };
            });
            if (m.sender_id === me) return;
            if (key === selectedRef.current && !collapsedRef.current) {
              setLotteryUnread((prev) => ({ ...prev, [key]: 0 }));
              const fd = new FormData();
              fd.set("lottery_type", String(m.lottery_type));
              fd.set("drawer_id", m.drawer_id);
              fd.set("drawee_id", m.drawee_id);
              markThreadRead(fd);
            } else {
              setLotteryUnread((prev) => ({
                ...prev,
                [key]: (prev[key] ?? 0) + 1,
              }));
              const t = threadsRef.current.find((x) => ltKey(x) === key);
              const who = t
                ? t.label.replace(/ — (z listy|tematyczny)$/, "")
                : "Nowa wiadomość";
              if (!mutedRef.current.has(key)) notify("Nowa wiadomość", who);
            }
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "messages" },
          (payload) => {
            const m = payload.new as {
              id: number;
              lottery_type: number;
              drawer_id: string;
              drawee_id: string;
              sender_id: string;
              text: string;
              created_at: string;
              edited_at: string | null;
              deleted_at: string | null;
            };
            const key = `lt:${m.lottery_type}-${m.drawer_id}-${m.drawee_id}`;
            setLotteryMsgs((prev) => {
              const list = prev[key];
              if (!list || !list.some((x) => x.id === m.id)) return prev;
              return {
                ...prev,
                [key]: list.map((x) =>
                  x.id === m.id
                    ? {
                        ...x,
                        text: m.text,
                        editedAt: m.edited_at,
                        deleted: m.deleted_at != null,
                      }
                    : x
                ),
              };
            });
            if (
              m.deleted_at != null &&
              m.sender_id !== me &&
              key !== selectedRef.current
            ) {
              setLotteryUnread((prev) => ({
                ...prev,
                [key]: Math.max(0, (prev[key] ?? 0) - 1),
              }));
            }
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "message_reactions" },
          (payload) => {
            const r = payload.new as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setLotteryMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    true
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "message_reactions" },
          (payload) => {
            const r = payload.old as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setLotteryMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    false
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [me]);

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) return;
      await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (cancelled) return;
      channel = supabase
        .channel("dm-messages")
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "dm_messages" },
          (payload) => {
            const m = payload.new as {
              id: number;
              sender_id: string;
              recipient_id: string;
              text: string;
              image_path: string | null;
              image_width: number | null;
              image_height: number | null;
              reply_to_id: number | null;
              created_at: string;
            };
            const peer = m.sender_id === me ? m.recipient_id : m.sender_id;
            if (peer === me) return;
            setDmMsgs((prev) => {
              const list = prev[peer] ?? [];
              if (list.some((x) => x.id === m.id)) return prev;
              return {
                ...prev,
                [peer]: attachReplies(
                  [
                    ...list,
                    {
                      id: m.id,
                      senderId: m.sender_id,
                      text: m.text,
                      createdAt: m.created_at,
                      editedAt: null,
                      deleted: false,
                      imageUrl: m.image_path
                        ? chatPhotoUrl(m.image_path)
                        : null,
                      imageWidth: m.image_width,
                      imageHeight: m.image_height,
                      reactions: [],
                      replyToId: m.reply_to_id ?? null,
                      replyTo: null,
                    },
                  ],
                  me,
                  (id) => nameByIdRef.current.get(id) ?? "Anonim"
                ),
              };
            });
            if (m.sender_id === me) return;
            if (hiddenDmRef.current.has(peer)) unhideDm(peer);
            if (dmKey(peer) === selectedRef.current && !collapsedRef.current) {
              setDmUnread((prev) => ({ ...prev, [peer]: 0 }));
              const fd = new FormData();
              fd.set("peer_id", peer);
              markDmRead(fd);
            } else {
              setDmUnread((prev) => ({
                ...prev,
                [peer]: (prev[peer] ?? 0) + 1,
              }));
              const who = nameByIdRef.current.get(peer) ?? "Nowa wiadomość";
              if (!mutedRef.current.has(dmKey(peer))) notify("Nowa wiadomość", who);
            }
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "dm_messages" },
          (payload) => {
            const m = payload.new as {
              id: number;
              sender_id: string;
              recipient_id: string;
              text: string;
              created_at: string;
              edited_at: string | null;
              deleted_at: string | null;
            };
            const peer = m.sender_id === me ? m.recipient_id : m.sender_id;
            if (peer === me) return;
            setDmMsgs((prev) => {
              const list = prev[peer] ?? [];
              if (!list.some((x) => x.id === m.id)) return prev;
              return {
                ...prev,
                [peer]: list.map((x) =>
                  x.id === m.id
                    ? {
                        ...x,
                        text: m.text,
                        editedAt: m.edited_at,
                        deleted: m.deleted_at != null,
                      }
                    : x
                ),
              };
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "dm_message_reactions" },
          (payload) => {
            const r = payload.new as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setDmMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [peer, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[peer] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    true
                  );
                  changed = true;
                } else {
                  next[peer] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "dm_message_reactions" },
          (payload) => {
            const r = payload.old as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setDmMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [peer, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[peer] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    false
                  );
                  changed = true;
                } else {
                  next[peer] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "dm_reads" },
          (payload) => {
            const r = payload.new as {
              user_id: string;
              peer_id: string;
              last_read_at: string;
            };
            if (r.peer_id !== me) return;
            setDmPeerReads((prev) => {
              const cur = prev[r.user_id];
              if (cur && cur >= r.last_read_at) return prev;
              return { ...prev, [r.user_id]: r.last_read_at };
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "anon_dm_messages" },
          (payload) => {
            const m = payload.new as {
              id: number;
              conversation_id: number;
              sender_id: string;
              text: string;
              reply_to_id: number | null;
              created_at: string;
            };
            const key = anonKey(m.conversation_id);
            const isMine = m.sender_id === me;
            setAnonMsgs((prev) => {
              const list = prev[key] ?? [];
              if (list.some((x) => x.id === m.id)) return prev;
              return {
                ...prev,
                [key]: attachReplies(
                  [
                    ...list,
                    {
                      id: m.id,
                      senderId: isMine ? me : "anon",
                      text: m.text,
                      createdAt: m.created_at,
                      editedAt: null,
                      deleted: false,
                      imageUrl: null,
                      imageWidth: null,
                      imageHeight: null,
                      reactions: [],
                      replyToId: m.reply_to_id ?? null,
                      replyTo: null,
                    },
                  ],
                  me,
                  () => "Anonim"
                ),
              };
            });
            if (isMine) return;
            if (key === selectedRef.current && !collapsedRef.current) {
              setAnonUnread((prev) => ({ ...prev, [key]: 0 }));
              const fd = new FormData();
              fd.set("conversation_id", String(m.conversation_id));
              markAnonDmRead(fd);
            } else {
              setAnonUnread((prev) => ({
                ...prev,
                [key]: (prev[key] ?? 0) + 1,
              }));
              const info = anonInfoRef.current.get(m.conversation_id);
              const who =
                info && info.isAnonSender ? info.name : "Anonim";
              if (!mutedRef.current.has(key)) notify("Nowa wiadomość", who);
            }
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "anon_dm_messages" },
          (payload) => {
            const m = payload.new as {
              id: number;
              text: string;
              edited_at: string | null;
              deleted_at: string | null;
            };
            setAnonMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === m.id)) {
                  next[key] = list.map((x) =>
                    x.id === m.id
                      ? {
                          ...x,
                          text: m.text,
                          editedAt: m.edited_at,
                          deleted: m.deleted_at != null,
                        }
                      : x
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "anon_dm_message_reactions" },
          (payload) => {
            const r = payload.new as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setAnonMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    true
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "anon_dm_message_reactions" },
          (payload) => {
            const r = payload.old as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setAnonMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    false
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [me]);

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) return;
      await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (cancelled) return;
      channel = supabase
        .channel("child-chat-messages")
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "child_chat_messages" },
          (payload) => {
            const m = payload.new as {
              id: number;
              conversation_id: number;
              sender_id: string;
              text: string;
              image_path: string | null;
              image_width: number | null;
              image_height: number | null;
              reply_to_id: number | null;
              created_at: string;
            };
            const key = childKey(m.conversation_id);
            const info = childInfoRef.current.get(m.conversation_id);
            const isMine = m.sender_id === me;
            let senderId: string;
            let senderName: string | null;
            if (isMine) {
              senderId = me;
              senderName = null;
            } else if (info?.senderNames[m.sender_id]) {
              senderId = m.sender_id;
              senderName = info.senderNames[m.sender_id];
            } else if (info && !info.isOpener) {
              senderId = "anon";
              senderName = "Anonim";
            } else {
              senderId = m.sender_id;
              senderName = nameByIdRef.current.get(m.sender_id) ?? null;
            }
            setChildMsgs((prev) => {
              const list = prev[key] ?? [];
              if (list.some((x) => x.id === m.id)) return prev;
              return {
                ...prev,
                [key]: attachReplies(
                  [
                    ...list,
                    {
                      id: m.id,
                      senderId,
                      senderName,
                      text: m.text,
                      createdAt: m.created_at,
                      editedAt: null,
                      deleted: false,
                      imageUrl: m.image_path
                        ? chatPhotoUrl(m.image_path)
                        : null,
                      imageWidth: m.image_width,
                      imageHeight: m.image_height,
                      reactions: [],
                      replyToId: m.reply_to_id ?? null,
                      replyTo: null,
                    },
                  ],
                  me,
                  (id) =>
                    info?.senderNames[id] ??
                    nameByIdRef.current.get(id) ??
                    "Anonim"
                ),
              };
            });
            if (isMine) return;
            if (key === selectedRef.current && !collapsedRef.current) {
              setChildUnread((prev) => ({ ...prev, [key]: 0 }));
              const fd = new FormData();
              fd.set("conversation_id", String(m.conversation_id));
              markChildChatRead(fd);
            } else {
              setChildUnread((prev) => ({
                ...prev,
                [key]: (prev[key] ?? 0) + 1,
              }));
              if (!mutedRef.current.has(key))
                notify(
                  "Nowa wiadomość",
                  info?.peerName ?? "Nowa wiadomość"
                );
            }
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "child_chat_messages" },
          (payload) => {
            const m = payload.new as {
              id: number;
              text: string;
              edited_at: string | null;
              deleted_at: string | null;
            };
            setChildMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === m.id)) {
                  next[key] = list.map((x) =>
                    x.id === m.id
                      ? {
                          ...x,
                          text: m.text,
                          editedAt: m.edited_at,
                          deleted: m.deleted_at != null,
                        }
                      : x
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "child_chat_reads" },
          (payload) => {
            const r = payload.new as {
              user_id: string;
              conversation_id: number;
              last_read_at: string;
            };
            if (r.user_id === me) return;
            setChildPeerReads((prev) => {
              const cur = prev[r.conversation_id];
              if (cur && cur >= r.last_read_at) return prev;
              return { ...prev, [r.conversation_id]: r.last_read_at };
            });
          }
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "child_chat_message_reactions",
          },
          (payload) => {
            const r = payload.new as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setChildMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    true
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          {
            event: "DELETE",
            schema: "public",
            table: "child_chat_message_reactions",
          },
          (payload) => {
            const r = payload.old as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setChildMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    false
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [me]);

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) return;
      await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (cancelled) return;
      channel = supabase
        .channel("zrutka-chat-messages")
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "zrutka_chat_messages",
          },
          (payload) => {
            const m = payload.new as {
              id: number;
              zrutka_id: number;
              sender_id: string;
              text: string;
              image_path: string | null;
              image_width: number | null;
              image_height: number | null;
              reply_to_id: number | null;
              created_at: string;
            };
            const key = zrutkaKey(m.zrutka_id);
            const isMine = m.sender_id === me;
            setZrutkaMsgs((prev) => {
              const list = prev[key] ?? [];
              if (list.some((x) => x.id === m.id)) return prev;
              return {
                ...prev,
                [key]: attachReplies(
                  [
                    ...list,
                    {
                      id: m.id,
                      senderId: m.sender_id,
                      senderName: nameByIdRef.current.get(m.sender_id) ?? "??",
                      text: m.text,
                      createdAt: m.created_at,
                      editedAt: null,
                      deleted: false,
                      imageUrl: m.image_path
                        ? chatPhotoUrl(m.image_path)
                        : null,
                      imageWidth: m.image_width,
                      imageHeight: m.image_height,
                      reactions: [],
                      replyToId: m.reply_to_id ?? null,
                      replyTo: null,
                    },
                  ],
                  me,
                  (id) => nameByIdRef.current.get(id) ?? "Anonim"
                ),
              };
            });
            if (isMine) return;
            if (key === selectedRef.current && !collapsedRef.current) {
              setZrutkaUnread((prev) => ({ ...prev, [key]: 0 }));
              const fd = new FormData();
              fd.set("zrutka_id", String(m.zrutka_id));
              markZrutkaRead(fd);
            } else {
              setZrutkaUnread((prev) => ({
                ...prev,
                [key]: (prev[key] ?? 0) + 1,
              }));
              const t = zrutkaThreadsRef.current.find(
                (x) => x.zrutkaId === m.zrutka_id
              );
              if (!mutedRef.current.has(key))
                notify(
                  "Nowa wiadomość",
                  t ? `Zrzutka: ${t.childName}` : "Nowa wiadomość"
                );
            }
          }
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "zrutka_chat_messages",
          },
          (payload) => {
            const m = payload.new as {
              id: number;
              text: string;
              edited_at: string | null;
              deleted_at: string | null;
            };
            setZrutkaMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === m.id)) {
                  next[key] = list.map((x) =>
                    x.id === m.id
                      ? {
                          ...x,
                          text: m.text,
                          editedAt: m.edited_at,
                          deleted: m.deleted_at != null,
                        }
                      : x
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "zrutka_chat_message_reactions",
          },
          (payload) => {
            const r = payload.new as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setZrutkaMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    true
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          {
            event: "DELETE",
            schema: "public",
            table: "zrutka_chat_message_reactions",
          },
          (payload) => {
            const r = payload.old as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setZrutkaMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    false
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [me]);

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) return;
      await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (cancelled) return;
      channel = supabase
        .channel("group-chat-messages")
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "group_chat_messages",
          },
          (payload) => {
            const m = payload.new as {
              id: number;
              group_chat_id: number;
              sender_id: string;
              text: string;
              image_path: string | null;
              image_width: number | null;
              image_height: number | null;
              reply_to_id: number | null;
              created_at: string;
            };
            const key = groupKey(m.group_chat_id);
            const isMine = m.sender_id === me;
            setGroupMsgs((prev) => {
              const list = prev[key] ?? [];
              if (list.some((x) => x.id === m.id)) return prev;
              return {
                ...prev,
                [key]: attachReplies(
                  [
                    ...list,
                    {
                      id: m.id,
                      senderId: m.sender_id,
                      senderName: nameByIdRef.current.get(m.sender_id) ?? "??",
                      text: m.text,
                      createdAt: m.created_at,
                      editedAt: null,
                      deleted: false,
                      imageUrl: m.image_path
                        ? chatPhotoUrl(m.image_path)
                        : null,
                      imageWidth: m.image_width,
                      imageHeight: m.image_height,
                      reactions: [],
                      replyToId: m.reply_to_id ?? null,
                      replyTo: null,
                    },
                  ],
                  me,
                  (id) => nameByIdRef.current.get(id) ?? "Anonim"
                ),
              };
            });
            if (isMine) return;
            if (key === selectedRef.current && !collapsedRef.current) {
              setGroupUnread((prev) => ({ ...prev, [key]: 0 }));
              const fd = new FormData();
              fd.set("group_chat_id", String(m.group_chat_id));
              markGroupChatRead(fd);
            } else {
              setGroupUnread((prev) => ({
                ...prev,
                [key]: (prev[key] ?? 0) + 1,
              }));
              const t = groupThreadsRef.current.find(
                (x) => x.groupId === m.group_chat_id
              );
              if (!mutedRef.current.has(key))
                notify("Nowa wiadomość", t ? t.name : "Nowa wiadomość");
            }
          }
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "group_chat_messages",
          },
          (payload) => {
            const m = payload.new as {
              id: number;
              text: string;
              edited_at: string | null;
              deleted_at: string | null;
            };
            setGroupMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === m.id)) {
                  next[key] = list.map((x) =>
                    x.id === m.id
                      ? {
                          ...x,
                          text: m.text,
                          editedAt: m.edited_at,
                          deleted: m.deleted_at != null,
                        }
                      : x
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "group_chat_message_reactions",
          },
          (payload) => {
            const r = payload.new as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setGroupMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    true
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .on(
          "postgres_changes",
          {
            event: "DELETE",
            schema: "public",
            table: "group_chat_message_reactions",
          },
          (payload) => {
            const r = payload.old as {
              message_id: number;
              user_id: string;
              emoji: string;
            };
            setGroupMsgs((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [key, list] of Object.entries(prev)) {
                if (list.some((x) => x.id === r.message_id)) {
                  next[key] = applyReactionToMessages(
                    list,
                    r.message_id,
                    r.emoji,
                    r.user_id,
                    false
                  );
                  changed = true;
                } else {
                  next[key] = list;
                }
              }
              return changed ? next : prev;
            });
          }
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [me]);

  useEffect(() => {
    if (!lotteryState.ok && lotteryState.error) {
      setValue((v) => v || lastSentRef.current);
      setReplyTo(replyToRef.current);
    }
  }, [lotteryState]);

  useEffect(() => {
    if (!dmState.ok && dmState.error) {
      setValue((v) => v || lastSentRef.current);
      setReplyTo(replyToRef.current);
    }
  }, [dmState]);

  useEffect(() => {
    if (!anonState.ok && anonState.error) {
      setValue((v) => v || lastSentRef.current);
      setReplyTo(replyToRef.current);
    }
  }, [anonState]);

  useEffect(() => {
    if (!childState.ok && childState.error) {
      setValue((v) => v || lastSentRef.current);
      setReplyTo(replyToRef.current);
    }
  }, [childState]);

  useEffect(() => {
    if (!zrutkaState.ok && zrutkaState.error) {
      setValue((v) => v || lastSentRef.current);
      setReplyTo(replyToRef.current);
    }
  }, [zrutkaState]);

  useEffect(() => {
    if (!groupState.ok && groupState.error) {
      setValue((v) => v || lastSentRef.current);
      setReplyTo(replyToRef.current);
    }
  }, [groupState]);

  const photoClearRef = useRef(photo.clear);
  photoClearRef.current = photo.clear;

  useEffect(() => {
    if (lotteryState.ok) photoClearRef.current();
  }, [lotteryState]);

  useEffect(() => {
    if (dmState.ok) photoClearRef.current();
  }, [dmState]);

  useEffect(() => {
    if (childState.ok) photoClearRef.current();
  }, [childState]);

  useEffect(() => {
    if (zrutkaState.ok) photoClearRef.current();
  }, [zrutkaState]);

  useEffect(() => {
    if (groupState.ok) photoClearRef.current();
  }, [groupState]);

  useEffect(() => {
    if (
      lotteryState.ok ||
      dmState.ok ||
      anonState.ok ||
      childState.ok ||
      zrutkaState.ok ||
      groupState.ok
    ) {
      replyToRef.current = null;
    }
  }, [lotteryState, dmState, anonState, childState, zrutkaState, groupState]);

  useEffect(() => {
    setLotteryMsgs((prev) => {
      let changed = false;
      const next: Record<string, ChatMessage[]> = {};
      for (const t of threads) {
        const key = ltKey(t);
        const existing = prev[key] ?? [];
        const existingIds = new Set(existing.map((m) => m.id));
        const missing = t.messages.filter((m) => !existingIds.has(m.id));
        if (missing.length > 0) {
          next[key] = [...existing, ...missing].sort((a, b) => a.id - b.id);
          changed = true;
        } else {
          next[key] = existing;
        }
      }
      return changed ? next : prev;
    });
  }, [threads]);

  useEffect(() => {
    setChildMsgs((prev) => {
      let changed = false;
      const next: Record<string, ChatMessage[]> = {};
      for (const t of childThreads) {
        const key = childKey(t.conversationId);
        const existing = prev[key] ?? [];
        const existingIds = new Set(existing.map((m) => m.id));
        const missing = t.messages.filter((m) => !existingIds.has(m.id));
        if (missing.length > 0) {
          next[key] = [...existing, ...missing].sort((a, b) => a.id - b.id);
          changed = true;
        } else {
          next[key] = existing;
        }
      }
      return changed ? next : prev;
    });
  }, [childThreads]);

  useEffect(() => {
    setDmPeerReads((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const t of dmThreads) {
        const v = t.peerLastReadAt;
        const cur = next[t.peerId];
        if (v && (!cur || v > cur)) {
          next[t.peerId] = v;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [dmThreads]);

  useEffect(() => {
    setChildPeerReads((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const t of childThreads) {
        const v = t.peerLastReadAt;
        const cur = next[t.conversationId];
        if (v && (!cur || v > cur)) {
          next[t.conversationId] = v;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [childThreads]);

  useEffect(() => {
    setZrutkaMsgs((prev) => {
      let changed = false;
      const next: Record<string, ChatMessage[]> = {};
      for (const t of zrutkaThreads) {
        const key = zrutkaKey(t.zrutkaId);
        const existing = prev[key] ?? [];
        const existingIds = new Set(existing.map((m) => m.id));
        const missing = t.messages.filter((m) => !existingIds.has(m.id));
        if (missing.length > 0) {
          next[key] = [...existing, ...missing].sort((a, b) => a.id - b.id);
          changed = true;
        } else {
          next[key] = existing;
        }
      }
      return changed ? next : prev;
    });
  }, [zrutkaThreads]);

  useEffect(() => {
    setGroupMsgs((prev) => {
      let changed = false;
      const next: Record<string, ChatMessage[]> = {};
      for (const t of groupChatThreads) {
        const key = groupKey(t.groupId);
        const existing = prev[key] ?? [];
        const existingIds = new Set(existing.map((m) => m.id));
        const missing = t.messages.filter((m) => !existingIds.has(m.id));
        if (missing.length > 0) {
          next[key] = [...existing, ...missing].sort((a, b) => a.id - b.id);
          changed = true;
        } else {
          next[key] = existing;
        }
      }
      return changed ? next : prev;
    });
    setGroupMembers((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const t of groupChatThreads) {
        if (
          JSON.stringify(next[t.groupId] ?? []) !==
          JSON.stringify(t.memberIds)
        ) {
          next[t.groupId] = t.memberIds;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [groupChatThreads]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const [msgsRes, readsRes] = await Promise.all([
        supabase
          .from("messages")
          .select(
            "id, lottery_type, drawer_id, drawee_id, sender_id, text, image_path, image_width, image_height, reply_to_id, created_at, edited_at, deleted_at"
          )
          .or(`drawer_id.eq.${me},drawee_id.eq.${me}`)
          .order("created_at"),
        supabase
          .from("thread_reads")
          .select("lottery_type, drawer_id, drawee_id, last_read_at")
          .eq("user_id", me),
      ]);
      if (cancelled) return;
      const dbMsgs = (msgsRes.data ?? []) as DbMessage[];
      const dbReads = (readsRes.data ?? []) as DbRead[];
      setLotteryMsgs((prev) => {
        let changed = false;
        const next: Record<string, ChatMessage[]> = { ...prev };
        for (const t of threads) {
          const key = ltKey(t);
          const byId = new Map<number, ChatMessage>(
            (next[key] ?? []).map((m) => [m.id, m])
          );
          for (const m of dbMsgs) {
            if (`${m.lottery_type}-${m.drawer_id}-${m.drawee_id}` !== key.slice(3))
              continue;
            const cur = byId.get(m.id);
            const mapped: ChatMessage = {
              id: m.id,
              senderId: m.sender_id,
              text: m.text,
              createdAt: m.created_at,
              editedAt: m.edited_at,
              deleted: m.deleted_at != null,
              imageUrl: m.image_path ? chatPhotoUrl(m.image_path) : null,
              imageWidth: m.image_width,
              imageHeight: m.image_height,
              reactions: cur?.reactions ?? [],
              replyToId: m.reply_to_id ?? null,
              replyTo: null,
            };
            if (
              !cur ||
              cur.text !== mapped.text ||
              cur.editedAt !== mapped.editedAt ||
              cur.deleted !== mapped.deleted ||
              cur.imageUrl !== mapped.imageUrl
            ) {
              byId.set(m.id, mapped);
              changed = true;
            }
          }
          const knowOther = t.drawerId === me;
          next[key] = attachReplies(
            [...byId.values()].sort((a, b) => a.id - b.id),
            me,
            (id) =>
              knowOther
                ? (nameByIdRef.current.get(id) ?? "Anonim")
                : "Anonim"
          );
        }
        return changed ? next : prev;
      });
      setLotteryUnread((prev) => {
        let changed = false;
        const next: Record<string, number> = { ...prev };
        for (const t of threads) {
          const key = ltKey(t);
          const read = dbReads.find(
            (r) =>
              r.lottery_type === t.lotteryType &&
              r.drawer_id === t.drawerId &&
              r.drawee_id === t.draweeId
          );
          const count = dbMsgs.filter(
            (m) =>
              `${m.lottery_type}-${m.drawer_id}-${m.drawee_id}` ===
                key.slice(3) &&
              m.deleted_at == null &&
              m.sender_id !== me &&
              (!read || m.created_at > read.last_read_at)
          ).length;
          if (next[key] !== count) {
            next[key] = count;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [me, threads]);

  useEffect(() => {
    if (collapsed) return;
    const key = selectedRef.current;
    if (!key) return;
    if (key.startsWith("dm:")) {
      const peerId = dmPeerOf(key);
      setDmUnread((prev) => ({ ...prev, [peerId]: 0 }));
      const fd = new FormData();
      fd.set("peer_id", peerId);
      markDmRead(fd);
    } else if (key.startsWith("anon:")) {
      const cid = anonConvOf(key);
      setAnonUnread((prev) => ({ ...prev, [key]: 0 }));
      const fd = new FormData();
      fd.set("conversation_id", String(cid));
      markAnonDmRead(fd);
    } else if (key.startsWith("child:")) {
      const cid = childConvOf(key);
      setChildUnread((prev) => ({ ...prev, [key]: 0 }));
      const fd = new FormData();
      fd.set("conversation_id", String(cid));
      markChildChatRead(fd);
    } else if (key.startsWith("zr:")) {
      const zid = zrutkaOf(key);
      setZrutkaUnread((prev) => ({ ...prev, [key]: 0 }));
      const fd = new FormData();
      fd.set("zrutka_id", String(zid));
      markZrutkaRead(fd);
    } else {
      const t = threadsRef.current.find((x) => ltKey(x) === key);
      if (!t) return;
      setLotteryUnread((prev) => ({ ...prev, [key]: 0 }));
      const fd = new FormData();
      fd.set("lottery_type", String(t.lotteryType));
      fd.set("drawer_id", t.drawerId);
      fd.set("drawee_id", t.draweeId);
      markThreadRead(fd);
    }
  }, [collapsed]);

  const prevKeyRef = useRef(selectedKey);
  const prevLenRef = useRef(selectedItem?.messages.length ?? 0);
  const prevCollapsedRef = useRef(collapsed);
  const prevBoxHeightRef = useRef(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || !selectedItem) return;
    const justExpanded = prevCollapsedRef.current && !collapsed;
    prevCollapsedRef.current = collapsed;
    if (collapsed) return;
    const len = selectedItem.messages.length;
    const keyChanged = prevKeyRef.current !== selectedKey;
    const lenChanged = prevLenRef.current !== len;
    prevKeyRef.current = selectedKey;
    prevLenRef.current = len;
    if (!keyChanged && !lenChanged && !justExpanded) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    const last = selectedItem.messages[len - 1];
    if (keyChanged || justExpanded || atBottom || last?.senderId === me) {
      el.scrollTop = el.scrollHeight;
    }
  }, [selectedKey, selectedItem?.messages.length, selectedItem, me, collapsed]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    prevBoxHeightRef.current = el.clientHeight;
    const ro = new ResizeObserver(() => {
      const prev = prevBoxHeightRef.current;
      const now = el.clientHeight;
      prevBoxHeightRef.current = now;
      if (prev === now) return;
      const distBefore = el.scrollHeight - el.scrollTop - prev;
      if (distBefore < 80) {
        el.scrollTop = el.scrollHeight;
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [selectedKey]);

  useEffect(() => {
    setVisibleCount(30);
    setReplyTo(null);
    replyToRef.current = null;
    setValue(selectedKey ? loadDraft(me, selectedKey) : "");
  }, [selectedKey, me]);

  useEffect(() => {
    setPinnedMsgId(null);
    setSelectedMsgId(null);
    setEditSignal(null);
    setScrolled(false);
    const el = boxRef.current;
    if (el) {
      const d = el.scrollHeight - el.scrollTop - el.clientHeight;
      setAtBottom((prev) => {
        const next = d <= 8;
        return prev === next ? prev : next;
      });
    }
  }, [selectedKey]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onUserScroll = () => setScrolled(true);
    el.addEventListener("wheel", onUserScroll, { passive: true });
    el.addEventListener("touchmove", onUserScroll, { passive: true });
    return () => {
      el.removeEventListener("wheel", onUserScroll);
      el.removeEventListener("touchmove", onUserScroll);
    };
  }, [selectedKey]);

  useEffect(() => {
    updateOverlayBar();
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => updateOverlayBar());
    ro.observe(el);
    return () => ro.disconnect();
  }, [selectedKey, isDesktop, updateOverlayBar]);

  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 120)}px`;
  }, [value, selectedKey]);

  useEffect(() => {
    if (isDesktop && selectedKey) composerRef.current?.focus();
  }, [selectedKey, isDesktop]);

  useEffect(() => setDraftsReady(true), []);

  function loadOlder() {
    const el = boxRef.current;
    if (el) {
      loadOlderAnchorRef.current = { top: el.scrollTop, height: el.scrollHeight };
    }
    setVisibleCount((c) => c + 30);
  }

  useLayoutEffect(() => {
    const anchor = loadOlderAnchorRef.current;
    if (!anchor) return;
    loadOlderAnchorRef.current = null;
    const el = boxRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight - anchor.height + anchor.top;
  }, [visibleCount]);

  useEffect(() => {
    const total =
      Object.values(lotteryUnread).reduce((a, b) => a + b, 0) +
      Object.values(dmUnread).reduce((a, b) => a + b, 0) +
      Object.values(anonUnread).reduce((a, b) => a + b, 0) +
      Object.values(childUnread).reduce((a, b) => a + b, 0) +
      Object.values(zrutkaUnread).reduce((a, b) => a + b, 0) +
      Object.values(groupUnread).reduce((a, b) => a + b, 0);
    onUnreadChange?.(total);
  }, [
    lotteryUnread,
    dmUnread,
    anonUnread,
    childUnread,
    zrutkaUnread,
    groupUnread,
    onUnreadChange,
  ]);

  function openLottery(t: Thread) {
    const key = ltKey(t);
    setSelectedKey(key);
    setLotteryUnread((prev) => ({ ...prev, [key]: 0 }));
    const fd = new FormData();
    fd.set("lottery_type", String(t.lotteryType));
    fd.set("drawer_id", t.drawerId);
    fd.set("drawee_id", t.draweeId);
    markThreadRead(fd);
  }

  function openDm(peerId: string) {
    const key = dmKey(peerId);
    setSelectedKey(key);
    setDmUnread((prev) => ({ ...prev, [peerId]: 0 }));
    const fd = new FormData();
    fd.set("peer_id", peerId);
    markDmRead(fd);
  }

  function openAnon(conversationId: number) {
    const key = anonKey(conversationId);
    setSelectedKey(key);
    setAnonUnread((prev) => ({ ...prev, [key]: 0 }));
    const fd = new FormData();
    fd.set("conversation_id", String(conversationId));
    markAnonDmRead(fd);
  }

  function openChild(conversationId: number) {
    const key = childKey(conversationId);
    setSelectedKey(key);
    setChildUnread((prev) => ({ ...prev, [key]: 0 }));
    const fd = new FormData();
    fd.set("conversation_id", String(conversationId));
    markChildChatRead(fd);
  }

  function openZrutka(zrutkaId: number) {
    const key = zrutkaKey(zrutkaId);
    setSelectedKey(key);
    setZrutkaUnread((prev) => ({ ...prev, [key]: 0 }));
    const fd = new FormData();
    fd.set("zrutka_id", String(zrutkaId));
    markZrutkaRead(fd);
  }

  function openGroup(groupId: number) {
    const key = groupKey(groupId);
    setSelectedKey(key);
    setGroupUnread((prev) => ({ ...prev, [key]: 0 }));
    const fd = new FormData();
    fd.set("group_chat_id", String(groupId));
    markGroupChatRead(fd);
  }

  async function openChildChat(childId: number) {
    const kid = kids.find((k) => k.id === childId);
    if (!kid) return;
    const supabase = createClient();
    const { data, error } = await supabase
      .from("child_chat_conversations")
      .upsert(
        { child_id: childId, user_id: me },
        { onConflict: "child_id,user_id" }
      )
      .select("id")
      .single();
    if (error || !data) {
      console.error("child_chat_conversations upsert:", error?.message);
      return;
    }
    const cid = data.id as number;
    const info: ChildInfo = {
      childId,
      isOpener: true,
      peerName: kid.name,
      peerAvatarUrl: kid.avatarUrl,
      isAnon: !kid.hasNamedReservation,
      senderNames: {},
    };
    childInfoRef.current.set(cid, info);
    setChildNew((prev) => ({ ...prev, [cid]: info }));
    setPickerOpen(false);
    openChild(cid);
  }

  const openChildChatRef = useRef<(childId: number) => Promise<void>>(
    async () => {}
  );
  openChildChatRef.current = openChildChat;
  const onOpenChildHandledRef = useRef(onOpenChildHandled);
  onOpenChildHandledRef.current = onOpenChildHandled;

  useEffect(() => {
    if (!openChildRequest) return;
    void openChildChatRef.current(openChildRequest.childId);
    onOpenChildHandledRef.current?.();
  }, [openChildRequest]);

  async function openAnonDm(peerId: string) {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("anon_dm_conversations")
      .upsert(
        { sender_id: me, recipient_id: peerId },
        { onConflict: "sender_id,recipient_id" }
      )
      .select("id")
      .single();
    if (error || !data) {
      console.error("anon_dm_conversations upsert:", error?.message);
      return;
    }
    const cid = data.id as number;
    setAnonNewPeers((prev) => ({ ...prev, [cid]: peerId }));
    anonInfoRef.current.set(cid, {
      name: nameByIdRef.current.get(peerId) ?? peerId,
      isAnonSender: true,
    });
    setPickerOpen(false);
    openAnon(cid);
  }

  function pickParticipant(p: DmParticipant) {
    if (pickerMode === "anon") {
      void openAnonDm(p.id);
    } else {
      openDm(p.id);
      setPickerOpen(false);
    }
  }

  function renderKidsSection() {
    if (otherKids.length === 0) return null;
    return (
      <div className="mt-2 border-t border-line pt-2">
        <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-faint">
          Dzieci
        </p>
        {otherKids.map((k) => (
          <button
            key={k.id}
            type="button"
            onClick={() => void openChildChat(k.id)}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink hover:bg-mist"
          >
            <Avatar name={k.name} src={k.avatarUrl} size={32} />
            <span className="truncate">{k.name}</span>
          </button>
        ))}
      </div>
    );
  }

  function PickerModeToggle() {
    const modes: { id: "dm" | "anon" | "group"; label: string }[] = [
      { id: "dm", label: "Osobisty" },
      { id: "anon", label: "Anonimowy" },
      { id: "group", label: "Grupa" },
    ];
    return (
      <div className="flex gap-1 rounded-xl bg-mist p-1">
        {modes.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setPickerMode(m.id)}
            aria-pressed={pickerMode === m.id}
            className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
              pickerMode === m.id
                ? "bg-surface text-ink shadow-sm"
                : "text-muted hover:text-ink"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
    );
  }

  function toggleGroupPick(id: string) {
    setGroupSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function createGroupChat() {
    const name = groupName.trim();
    if (!name || groupSelected.size === 0 || groupCreating) return;
    setGroupCreating(true);
    setGroupError(null);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("group_chats")
        .insert({ name, creator_id: me })
        .select("id")
        .single();
      if (error || !data) {
        console.error("group_chats insert:", error?.message);
        setGroupError(error?.message ?? "Nie udało się utworzyć grupy.");
        return;
      }
      const gid = data.id as number;
      const memberIds = [me, ...groupSelected];
      const otherMembers = [...groupSelected];
      if (otherMembers.length > 0) {
        const { error: membersError } = await supabase
          .from("group_chat_members")
          .upsert(
            otherMembers.map((user_id) => ({ group_chat_id: gid, user_id })),
            { onConflict: "group_chat_id,user_id" }
          );
        if (membersError) {
          console.error("group_chat_members upsert:", membersError.message);
          setGroupError(membersError.message);
          return;
        }
      }
      setGroupNew((prev) => ({
        ...prev,
        [gid]: {
          groupId: gid,
          name,
          creatorId: me,
          memberIds,
          messages: [],
          unread: 0,
        },
      }));
      setGroupMembers((prev) => ({ ...prev, [gid]: memberIds }));
      setGroupName("");
      setGroupSelected(new Set());
      setPickerOpen(false);
      openGroup(gid);
    } finally {
      setGroupCreating(false);
    }
  }

  function toggleGroupAddPick(id: string) {
    setGroupAddSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addSelectedToGroup(groupId: number) {
    if (groupAddSelected.size === 0) return;
    const fd = new FormData();
    fd.set("group_chat_id", String(groupId));
    fd.set("member_ids", [...groupAddSelected].join(","));
    void addGroupMembers(empty, fd);
    setGroupAddSelected(new Set());
  }

  function removeFromGroup(groupId: number, userId: string) {
    const fd = new FormData();
    fd.set("group_chat_id", String(groupId));
    fd.set("user_id", userId);
    void removeGroupMember(empty, fd);
  }

  function leaveGroup(groupId: number) {
    const isCreator =
      (groupChatThreads.find((x) => x.groupId === groupId)?.creatorId ??
        groupNew[groupId]?.creatorId) === me;
    setTopConfirm({
      message: isCreator
        ? "Odejdziesz z grupy, a ponieważ jesteś jej twórcą, grupa zostanie usunięta. Na pewno?"
        : "Odejść z tej grupy?",
      confirmLabel: isCreator ? "Odejdź i usuń" : "Odejdź",
      tone: "danger",
      onConfirm: () => {
        const fd = new FormData();
        fd.set("group_chat_id", String(groupId));
        void leaveGroupChat(empty, fd);
        const key = groupKey(groupId);
        setGroupNew((prev) => {
          if (!(groupId in prev)) return prev;
          const next = { ...prev };
          delete next[groupId];
          return next;
        });
        setGroupMsgs((prev) => {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setGroupUnread((prev) => {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setGroupMembers((prev) => {
          if (!(groupId in prev)) return prev;
          const next = { ...prev };
          delete next[groupId];
          return next;
        });
        setMembersPanelOpen(false);
        setSelectedKey(null);
      },
    });
  }

  function renderGroupCreateSection() {
    return (
      <div className="flex flex-col gap-2">
        <input
          type="text"
          value={groupName}
          onChange={(e) => setGroupName(e.target.value)}
          maxLength={40}
          placeholder="Nazwa grupy (max 40)"
          autoComplete="off"
          className="w-full rounded-xl border border-input-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532d]"
        />
        <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
          {others.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => toggleGroupPick(p.id)}
              aria-pressed={groupSelected.has(p.id)}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink hover:bg-mist"
            >
              <Avatar
                name={p.fullName}
                src={p.avatarUrl}
                size={32}
                online={onlineSet.has(p.id)}
              />
              <span className="min-w-0 flex-1 truncate">{p.fullName}</span>
              <span
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border text-xs font-bold ${
                  groupSelected.has(p.id)
                    ? "border-[#14532d] bg-[#14532d] text-white dark:bg-accent"
                    : "border-input-line text-transparent"
                }`}
                aria-hidden
              >
                ✓
              </span>
            </button>
          ))}
          {others.length === 0 && (
            <p className="px-3 py-2 text-sm text-faint">
              Brak innych uczestników.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void createGroupChat()}
          disabled={
            groupCreating || !groupName.trim() || groupSelected.size === 0
          }
          className="w-full rounded-xl bg-[#14532d] px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent-deep disabled:bg-sage-150 disabled:text-accent-deep dark:bg-accent dark:hover:bg-accent/90"
        >
          {groupCreating
            ? "Tworzenie…"
            : `Utwórz grupę${groupSelected.size ? ` (${groupSelected.size})` : ""}`}
        </button>
        {groupError && (
          <p className="px-1 text-sm text-red-600 dark:text-red-400">{groupError}</p>
        )}
      </div>
    );
  }

  function toggleLotteryReaction(key: string, messageId: number, emoji: string) {
    const cur = (lotteryMsgs[key] ?? []).find((m) => m.id === messageId);
    const add = !cur?.reactions.some(
      (r) => r.emoji === emoji && r.users.includes(me)
    );
    setLotteryMsgs((prev) => ({
      ...prev,
      [key]: applyReactionToMessages(
        prev[key] ?? [],
        messageId,
        emoji,
        me,
        add
      ),
    }));
    createClient()
      .rpc("toggle_message_reaction", {
        p_kind: 1,
        p_message_id: messageId,
        p_emoji: emoji,
      })
      .then(({ error }) => {
        if (error) {
          console.error("toggle_message_reaction (lottery):", error.message);
          setLotteryMsgs((prev) => ({
            ...prev,
            [key]: applyReactionToMessages(
              prev[key] ?? [],
              messageId,
              emoji,
              me,
              !add
            ),
          }));
        }
      });
  }

  function toggleDmReaction(peerId: string, messageId: number, emoji: string) {
    const cur = (dmMsgs[peerId] ?? []).find((m) => m.id === messageId);
    const add = !cur?.reactions.some(
      (r) => r.emoji === emoji && r.users.includes(me)
    );
    setDmMsgs((prev) => ({
      ...prev,
      [peerId]: applyReactionToMessages(
        prev[peerId] ?? [],
        messageId,
        emoji,
        me,
        add
      ),
    }));
    createClient()
      .rpc("toggle_message_reaction", {
        p_kind: 3,
        p_message_id: messageId,
        p_emoji: emoji,
      })
      .then(({ error }) => {
        if (error) {
          console.error("toggle_message_reaction (dm):", error.message);
          setDmMsgs((prev) => ({
            ...prev,
            [peerId]: applyReactionToMessages(
              prev[peerId] ?? [],
              messageId,
              emoji,
              me,
              !add
            ),
          }));
        }
      });
  }

  function toggleAnonReaction(
    conversationId: number,
    messageId: number,
    emoji: string
  ) {
    const key = anonKey(conversationId);
    const cur = (anonMsgs[key] ?? []).find((m) => m.id === messageId);
    const add = !cur?.reactions.some(
      (r) => r.emoji === emoji && r.users.includes(me)
    );
    setAnonMsgs((prev) => ({
      ...prev,
      [key]: applyReactionToMessages(
        prev[key] ?? [],
        messageId,
        emoji,
        me,
        add
      ),
    }));
    createClient()
      .rpc("toggle_message_reaction", {
        p_kind: 4,
        p_message_id: messageId,
        p_emoji: emoji,
      })
      .then(({ error }) => {
        if (error) {
          console.error("toggle_message_reaction (anon):", error.message);
          setAnonMsgs((prev) => ({
            ...prev,
            [key]: applyReactionToMessages(
              prev[key] ?? [],
              messageId,
              emoji,
              me,
              !add
            ),
          }));
        }
      });
  }

  function toggleChildChatReaction(
    conversationId: number,
    messageId: number,
    emoji: string
  ) {
    const key = childKey(conversationId);
    const cur = (childMsgs[key] ?? []).find((m) => m.id === messageId);
    const add = !cur?.reactions.some(
      (r) => r.emoji === emoji && r.users.includes(me)
    );
    setChildMsgs((prev) => ({
      ...prev,
      [key]: applyReactionToMessages(
        prev[key] ?? [],
        messageId,
        emoji,
        me,
        add
      ),
    }));
    createClient()
      .rpc("toggle_message_reaction", {
        p_kind: 5,
        p_message_id: messageId,
        p_emoji: emoji,
      })
      .then(({ error }) => {
        if (error) {
          console.error("toggle_message_reaction (child):", error.message);
          setChildMsgs((prev) => ({
            ...prev,
            [key]: applyReactionToMessages(
              prev[key] ?? [],
              messageId,
              emoji,
              me,
              !add
            ),
          }));
        }
      });
  }

  function toggleZrutkaReaction(
    zrutkaId: number,
    messageId: number,
    emoji: string
  ) {
    const key = zrutkaKey(zrutkaId);
    const cur = (zrutkaMsgs[key] ?? []).find((m) => m.id === messageId);
    const add = !cur?.reactions.some(
      (r) => r.emoji === emoji && r.users.includes(me)
    );
    setZrutkaMsgs((prev) => ({
      ...prev,
      [key]: applyReactionToMessages(
        prev[key] ?? [],
        messageId,
        emoji,
        me,
        add
      ),
    }));
    createClient()
      .rpc("toggle_message_reaction", {
        p_kind: 6,
        p_message_id: messageId,
        p_emoji: emoji,
      })
      .then(({ error }) => {
        if (error) {
          console.error("toggle_message_reaction (zrutka):", error.message);
          setZrutkaMsgs((prev) => ({
            ...prev,
            [key]: applyReactionToMessages(
              prev[key] ?? [],
              messageId,
              emoji,
              me,
              !add
            ),
          }));
        }
      });
  }

  function toggleGroupReaction(
    groupId: number,
    messageId: number,
    emoji: string
  ) {
    const key = groupKey(groupId);
    const cur = (groupMsgs[key] ?? []).find((m) => m.id === messageId);
    const add = !cur?.reactions.some(
      (r) => r.emoji === emoji && r.users.includes(me)
    );
    setGroupMsgs((prev) => ({
      ...prev,
      [key]: applyReactionToMessages(
        prev[key] ?? [],
        messageId,
        emoji,
        me,
        add
      ),
    }));
    createClient()
      .rpc("toggle_message_reaction", {
        p_kind: 7,
        p_message_id: messageId,
        p_emoji: emoji,
      })
      .then(({ error }) => {
        if (error) {
          console.error("toggle_message_reaction (group):", error.message);
          setGroupMsgs((prev) => ({
            ...prev,
            [key]: applyReactionToMessages(
              prev[key] ?? [],
              messageId,
              emoji,
              me,
              !add
            ),
          }));
        }
      });
  }

  // stabilny callback dla memo(MessageBubble) — zawsze woła wersję z
  // bieżącego renderu (latest ref)
  const toggleReactionRef = useRef<(messageId: number, emoji: string) => void>(
    () => {}
  );
  toggleReactionRef.current = (messageId, emoji) => {
    const sel = selectedItem;
    if (!sel) return;
    if (sel.kind === "anon") {
      toggleAnonReaction(sel.conversationId, messageId, emoji);
    } else if (sel.kind === "child") {
      toggleChildChatReaction(sel.conversationId, messageId, emoji);
    } else if (sel.kind === "dm") {
      toggleDmReaction(sel.peerId, messageId, emoji);
    } else if (sel.kind === "zrutka") {
      toggleZrutkaReaction(sel.zrutkaId, messageId, emoji);
    } else if (sel.kind === "group") {
      toggleGroupReaction(sel.groupId, messageId, emoji);
    } else {
      toggleLotteryReaction(sel.key, messageId, emoji);
    }
  };
  const handleToggleReaction = useCallback(
    (messageId: number, emoji: string) => {
      toggleReactionRef.current(messageId, emoji);
    },
    []
  );

  const handleReply = useCallback((m: ChatMessage) => {
    setReplyTo(m);
  }, []);
  const handleQuoteClick = useCallback((id: number) => {
    const el = boxRef.current;
    if (!el) return;
    const target = el.querySelector(`[data-msg-id="${id}"]`);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  function quoteName(m: ChatMessage): string {
    if (m.senderId === me) return "Ty";
    if (m.senderName) return m.senderName;
    const sel = selectedItem;
    if (!sel) return "Anonim";
    if (sel.kind === "lottery") {
      return sel.drawerId === me
        ? (nameById.get(m.senderId) ?? "Anonim")
        : "Anonim";
    }
    if (sel.kind === "dm" || sel.kind === "zrutka") {
      return nameById.get(m.senderId) ?? "Anonim";
    }
    return "Anonim";
  }

  const handleBubbleClick = useCallback(
    (id: number) => {
      if (isDesktop) {
        setPinnedMsgId(id);
      } else {
        setSelectedMsgId((s) => (s === id ? null : id));
      }
    },
    [isDesktop]
  );

  const handleLongPress = useCallback((m: ChatMessage) => {
    setSelectedMsgId(m.id);
  }, []);

  const handleCopy = useCallback((text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopyToast(true);
        if (copyToastTimer.current != null) {
          window.clearTimeout(copyToastTimer.current);
        }
        copyToastTimer.current = window.setTimeout(
          () => setCopyToast(false),
          1600
        );
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!pinnedMsgId) return;
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest("[data-msg-id]")) return;
      setPinnedMsgId(null);
    };
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, [pinnedMsgId]);

  const hasAnyThread =
    (lotteryDone && threads.length > 0) ||
    dmThreads.length > 0 ||
    anonThreads.length > 0 ||
    childThreads.length > 0 ||
    zrutkaThreads.length > 0 ||
    groupChatThreads.length > 0;
  if (!hasAnyThread) {
    return (
      <p className="mt-1 text-sm text-muted">
        Brak czatów. Stwórz pierwszy, klikając &bdquo;Nowy czat&rdquo;.
      </p>
    );
  }

  const others = participants.filter((p) => p.id !== me);
  const otherKids = kids.filter((k) => !k.isMyChild);
  const isDm = selectedItem?.kind === "dm";
  const isAnon = selectedItem?.kind === "anon";
  const isChild = selectedItem?.kind === "child";
  const isZrutka = selectedItem?.kind === "zrutka";
  const isGroup = selectedItem?.kind === "group";
  const zrutkaClosed =
    isZrutka && selectedItem.status === "closed";
  const pending = isAnon
    ? anonPending
    : isChild
      ? childPending
      : isDm
        ? dmPending
        : isZrutka
          ? zrutkaPending
          : isGroup
            ? groupPending
            : lotteryPending;
  const visibleListItems = filteredItems;
  const sendError =
    !anonState.ok && anonState.error
      ? anonState.error
      : !childState.ok && childState.error
        ? childState.error
        : !dmState.ok && dmState.error
          ? dmState.error
          : !zrutkaState.ok && zrutkaState.error
            ? zrutkaState.error
            : !groupState.ok && groupState.error
              ? groupState.error
              : !lotteryState.ok && lotteryState.error
                ? lotteryState.error
                : null;

  let tickCtx: {
    online: boolean;
    lastSeen: string | null;
    lastRead: string | null;
  } | null = null;
  if (selectedItem?.kind === "dm") {
    const t = dmThreads.find((x) => x.peerId === selectedItem.peerId);
    tickCtx = {
      online: onlineSet.has(selectedItem.peerId),
      lastSeen: lastSeen[selectedItem.peerId] ?? t?.peerLastSeenAt ?? null,
      lastRead: dmPeerReads[selectedItem.peerId] ?? t?.peerLastReadAt ?? null,
    };
  } else if (selectedItem?.kind === "child" && !selectedItem.isAnon) {
    const t = childThreads.find(
      (x) => x.conversationId === selectedItem.conversationId
    );
    if (t && t.peerIds.length > 0) {
      tickCtx = {
        online: t.peerIds.some((id) => onlineSet.has(id)),
        lastSeen: t.peerIds.reduce<string | null>((max, id) => {
          const v = lastSeen[id] ?? null;
          return v && (!max || v > max) ? v : max;
        }, t.peerLastSeenAt),
        lastRead:
          childPeerReads[t.conversationId] ?? t.peerLastReadAt ?? null,
      };
    }
  }

  const msgStatus = (m: ChatMessage): MessageStatus | undefined => {
    if (!tickCtx || m.senderId !== me || m.deleted) return undefined;
    if (tickCtx.lastRead && m.createdAt <= tickCtx.lastRead) return "read";
    if (
      tickCtx.online ||
      (tickCtx.lastSeen && m.createdAt <= tickCtx.lastSeen)
    ) {
      return "delivered";
    }
    return "sent";
  };

  let presenceText = "";
  if (selectedItem?.kind === "dm") {
    const peerId = selectedItem.peerId;
    presenceText = onlineSet.has(peerId)
      ? "Online"
      : lastSeen[peerId]
        ? `Ostatnio widziano ${lastSeenOf(lastSeen[peerId])}`
        : "";
  } else if (selectedItem?.kind === "child" && !selectedItem.isAnon) {
    const t = childThreads.find(
      (x) => x.conversationId === selectedItem.conversationId
    );
    if (t && t.peerIds.length > 0) {
      presenceText = t.peerIds.some((id) => onlineSet.has(id))
        ? "Online"
        : (() => {
            const ls = t.peerIds.reduce<string | null>((max, id) => {
              const v = lastSeen[id] ?? null;
              return v && (!max || v > max) ? v : max;
            }, null);
            return ls ? `Ostatnio widziano ${lastSeenOf(ls)}` : "";
          })();
    }
  }

  let headerSubtitle = "";
  if (selectedItem?.kind === "lottery" && selectedItem.name === "Tajemniczy Mikołaj") {
    headerSubtitle = "Ta osoba kupuje Ci prezent. Nie wiesz, kim jest.";
  } else if (selectedItem?.kind === "anon") {
    headerSubtitle = selectedItem.isAnonSender
      ? "Piszesz anonimowo — ta osoba nie widzi, kim jesteś."
      : "Nie wiesz, kim jest ta osoba.";
  } else if (selectedItem?.kind === "child") {
    headerSubtitle = selectedItem.isOpener
      ? `Piszesz do rodziców ${declineName(firstWord(selectedItem.name), "gen")}.`
      : selectedItem.isAnon
        ? "Nie wiesz, kim jest ta osoba."
        : `Piszesz z ${selectedItem.name}.`;
  } else if (selectedItem?.kind === "zrutka") {
    headerSubtitle =
      selectedItem.status === "closed"
        ? "Zrzutka została zakończona — czat tylko do odczytu."
        : "Czat uczestników zrzutki.";
  } else if (selectedItem?.kind === "group") {
    const n = selectedItem.memberIds.length;
    headerSubtitle =
      n === 1
        ? "Tylko Ty w tej grupie."
        : `${n} ${n === 2 ? "osoba" : n < 5 ? "osoby" : "osób"} w grupie.`;
  }

  const selectedMsg =
    selectedItem?.messages.find((m) => m.id === selectedMsgId) ?? null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-3">
      <div
        className={`flex min-h-0 flex-1 flex-col gap-4 ${
          useMobileLayout ? "" : "flex-row"
        }`}
      >
        {((useMobileLayout && !selectedItem) ||
          (!useMobileLayout && (!listCollapsed || true))) && (
        <div
          className={`relative flex min-h-0 flex-col transition-[width] duration-200 ease-in-out ${
            useMobileLayout
              ? "flex-1"
              : listCollapsed
                ? "w-0 shrink-0 pb-3"
                : "w-[300px] shrink-0 pb-3"
          }`}
        >
          <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
          {!searchQuery && (
          <div className="relative">
            <div
              ref={chipsRef}
              onScroll={updateChipsFade}
              onPointerDown={onChipsPointerDown}
              onPointerMove={onChipsPointerMove}
              onPointerUp={onChipsPointerUp}
              onPointerCancel={onChipsPointerUp}
              onClickCapture={onChipsClickCapture}
              className="no-scrollbar flex select-none gap-1.5 overflow-x-auto"
            >
              {FILTER_TAGS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTagFilter(f)}
                  aria-pressed={tagFilter === f}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-xs font-semibold ${
                    f === "all"
                      ? tagFilter === f
                        ? "border-current bg-sage-200 text-list-ink dark:bg-sage-100"
                        : "border-input-line bg-surface text-muted hover:bg-mist"
                      : f === "archiwum"
                        ? tagFilter === f
                          ? "border-current bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-200"
                          : "border-transparent bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400"
                        : tagFilter === f
                          ? `border-current ${tagBgClass(f)} ${tagTextClass(f)}`
                          : `border-transparent ${tagBgClass(f)} ${tagTextClass(f)}`
                  }`}
                >
                  {f !== "all" && f !== "archiwum" && <TagPillIcon tag={f} />}
                  {f === "all" ? "Wszystkie" : f === "archiwum" ? "Zarchiwizowane" : f}
                  {f === "archiwum" && archivedUnread > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#14532d] px-1 text-[10px] font-bold text-white dark:bg-accent">
                      {archivedUnread}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div
              aria-hidden
              className={`pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-surface to-transparent transition-opacity duration-200 ${chipsFade.left ? "opacity-100" : "opacity-0"}`}
            />
            <div
              aria-hidden
              className={`pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-surface to-transparent transition-opacity duration-200 ${chipsFade.right ? "opacity-100" : "opacity-0"}`}
            />
          </div>
          )}
          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Szukaj czatu…"
              className="w-full rounded-xl border border-input-line bg-surface px-3 py-2 pr-8 text-sm text-ink placeholder:text-faint focus:border-accent/50 focus:outline-none focus-visible:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Wyczyść wyszukiwanie"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-ink"
              >
                <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4" aria-hidden>
                  <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                </svg>
              </button>
            )}
          </div>
          <div className="relative min-h-0 flex-1">
            <div
              ref={listRef}
              onScroll={updateListFade}
              className="chat-scroll flex h-full flex-col gap-2 overflow-y-auto overflow-x-hidden overscroll-contain pr-0.5"
            >
            {visibleListItems.length === 0 && (
              <p className="text-sm text-faint">
                {listItems.length === 0
                  ? "Brak czatów."
                  : "Brak czatów z tym tagiem."}
              </p>
            )}
            {(() => {
              const pinned = visibleListItems.filter((i) => isPinned(i.key));
              const rest = visibleListItems.filter((i) => !isPinned(i.key));
              return (
                <>
                  {pinned.length > 0 && (
                    <>
                      <p className="px-1 pt-1 text-xs font-semibold text-muted">
                        Przypięte
                      </p>
                      {pinned.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() =>
                            item.kind === "dm"
                              ? openDm(item.peerId!)
                              : item.kind === "anon"
                                ? openAnon(item.conversationId!)
                                : item.kind === "child"
                                  ? openChild(item.conversationId!)
                                  : item.kind === "zrutka"
                                    ? openZrutka(item.zrutkaId!)
                                    : item.kind === "group"
                                      ? openGroup(item.groupId!)
                                      : openLottery(
                                          threads.find((x) => ltKey(x) === item.key)!
                                        )
                          }
                          onContextMenu={(e) => {
                            e.preventDefault();
                            openCtxMenu(item, { x: e.clientX, y: e.clientY });
                          }}
                          aria-current={selectedKey === item.key}
                          className={`flex h-16 w-full shrink-0 items-center gap-2.5 rounded-[14px] border px-3.5 text-left transition-colors ${
                            selectedKey === item.key
                              ? "border-[#b9d4c1] bg-[#e3efe7] shadow-[inset_3px_0_0_#14532d] dark:border-line dark:bg-sage-100 dark:shadow-[inset_3px_0_0_var(--color-accent)]"
                              : "border-[#dfe9e2] bg-surface hover:bg-sage-50 dark:border-line"
                          }`}
                        >
                          {item.kind === "zrutka" ? (
                            <ZrutkaAvatar size={44} />
                          ) : item.kind === "group" ? (
                            <GroupAvatar size={44} />
                          ) : item.kind === "dm" ||
                            item.kind === "anon" ||
                            item.kind === "child" ? (
                            <Avatar
                              name={item.name}
                              src={item.avatarUrl ?? null}
                              size={44}
                              online={item.online ?? false}
                            />
                          ) : (
                            <LotteryAvatar
                              mystery={item.draweeId === me && item.drawerId !== me}
                              tag={item.tag ?? "z listy"}
                              size={44}
                            />
                          )}
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="flex items-center gap-1.5 leading-5">
                              <span
                                className={`min-w-0 truncate text-base text-ink ${
                                  item.unread > 0
                                    ? "font-bold"
                                    : selectedKey === item.key
                                      ? "font-semibold"
                                      : "font-medium"
                                }`}
                              >
                                {item.name}
                              </span>
                              <span className="flex shrink-0 items-center gap-0.5">
                                {((item.kind === "child" && item.isAnon) ||
                                  (item.kind === "lottery" && item.drawerId === me)) && (
                                  <AnonBadge iconOnly />
                                )}
                                {item.tag ? <TagPill tag={item.tag} iconOnly /> : null}
                                {isPinned(item.key) && (
                                  <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5 text-muted" aria-hidden>
                                    <path d="M12 17v5M9 10.76V7a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3.76a2 2 0 0 0 .59 1.42l1.7 1.7A1 1 0 0 1 16.6 15H7.4a1 1 0 0 1-.7-1.7l1.7-1.7A2 2 0 0 0 9 10.76Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                                  </svg>
                                )}
                                {isMuted(item.key) && (
                                  <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5 text-muted" aria-hidden>
                                    <path d="M13.73 21a2 2 0 0 1-3.46 0M18.63 13A17.89 17.89 0 0 1 18 8M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.33-5M1 1l22 22" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                                  </svg>
                                )}
                              </span>
                              {item.last && (
                                <span
                                  suppressHydrationWarning
                                  className="ml-auto shrink-0 text-xs tabular-nums text-[#4a5c50] dark:text-muted"
                                >
                                  {listTimeOf(item.last.createdAt)}
                                </span>
                              )}
                            </span>
                            <span className="mt-1 flex min-h-6 items-center gap-2">
                              {draftsReady && loadDraft(me, item.key) ? (
                                <span className="min-w-0 flex-1 truncate text-sm text-[#4a5c50] dark:text-muted">
                                  <span className="text-amber-700 dark:text-amber-400">
                                    Wersja robocza:{" "}
                                  </span>
                                  {loadDraft(me, item.key)}
                                </span>
                              ) : item.last ? (
                                <span
                                  className={`min-w-0 flex-1 truncate text-sm ${
                                    item.last.deleted
                                      ? "italic text-faint"
                                      : item.unread > 0
                                        ? "font-semibold text-[#4a5c50] dark:text-muted"
                                        : "text-[#4a5c50] dark:text-muted"
                                  }`}
                                >
                                  {item.last.deleted
                                    ? "Wiadomość usunięta"
                                    : `${item.last.senderId === me ? "Ty: " : ""}${
                                        item.last.text ||
                                        (item.last.imageUrl ? "Zdjęcie" : "")
                                      }`}
                                </span>
                              ) : (
                                <span className="min-w-0 flex-1 truncate text-sm italic text-faint">
                                  Brak wiadomości
                                </span>
                              )}
                              {item.unread > 0 && !isMuted(item.key) && (
                                <span
                                  aria-label={`${item.unread} ${plural(item.unread, [
                                    "nieprzeczytana wiadomość",
                                    "nieprzeczytane wiadomości",
                                    "nieprzeczytanych wiadomości",
                                  ])}`}
                                  className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#14532d] px-1.5 text-xs font-bold text-white dark:bg-accent"
                                >
                                  {item.unread}
                                </span>
                              )}
                            </span>
                          </span>
                        </button>
                      ))}
                      {rest.length > 0 && (
                        <div className="mx-1 my-1 border-t border-input-line/60" />
                      )}
                    </>
                  )}
                  {rest.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  item.kind === "dm"
                    ? openDm(item.peerId!)
                    : item.kind === "anon"
                      ? openAnon(item.conversationId!)
                      : item.kind === "child"
                        ? openChild(item.conversationId!)
                        : item.kind === "zrutka"
                          ? openZrutka(item.zrutkaId!)
                          : item.kind === "group"
                            ? openGroup(item.groupId!)
                            : openLottery(
                                threads.find((x) => ltKey(x) === item.key)!
                              )
                }
                onContextMenu={(e) => {
                  e.preventDefault();
                  openCtxMenu(item, { x: e.clientX, y: e.clientY });
                }}
                aria-current={selectedKey === item.key}
                className={`flex h-16 w-full shrink-0 items-center gap-2.5 rounded-[14px] border px-3.5 text-left transition-colors ${
                  selectedKey === item.key
                    ? "border-[#b9d4c1] bg-[#e3efe7] shadow-[inset_3px_0_0_#14532d] dark:border-line dark:bg-sage-100 dark:shadow-[inset_3px_0_0_var(--color-accent)]"
                    : "border-[#dfe9e2] bg-surface hover:bg-sage-50 dark:border-line"
                }`}
              >
                {item.kind === "zrutka" ? (
                  <ZrutkaAvatar size={44} />
                ) : item.kind === "group" ? (
                  <GroupAvatar size={44} />
                ) : item.kind === "dm" ||
                  item.kind === "anon" ||
                  item.kind === "child" ? (
                  <Avatar
                    name={item.name}
                    src={item.avatarUrl ?? null}
                    size={44}
                    online={item.online ?? false}
                  />
                ) : (
                  <LotteryAvatar
                    mystery={item.draweeId === me && item.drawerId !== me}
                    tag={item.tag ?? "z listy"}
                    size={44}
                  />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5 leading-5">
                    <span
                      className={`min-w-0 truncate text-base text-ink ${
                        item.unread > 0
                          ? "font-bold"
                          : selectedKey === item.key
                            ? "font-semibold"
                            : "font-medium"
                      }`}
                    >
                      {item.name}
                    </span>
                    <span
                      className="flex shrink-0 items-center gap-0.5"
                    >
                      {((item.kind === "child" && item.isAnon) ||
                        (item.kind === "lottery" && item.drawerId === me)) && (
                        <AnonBadge iconOnly />
                      )}
                      {item.tag ? <TagPill tag={item.tag} iconOnly /> : null}
                      {isPinned(item.key) && (
                        <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5 text-muted" aria-hidden>
                          <path d="M12 17v5M9 10.76V7a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3.76a2 2 0 0 0 .59 1.42l1.7 1.7A1 1 0 0 1 16.6 15H7.4a1 1 0 0 1-.7-1.7l1.7-1.7A2 2 0 0 0 9 10.76Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      )}
                      {isMuted(item.key) && (
                        <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5 text-muted" aria-hidden>
                          <path d="M13.73 21a2 2 0 0 1-3.46 0M18.63 13A17.89 17.89 0 0 1 18 8M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.33-5M1 1l22 22" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      )}
                    </span>
                    {item.last && (
                      <span
                        suppressHydrationWarning
                        className="ml-auto shrink-0 text-xs tabular-nums text-[#4a5c50] dark:text-muted"
                      >
                        {listTimeOf(item.last.createdAt)}
                      </span>
                    )}
                  </span>
                  <span className="mt-1 flex min-h-6 items-center gap-2">
                    {draftsReady && loadDraft(me, item.key) ? (
                      <span className="min-w-0 flex-1 truncate text-sm text-[#4a5c50] dark:text-muted">
                        <span className="text-amber-700 dark:text-amber-400">
                          Wersja robocza:{" "}
                        </span>
                        {loadDraft(me, item.key)}
                      </span>
                    ) : item.last ? (
                      <span
                        className={`min-w-0 flex-1 truncate text-sm ${
                          item.last.deleted
                            ? "italic text-faint"
                            : item.unread > 0
                              ? "font-semibold text-[#4a5c50] dark:text-muted"
                              : "text-[#4a5c50] dark:text-muted"
                        }`}
                      >
                        {item.last.deleted
                          ? "Wiadomość usunięta"
                          : `${item.last.senderId === me ? "Ty: " : ""}${
                              item.last.text ||
                              (item.last.imageUrl ? "Zdjęcie" : "")
                            }`}
                      </span>
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-sm italic text-faint">
                        Brak wiadomości
                      </span>
                    )}
                    {item.unread > 0 && !isMuted(item.key) && (
                      <span
                        aria-label={`${item.unread} ${plural(item.unread, [
                          "nieprzeczytana wiadomość",
                          "nieprzeczytane wiadomości",
                          "nieprzeczytanych wiadomości",
                        ])}`}
                        className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#14532d] px-1.5 text-xs font-bold text-white dark:bg-accent"
                      >
                        {item.unread}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            ))}
                </>
              );
            })()}
            </div>
            {listFade.top && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-surface to-transparent"
              />
            )}
            {listFade.bottom && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-surface to-transparent"
              />
            )}
          </div>
          </div>
        </div>
        )}

        {(!useMobileLayout || selectedItem) && (
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-1">
          {selectedItem ? (
            <>
              <div className="flex items-center gap-2.5 px-1 py-1">
                {useMobileLayout && (
                  <button
                    type="button"
                    onClick={() => window.history.back()}
                    aria-label="Wróć do listy czatów"
                    className="-ml-2 flex h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-muted hover:bg-mist"
                  >
                    <ArrowLeftIcon />
                    Wróć
                  </button>
                )}
                {selectedItem.kind === "dm" ? (
                  <Avatar
                    name={selectedItem.name}
                    src={
                      dmThreads.find((x) => x.peerId === selectedItem.peerId)
                        ?.avatarUrl ?? null
                    }
                    size={40}
                    online={onlineSet.has(selectedItem.peerId)}
                  />
                ) : selectedItem.kind === "anon" ? (
                  <Avatar
                    name={selectedItem.name}
                    src={
                      anonThreads.find(
                        (x) => x.conversationId === selectedItem.conversationId
                      )?.peerAvatarUrl ?? null
                    }
                    size={40}
                  />
                ) : selectedItem.kind === "child" ? (
                  <Avatar
                    name={selectedItem.name}
                    src={
                      childThreads.find(
                        (x) => x.conversationId === selectedItem.conversationId
                      )?.peerAvatarUrl ?? null
                    }
                    size={40}
                  />
                ) : selectedItem.kind === "zrutka" ? (
                  <ZrutkaAvatar size={40} />
                ) : selectedItem.kind === "group" ? (
                  <GroupAvatar size={40} />
                ) : (
                  <LotteryAvatar
                    mystery={
                      selectedItem.draweeId === me &&
                      selectedItem.drawerId !== me
                    }
                    tag={selectedItem.tag ?? "z listy"}
                    size={40}
                  />
                )}
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 truncate text-base font-bold text-[#0f3d24] dark:text-[#7cc99a]">
                      {selectedItem.name}
                    </span>
                    <span
                      className={`flex shrink-0 items-center ${
                        isDesktop ? "gap-2" : "gap-0.5"
                      }`}
                    >
                      {(selectedItem.kind === "child" && selectedItem.isAnon) ||
                      (selectedItem.kind === "lottery" &&
                        selectedItem.drawerId === me) ? (
                        <AnonBadge iconOnly={!isDesktop} />
                      ) : null}
                      {selectedItem.tag ? (
                        <TagPill tag={selectedItem.tag} iconOnly={!isDesktop} />
                      ) : null}
                    </span>
                  </div>
                  {presenceText && (
                    <p className="truncate text-sm text-[var(--chat-header-sub)]">
                      {presenceText}
                    </p>
                  )}
                  {headerSubtitle && (
                    <p className="truncate text-sm text-[var(--chat-header-sub)]">
                      {headerSubtitle}
                    </p>
                  )}
                </div>
                {selectedItem.kind === "group" && (
                  <button
                    type="button"
                    onClick={() => {
                      setGroupAddOpen(false);
                      setMembersPanelOpen((o) => !o);
                    }}
                    aria-label="Zarządzaj członkami grupy"
                    title="Członkowie grupy"
                    className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold text-muted hover:bg-mist"
                  >
                    <UsersIcon />
                    {selectedItem.memberIds.length}
                  </button>
                )}
              </div>
              <div className="relative min-h-0 flex-1">
                {useMobileLayout && selectedMsg && (
                  <div
                    onClick={() => setSelectedMsgId(null)}
                    className="absolute inset-x-0 top-0 z-20 flex items-center justify-end gap-1 rounded-t-[14px] bg-[#eef5f0]/95 px-1 py-1 shadow-sm backdrop-blur-sm dark:bg-sage-100/95"
                  >
                    {selectedMsg.text && !selectedMsg.deleted && (
                      <button
                        type="button"
                        aria-label="Kopiuj"
                        title="Kopiuj"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopy(selectedMsg.text);
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-muted transition-colors hover:bg-mist hover:text-ink"
                      >
                        <TopCopyIcon />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Odpowiedz"
                      title="Odpowiedz"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReply(selectedMsg);
                        setSelectedMsgId(null);
                      }}
                      className="flex h-10 w-10 items-center justify-center rounded-lg text-muted transition-colors hover:bg-mist hover:text-ink"
                    >
                      <TopReplyIcon />
                    </button>
                    {selectedMsg.senderId === me && !selectedMsg.deleted && (
                      <button
                        type="button"
                        aria-label="Edytuj"
                        title="Edytuj"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditSignal({ id: selectedMsg.id, n: Date.now() });
                          setSelectedMsgId(null);
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-muted transition-colors hover:bg-mist hover:text-ink"
                      >
                        <TopPencilIcon />
                      </button>
                    )}
                    {selectedMsg.senderId === me && !selectedMsg.deleted && (
                      <button
                        type="button"
                        aria-label="Usuń"
                        title="Usuń"
                        onClick={(e) => {
                          e.stopPropagation();
                          const m = selectedMsg;
                          setTopConfirm({
                            message: "Usunąć wiadomość?",
                            confirmLabel: "Usuń",
                            tone: "danger",
                            onConfirm: () => {
                              const fd = new FormData();
                              fd.set("id", String(m.id));
                              (isAnon
                                ? deleteAnonDm
                                : isChild
                                  ? deleteChildChatMessage
                                  : isDm
                                    ? deleteDm
                                    : isZrutka
                                      ? deleteZrutkaMessage
                                      : isGroup
                                        ? deleteGroupChatMessage
                                        : deleteMessage
                              )(fd);
                              setSelectedMsgId(null);
                            },
                          });
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-danger transition-colors hover:bg-danger-soft"
                      >
                        <TopTrashIcon />
                      </button>
                    )}
                  </div>
                )}
                <div className="relative h-full min-h-0 overflow-hidden rounded-[14px]">
                <div
                  ref={boxRef}
                  onClick={(e) => {
                    if (
                      !(e.target instanceof HTMLElement) ||
                      !e.target.closest("[data-msg-id]")
                    ) {
                      setSelectedMsgId(null);
                    }
                  }}
                  onScroll={() => {
                    setSelectedMsgId(null);
                    updateOverlayBar();
                    const el = boxRef.current;
                    if (el) {
                      const d = el.scrollHeight - el.scrollTop - el.clientHeight;
                      setAtBottom((prev) => {
                        const next = d <= 8;
                        return prev === next ? prev : next;
                      });
                    }
                  }}
                  className={`chat-scroll chat-msg-scroll ${isDesktop ? "overlay-scrollbar" : ""} ${scrolled ? "bar-visible" : ""} ${atBottom ? "" : "chat-fade"} flex h-full min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain bg-[#eef5f0] py-4 px-1 dark:bg-sage-100`}
                >
                <div className="mt-auto flex flex-col">
                  {hasOlder && (
                    <button
                      type="button"
                      onClick={loadOlder}
                      className="mx-auto mb-3 flex h-11 items-center justify-center rounded-full border border-input-line bg-surface px-4 text-sm font-medium text-muted hover:bg-mist"
                    >
                      Załaduj starsze
                    </button>
                  )}
                  {selectedItem.messages.length === 0 && (
                    <p className="text-sm text-faint">
                      Brak wiadomości. Napisz pierwszą!
                    </p>
                  )}
                {visibleMsgs.map((m, i) => {
                  const prev = visibleMsgs[i - 1];
                  const next = visibleMsgs[i + 1];
                  const sameDay =
                    prev != null && dayKey(prev.createdAt) === dayKey(m.createdAt);
                  const inGroup =
                    prev != null &&
                    sameDay &&
                    prev.senderId === m.senderId &&
                    Date.parse(m.createdAt) - Date.parse(prev.createdAt) <=
                      GROUP_GAP_MS;
                  const nextInGroup =
                    next != null &&
                    dayKey(next.createdAt) === dayKey(m.createdAt) &&
                    next.senderId === m.senderId &&
                    Date.parse(next.createdAt) - Date.parse(m.createdAt) <=
                      GROUP_GAP_MS;
                  return (
                    <Fragment key={m.id}>
                      {(!prev || !sameDay) && (
                        <DateSeparator createdAt={m.createdAt} />
                      )}
                      <SwipeToReply
                        id={m.id}
                        message={m}
                        isOwn={m.senderId === me}
                        disabled={m.deleted}
                        onReply={handleReply}
                        highlighted={selectedMsgId === m.id}
                        className={`flex ${
                          m.senderId === me ? "justify-end" : "justify-start"
                         } ${inGroup ? "mt-0.5" : prev && sameDay ? "mt-3" : ""}`}
                      >
                        <MessageBubble
                          message={m}
                          isOwn={m.senderId === me}
                          meId={me}
                          status={msgStatus(m)}
                          showTime={!nextInGroup}
                          showName={!inGroup}
                          hasTail={!nextInGroup}
                          inGroup={inGroup}
                          isLastMessage={i === visibleMsgs.length - 1}
                          pinned={pinnedMsgId === m.id}
                          editSignal={editSignal}
                          onBubbleClick={handleBubbleClick}
                          onLongPress={handleLongPress}
                          onCopy={handleCopy}
                          onToggleReaction={handleToggleReaction}
                          onReply={handleReply}
                          onQuoteClick={handleQuoteClick}
                           editAction={
                             isAnon
                               ? editAnonDm
                               : isChild
                                 ? editChildChatMessage
                                 : isDm
                                   ? editDm
                                   : isZrutka
                                     ? editZrutkaMessage
                                     : isGroup
                                       ? editGroupChatMessage
                                       : editMessage
                           }
                           deleteAction={
                             isAnon
                               ? deleteAnonDm
                               : isChild
                                 ? deleteChildChatMessage
                                 : isDm
                                   ? deleteDm
                                   : isZrutka
                                     ? deleteZrutkaMessage
                                     : isGroup
                                       ? deleteGroupChatMessage
                                       : deleteMessage
                           }
                        />
                      </SwipeToReply>
                    </Fragment>
                  );
                })}
                  </div>
                </div>
                {isDesktop && overlayThumb.visible && (
                  <div
                    ref={overlayTrackRef}
                    className="absolute right-0 top-0 h-full w-1.5 cursor-pointer"
                    onClick={handleOverlayTrackClick}
                  >
                    <div
                      className="absolute left-px w-1 rounded-full bg-[var(--chat-scrollbar)] opacity-60"
                      style={{ top: overlayThumb.top, height: overlayThumb.height }}
                      onMouseDown={handleOverlayThumbMouseDown}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </div>
                )}
                </div>
                <ScrollToBottomButton
                  boxRef={boxRef}
                  messageCount={selectedItem.messages.length}
                  threadKey={selectedKey ?? ""}
                  lastSenderIsMe={
                    selectedItem.messages[selectedItem.messages.length - 1]
                      ?.senderId === me
                  }
                />
              </div>
                {zrutkaClosed ? (
                  <p className="rounded-[14px] border border-line bg-mist px-4 py-3 text-center text-sm text-muted">
                    Zrzutka została zakończona. Czat jest tylko do odczytu.
                  </p>
                ) : (
                 <form
                   action={
                     isAnon
                       ? anonSend
                       : isChild
                         ? childSend
                         : isDm
                           ? dmSend
                           : isZrutka
                             ? zrutkaSend
                             : isGroup
                               ? groupSend
                               : lotterySend
                   }
                   onSubmit={(e) => {
                     lastSentRef.current = value;
                     replyToRef.current = replyTo;
                     setReplyTo(null);
                     setValue("");
                     if (selectedKey) saveDraft(me, selectedKey, "");
                     if (photo.file && !isAnon) {
                       e.preventDefault();
                       const fd = new FormData(e.currentTarget);
                       fd.set("image", photo.file);
                       if (photo.dims) {
                         fd.set("image_width", String(photo.dims.width));
                         fd.set("image_height", String(photo.dims.height));
                       }
                       (isChild
                         ? childSend
                         : isDm
                           ? dmSend
                           : isZrutka
                             ? zrutkaSend
                             : isGroup
                               ? groupSend
                               : lotterySend)(fd);
                     }
                   }}
                  className="flex flex-col gap-2"
                >
                {replyTo && (
                  <div className="flex items-center gap-2 rounded-xl border border-input-line bg-mist px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-ink">
                        {quoteName(replyTo)}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {replyTo.deleted
                          ? "Wiadomość usunięta"
                          : replyTo.text || "Zdjęcie"}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      aria-label="Anuluj odpowiedź"
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted hover:bg-surface"
                    >
                      ×
                    </button>
                  </div>
                )}
                {!isAnon && photo.previewUrl && (
                  <span className="relative inline-block">
                    <img
                      src={photo.previewUrl}
                      alt="Podgląd zdjęcia"
                      className="h-20 w-20 rounded-[10px] border border-input-line object-cover"
                    />
                    <button
                      type="button"
                      onClick={photo.clear}
                      aria-label="Usuń zdjęcie"
                      className="absolute -right-2 -top-2 grid h-6 w-6 place-items-center rounded-full bg-[#14532d] text-xs font-bold text-white hover:bg-accent-deep dark:bg-accent"
                    >
                      ×
                    </button>
                  </span>
                )}
                {!isAnon && photo.error && (
                  <p className="text-sm text-red-600">{photo.error}</p>
                )}
                <div className="flex items-end gap-3">
                {isAnon ? (
                  <input
                    type="hidden"
                    name="conversation_id"
                    value={selectedItem.conversationId}
                  />
                ) : isChild ? (
                  <input
                    type="hidden"
                    name="conversation_id"
                    value={selectedItem.conversationId}
                  />
                ) : isDm ? (
                  <input
                    type="hidden"
                    name="recipient_id"
                    value={selectedItem.peerId}
                  />
                ) : isZrutka ? (
                  <input
                    type="hidden"
                    name="zrutka_id"
                    value={selectedItem.zrutkaId}
                  />
                ) : isGroup ? (
                  <input
                    type="hidden"
                    name="group_chat_id"
                    value={selectedItem.groupId}
                  />
                ) : (
                  <>
                    <input
                      type="hidden"
                      name="lottery_type"
                      value={selectedItem.lotteryType}
                    />
                    <input
                      type="hidden"
                      name="drawer_id"
                      value={selectedItem.drawerId}
                    />
                    <input
                      type="hidden"
                      name="drawee_id"
                      value={selectedItem.draweeId}
                    />
                  </>
                )}
                <input
                  type="hidden"
                  name="reply_to_id"
                  value={replyTo?.id ?? ""}
                />
                {!isAnon && (
                  <input
                    ref={photo.inputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => photo.pick(e.target.files?.[0] ?? null)}
                  />
                )}
                <textarea
                  ref={composerRef}
                  name="text"
                  value={value}
                  onChange={(e) => {
                    setValue(e.target.value);
                    if (selectedKey) {
                      const hadDraft =
                        loadDraft(me, selectedKey).trim() !== "";
                      const hasDraft = e.target.value.trim() !== "";
                      if (hadDraft !== hasDraft) setDraftVersion((v) => v + 1);
                      saveDraft(me, selectedKey, e.target.value);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing &&
                      e.keyCode !== 229
                    ) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  rows={1}
                  maxLength={500}
                  placeholder="Napisz wiadomość…"
                  autoComplete="off"
                  className="max-h-[120px] min-h-11 min-w-0 flex-1 resize-none overflow-y-auto rounded-xl border border-[var(--chat-composer-line)] bg-surface px-[18px] py-2.5 text-base leading-6 text-ink placeholder:text-[var(--chat-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532d]"
                />
                {!isAnon && (
                  <button
                    type="button"
                    onClick={() => photo.inputRef.current?.click()}
                    aria-label="Dodaj zdjęcie"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[var(--chat-composer-line)] bg-surface text-ink hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532d]"
                  >
                    <ImageIcon />
                  </button>
                )}
                <button
                  type="submit"
                  disabled={pending || (!value.trim() && !photo.hasPhoto)}
                  aria-label="Wyślij wiadomość"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#14532d] text-white hover:bg-accent-deep disabled:bg-sage-150 disabled:text-accent-deep disabled:hover:bg-sage-150 dark:bg-accent dark:hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532d]"
                >
                  <SendIcon />
                </button>
                </div>
              </form>
                )}
            </>
          ) : (
            <div className="relative my-4 grid min-h-0 flex-1 place-items-center rounded-[14px] bg-mist md:my-0">
              <div className="flex flex-col items-center gap-3 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-sage-150 text-accent">
                  <ChatBubbleIcon />
                </span>
                <p className="max-w-[220px] text-sm leading-[1.45] text-muted">
                  Wybierz czat, aby rozpocząć rozmowę.
                </p>
              </div>
            </div>
          )}
        </div>
        )}
      </div>

      {sendError && <p className="mt-2 text-sm text-red-600">{sendError}</p>}

      {!isDesktop && (
        <BottomSheet
          open={pickerOpen}
          onClose={() => window.history.back()}
          title={
            pickerMode === "anon"
              ? "Anonimowy czat"
              : pickerMode === "group"
                ? "Nowa grupa"
                : "Nowy czat"
          }
          closeOnBackdrop
        >
          <div className="mb-1">
            <PickerModeToggle />
          </div>
          {pickerMode === "group" ? (
            renderGroupCreateSection()
          ) : (
            <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
              {others.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => pickParticipant(p)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink hover:bg-mist"
                >
                  <Avatar
                      name={p.fullName}
                      src={p.avatarUrl}
                      size={32}
                      online={onlineSet.has(p.id)}
                    />
                  <span className="truncate">{p.fullName}</span>
                </button>
              ))}
              {others.length === 0 && (
                <p className="px-3 py-2 text-sm text-faint">
                  Brak innych uczestników.
                </p>
              )}
              {renderKidsSection()}
            </div>
          )}
          <button
            type="button"
            onClick={() => window.history.back()}
            className="mt-2 w-full rounded-xl px-4 py-2 text-sm font-medium text-muted hover:bg-mist"
          >
            Anuluj
          </button>
        </BottomSheet>
      )}
      {isDesktop && (
        <Presence
          open={pickerOpen}
          className="fixed inset-0 z-50 flex items-end justify-center"
          onClick={() => setPickerOpen(false)}
          backdrop
          sheetClassName="relative w-full max-w-md"
          sheetOnClick={(e) => e.stopPropagation()}
        >
          <div className="rounded-t-2xl bg-surface p-3 shadow-lg">
            <p className="mb-1 px-1 text-sm font-semibold text-ink">
              {pickerMode === "anon"
                ? "Anonimowy czat"
                : pickerMode === "group"
                  ? "Nowa grupa"
                  : "Nowy czat"}
            </p>
            <div className="mb-1">
              <PickerModeToggle />
            </div>
            {pickerMode === "group" ? (
              renderGroupCreateSection()
            ) : (
              <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
                {others.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => pickParticipant(p)}
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink hover:bg-mist"
                  >
                    <Avatar
                      name={p.fullName}
                      src={p.avatarUrl}
                      size={32}
                      online={onlineSet.has(p.id)}
                    />
                    <span className="truncate">{p.fullName}</span>
                  </button>
                ))}
                {others.length === 0 && (
                  <p className="px-3 py-2 text-sm text-faint">
                    Brak innych uczestników.
                  </p>
                )}
                {renderKidsSection()}
              </div>
            )}
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="mt-2 w-full rounded-xl px-4 py-2 text-sm font-medium text-muted hover:bg-mist"
            >
              Anuluj
            </button>
          </div>
        </Presence>
      )}
      {isGroup && selectedItem && membersPanelOpen && (
        <Presence
          open
          className="fixed inset-0 z-50 flex items-end justify-center"
          onClick={() => setMembersPanelOpen(false)}
          backdrop
          sheetClassName="relative w-full max-w-md"
          sheetOnClick={(e) => e.stopPropagation()}
        >
          <div className="max-h-[80vh] overflow-y-auto rounded-t-2xl bg-surface p-3 shadow-lg">
            <p className="mb-2 px-1 text-sm font-semibold text-ink">
              Członkowie ({selectedItem.memberIds.length})
            </p>
            <div className="flex flex-col gap-1">
              {selectedItem.memberIds.map((id) => {
                const isCreator = selectedItem.creatorId === id;
                return (
                  <div
                    key={id}
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2"
                  >
                    <Avatar
                      name={nameById.get(id) ?? id}
                      src={null}
                      size={32}
                      online={onlineSet.has(id)}
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                      {nameById.get(id) ?? id}
                      {id === me && (
                        <span className="ml-1 text-xs text-faint">(Ty)</span>
                      )}
                      {isCreator && (
                        <span className="ml-1 text-xs text-faint">
                          (twórca)
                        </span>
                      )}
                    </span>
                    {selectedItem.creatorId === me && !isCreator && (
                      <button
                        type="button"
                        onClick={() => removeFromGroup(selectedItem.groupId, id)}
                        aria-label={`Usuń ${nameById.get(id) ?? id} z grupy`}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-danger hover:bg-danger-soft"
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {selectedItem.creatorId === me && (
              <div className="mt-3 border-t border-line pt-2">
                <button
                  type="button"
                  onClick={() => setGroupAddOpen((o) => !o)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink hover:bg-mist"
                >
                  <span className="flex items-center gap-2">
                    <UsersIcon />
                    Dodaj osoby
                  </span>
                  <span className="text-muted">{groupAddOpen ? "−" : "+"}</span>
                </button>
                {groupAddOpen && (
                  <div className="mt-1 flex flex-col gap-1">
                    {others
                      .filter((p) => !selectedItem.memberIds.includes(p.id))
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleGroupAddPick(p.id)}
                          aria-pressed={groupAddSelected.has(p.id)}
                          className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink hover:bg-mist"
                        >
                          <Avatar
                            name={p.fullName}
                            src={p.avatarUrl}
                            size={32}
                            online={onlineSet.has(p.id)}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {p.fullName}
                          </span>
                          <span
                            className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border text-xs font-bold ${
                              groupAddSelected.has(p.id)
                                ? "border-[#14532d] bg-[#14532d] text-white dark:bg-accent"
                                : "border-input-line text-transparent"
                            }`}
                            aria-hidden
                          >
                            ✓
                          </span>
                        </button>
                      ))}
                    {others.every((p) =>
                      selectedItem.memberIds.includes(p.id)
                    ) && (
                      <p className="px-3 py-2 text-sm text-faint">
                        Wszyscy uczestnicy są już w grupie.
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => addSelectedToGroup(selectedItem.groupId)}
                      disabled={groupAddSelected.size === 0}
                      className="mt-1 w-full rounded-xl bg-[#14532d] px-4 py-2 text-sm font-semibold text-white hover:bg-accent-deep disabled:bg-sage-150 disabled:text-accent-deep dark:bg-accent"
                    >
                      Dodaj ({groupAddSelected.size})
                    </button>
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => leaveGroup(selectedItem.groupId)}
              className="mt-3 w-full rounded-xl border border-danger px-4 py-2.5 text-sm font-semibold text-danger hover:bg-danger-soft"
            >
              {selectedItem.creatorId === me
                ? "Odejdź i usuń grupę"
                : "Odejdź z grupy"}
            </button>
          </div>
        </Presence>
      )}
      <ConfirmDialog state={topConfirm} onClose={() => setTopConfirm(null)} />
      <ChatContextMenu
        state={ctxMenu}
        onSelect={handleCtxAction}
        onClose={() => setCtxMenu(null)}
      />
      {copyToast && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 z-[80] -translate-x-1/2 rounded-full bg-ink px-3.5 py-1.5 text-sm font-medium text-surface shadow-lg">
          Skopiowano
        </div>
      )}
    </div>
  );
  },
);
