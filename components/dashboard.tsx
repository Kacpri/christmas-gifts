"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { CSSProperties } from "react";
import {
  memo,
  useCallback,
  useEffect,
  useActionState,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";

import { toggleGiftReady } from "@/app/actions";
import { Avatar } from "@/components/avatar";
import {
  BottomSheet,
  useVisualViewportPadding,
} from "@/components/bottom-sheet";
import type {
  AnonDmThread,
  ChatsPanelHandle,
  ChildChatThread,
  ChildPickerItem,
  DmParticipant,
  DmThread,
  GroupChatThread,
  Thread,
  ZrutkaChatThread,
} from "@/components/chats-panel";
import type { ChildrenData } from "@/components/children-panel";
import { Countdown } from "@/components/countdown";
import { ErrorReportForm } from "@/components/error-report-form";
import type { ChatMessage } from "@/components/message-bubble";
import { LogoutButton } from "@/components/logout-button";
import { Menu, MenuItem } from "@/components/menu";
import { LotteryReveal } from "@/components/lottery-reveal";
import { ThemeToggle } from "@/components/theme-toggle";
import { NameForm } from "@/components/name-form";
import { NotificationToggle } from "@/components/notification-toggle";
import { DishForm, type Dish } from "@/components/dish-form";
import type { PlaylistPanelData } from "@/components/playlist-panel";
import { ReadySection } from "@/components/ready-section";
import { WishForm, type Wish } from "@/components/wish-form";
import {
  effectiveListBudget,
  effectiveThemeBudget,
} from "@/lib/budget";
import { declineName, possessive } from "@/lib/declension";
import { formatPrice, participationVerb, plural } from "@/lib/format";
import { useMediaQuery } from "@/lib/use-media-query";
import dynamic from "next/dynamic";

// ciężkie panele ładowane leniwie (next/dynamic, SSR) — mniejszy initial JS,
// równoległe ładowanie chunków
const ChatsPanel = dynamic(
  () => import("@/components/chats-panel").then((m) => m.ChatsPanel)
);
const ChildrenPanel = dynamic(
  () => import("@/components/children-panel").then((m) => m.ChildrenPanel)
);
const GroupChatSection = dynamic(
  () =>
    import("@/components/group-chat-section").then((m) => m.GroupChatSection)
);
const OrganizerPanel = dynamic(
  () => import("@/components/organizer-panel").then((m) => m.OrganizerPanel)
);
const PlaylistPanel = dynamic(
  () => import("@/components/playlist-panel").then((m) => m.PlaylistPanel)
);

// panele memoizowane: re-render Dashboardu (scroll, drag, wysokości)
// nie przebudowuje treści paneli, gdy ich propsy się nie zmieniły
const MemoChatsPanel = memo(ChatsPanel);
const MemoChildrenPanel = memo(ChildrenPanel);
const MemoDishForm = memo(DishForm);
const MemoGroupChatSection = memo(GroupChatSection);
const MemoNameForm = memo(NameForm);
const MemoOrganizerPanel = memo(OrganizerPanel);
const MemoPlaylistPanel = memo(PlaylistPanel);
const MemoReadySection = memo(ReadySection);
const MemoWishForm = memo(WishForm);
const MemoGiftsBody = memo(GiftsBody);

export type PanelId =
  | "profile"
  | "gifts"
  | "group-chat"
  | "wishes"
  | "potrawy"
  | "playlista"
  | "children"
  | "ready"
  | "organizer";

const ALL_PANELS: PanelId[] = [
  "profile",
  "ready",
  "gifts",
  "group-chat",
  "wishes",
  "potrawy",
  "playlista",
  "children",
  "organizer",
];

type Layout = {
  order: PanelId[];
};

const DEFAULT_LAYOUT: Layout = {
  order: [
    "profile",
    "ready",
    "gifts",
    "wishes",
    "potrawy",
    "playlista",
    "children",
    "group-chat",
    "organizer",
  ],
};

const STORAGE_KEY = "dashboard-v1";

type SavedLayout = {
  left?: string[];
  right?: string[];
  wide?: string[];
  order?: string[];
  collapsed: Record<string, boolean>;
  view?: "1col" | "2col";
};

export type GiftsData =
  | {
      kind: "done";
      listGift: { person: string; avatarUrl: string | null; wishes: Wish[] };
      themeGift: { person: string; avatarUrl: string | null; theme: string };
      giftReady: boolean;
    }
  | { kind: "late" }
  | { kind: "waiting"; count: number };

function loadLayout(): SavedLayout | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedLayout;
    if (
      !Array.isArray(parsed.left) &&
      !Array.isArray(parsed.right) &&
      !Array.isArray(parsed.wide) &&
      !Array.isArray(parsed.order)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function normalizeLayout(saved: SavedLayout | null): Layout {
  const valid = new Set<string>(ALL_PANELS);
  const pick = (arr: string[] | undefined) =>
    (arr ?? []).filter((id) => valid.has(id)) as PanelId[];

  let order: PanelId[];

  if (Array.isArray(saved?.order)) {
    order = pick(saved.order);
  } else {
    const left = pick(saved?.left);
    const right = pick(saved?.right);
    const wideOld = pick(saved?.wide);
    const interleaved: PanelId[] = [];
    const maxLen = Math.max(left.length, right.length);
    for (let i = 0; i < maxLen; i++) {
      if (right[i]) interleaved.push(right[i]);
      if (left[i]) interleaved.push(left[i]);
    }
    order = [...interleaved, ...wideOld];
  }

  const seen = new Set<string>();
  const dedup = (arr: PanelId[]) =>
    arr.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
  order = dedup(order);
  for (const id of ALL_PANELS) {
    if (!seen.has(id)) {
      order.push(id);
      seen.add(id);
    }
  }
  return { order };
}

const LAYOUT_GAP = 20;

type PanelLayout = {
  pos: Map<PanelId, { top: number; left: number }>;
  colW: number;
  totalH: number;
};

function computeLayout(
  order: PanelId[],
  heights: Record<string, number>,
  containerW: number,
  numCols: number
): PanelLayout {
  const pos = new Map<PanelId, { top: number; left: number }>();
  if (numCols <= 1) {
    let top = 0;
    for (const id of order) {
      const h = heights[id] ?? 0;
      pos.set(id, { top, left: 0 });
      top += h + LAYOUT_GAP;
    }
    return { pos, colW: containerW, totalH: Math.max(0, top - LAYOUT_GAP) };
  }
  const colW = Math.max(0, (containerW - LAYOUT_GAP) / 2);
  let leftH = 0;
  let rightH = 0;
  for (const id of order) {
    const h = heights[id] ?? 0;
    if (leftH <= rightH) {
      pos.set(id, { top: leftH, left: 0 });
      leftH += h + LAYOUT_GAP;
    } else {
      pos.set(id, { top: rightH, left: colW + LAYOUT_GAP });
      rightH += h + LAYOUT_GAP;
    }
  }
  const totalH = Math.max(0, Math.max(leftH, rightH) - LAYOUT_GAP);
  return { pos, colW, totalH };
}

function GripIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <circle cx="5" cy="3" r="1.5" />
      <circle cx="11" cy="3" r="1.5" />
      <circle cx="5" cy="8" r="1.5" />
      <circle cx="11" cy="8" r="1.5" />
      <circle cx="5" cy="13" r="1.5" />
      <circle cx="11" cy="13" r="1.5" />
    </svg>
  );
}

function SlidersIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M2 4.5h6.5" />
      <path d="M12.5 4.5H14" />
      <path d="M2 11.5h1.5" />
      <path d="M7.5 11.5H14" />
      <circle cx="10.5" cy="4.5" r="2" />
      <circle cx="5.5" cy="11.5" r="2" />
    </svg>
  );
}

function TwoColIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden
    >
      <rect x="2" y="2" width="5" height="12" rx="1" />
      <rect x="9" y="2" width="5" height="12" rx="1" />
    </svg>
  );
}

function OneColIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden
    >
      <rect x="2" y="2" width="12" height="12" rx="1" />
    </svg>
  );
}

function ReportIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="8" cy="8" r="6.5" />
      <path d="M8 4.5v4" />
      <path d="M8 11.5h.01" />
    </svg>
  );
}

function MenuIcon({ open }: { open: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden
    >
      <path
        d="M2 4h12"
        className={`[transform-origin:8px_4px] transition-transform duration-200 motion-reduce:transition-none ${
          open ? "translate-y-1 rotate-45" : ""
        }`}
      />
      <path
        d="M2 8h12"
        className={`transition-opacity duration-200 motion-reduce:transition-none ${
          open ? "opacity-0" : ""
        }`}
      />
      <path
        d="M2 12h12"
        className={`[transform-origin:8px_12px] transition-transform duration-200 motion-reduce:transition-none ${
          open ? "-translate-y-1 -rotate-45" : ""
        }`}
      />
    </svg>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M9 6h11" />
      <path d="M9 12h11" />
      <path d="M9 18h11" />
      <path d="M4 6h.01" />
      <path d="M4 12h.01" />
      <path d="M4 18h.01" />
    </svg>
  );
}

function TagIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
      <path d="M7.5 7.5h.01" />
    </svg>
  );
}

function ExternalLinkIcon() {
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
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function GiftIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M12 8v13" />
      <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
      <path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5" />
    </svg>
  );
}

function GiftCheckIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M12 8v13" />
      <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
      <path d="m9 19 2 2 4-4" />
    </svg>
  );
}

function GiftSpinnerIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      className="animate-spin"
      aria-hidden
    >
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}

function PanelIconSvg({ children }: { children: ReactNode }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

function ProfileIcon() {
  return (
    <PanelIconSvg>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </PanelIconSvg>
  );
}

function ReadyIcon() {
  return (
    <PanelIconSvg>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <path d="m9 11 3 3L22 4" />
    </PanelIconSvg>
  );
}

function GiftsIcon() {
  return (
    <PanelIconSvg>
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M12 8v13" />
      <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
      <path d="M7.5 8a2.5 2.5 0 0 1 0-5C9.5 3 12 5 12 8c0-3 2.5-5 4.5-5a2.5 2.5 0 0 1 0 5" />
    </PanelIconSvg>
  );
}

function ChatsIcon() {
  return (
    <PanelIconSvg>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </PanelIconSvg>
  );
}

function GroupChatIcon() {
  return (
    <PanelIconSvg>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </PanelIconSvg>
  );
}

function WishesIcon() {
  return (
    <PanelIconSvg>
      <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
    </PanelIconSvg>
  );
}

function PotrawyIcon() {
  return (
    <PanelIconSvg>
      <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" />
      <path d="M7 2v20" />
      <path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7" />
    </PanelIconSvg>
  );
}

function OrganizerIcon() {
  return (
    <PanelIconSvg>
      <line x1="4" x2="4" y1="21" y2="14" />
      <line x1="4" x2="4" y1="10" y2="3" />
      <line x1="12" x2="12" y1="21" y2="12" />
      <line x1="12" x2="12" y1="8" y2="3" />
      <line x1="20" x2="20" y1="21" y2="16" />
      <line x1="20" x2="20" y1="12" y2="3" />
      <line x1="2" x2="6" y1="14" y2="14" />
      <line x1="10" x2="14" y1="8" y2="8" />
      <line x1="18" x2="22" y1="16" y2="16" />
    </PanelIconSvg>
  );
}

function ChildrenIcon() {
  return (
    <PanelIconSvg>
      <path d="M9 12h.01" />
      <path d="M15 12h.01" />
      <path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5" />
      <path d="M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1" />
    </PanelIconSvg>
  );
}

function PlaylistIcon() {
  return (
    <PanelIconSvg>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </PanelIconSvg>
  );
}

const PANEL_ICONS: Record<PanelId, ReactNode> = {
  profile: <ProfileIcon />,
  ready: <ReadyIcon />,
  gifts: <GiftsIcon />,
  "group-chat": <GroupChatIcon />,
  wishes: <WishesIcon />,
  potrawy: <PotrawyIcon />,
  playlista: <PlaylistIcon />,
  children: <ChildrenIcon />,
  organizer: <OrganizerIcon />,
};

function PanelCard({
  id,
  title,
  titleIcon,
  titleBadge,
  badge,
  subtitle,
  headerRight,
  noCollapse,
  compact,
  collapsed,
  onToggle,
  editMode,
  isHole,
  enterDelay,
  dndTransform,
  reducedMotion,
  onHeightChange,
  onAnimState,
  children,
}: {
  id: PanelId;
  title: string;
  titleIcon?: ReactNode;
  titleBadge?: ReactNode;
  badge: number;
  subtitle?: string;
  headerRight?: ReactNode;
  noCollapse?: boolean;
  compact?: boolean;
  collapsed: boolean;
  onToggle: () => void;
  editMode: boolean;
  isHole: boolean;
  enterDelay?: number;
  dndTransform: boolean;
  reducedMotion: boolean;
  onHeightChange?: (id: string, h: number) => void;
  onAnimState?: (id: string, animating: boolean) => void;
  children: ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id, disabled: !editMode });

  const sectionRef = useRef<HTMLElement | null>(null);
  const animWrapRef = useRef<HTMLDivElement | null>(null);
  const animRafRef = useRef(0);
  const prevCollapsedRef = useRef(collapsed);
  const [displayCollapsed, setDisplayCollapsed] = useState(collapsed);
  const [animH, setAnimH] = useState<number | null>(null);

  useEffect(() => {
    const prev = prevCollapsedRef.current;
    prevCollapsedRef.current = collapsed;
    if (prev === collapsed) return;
    const wrap = animWrapRef.current;
    if (!wrap) {
      setDisplayCollapsed(collapsed);
      return;
    }
    if (reducedMotion) {
      setAnimH(null);
      setDisplayCollapsed(collapsed);
      return;
    }
    cancelAnimationFrame(animRafRef.current);
    const from = wrap.getBoundingClientRect().height;
    const to = collapsed ? 0 : wrap.scrollHeight;
    if (from === to) {
      setAnimH(null);
      setDisplayCollapsed(collapsed);
      return;
    }
    onAnimState?.(id, true);
    const start = performance.now();
    const DURATION = 200;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION);
      const e = 1 - Math.pow(1 - t, 3);
      setAnimH(from + (to - from) * e);
      if (t < 1) {
        animRafRef.current = requestAnimationFrame(tick);
      } else {
        setAnimH(null);
        setDisplayCollapsed(collapsed);
        onAnimState?.(id, false);
      }
    };
    animRafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animRafRef.current);
  }, [collapsed, id, onAnimState, reducedMotion]);

  useLayoutEffect(() => {
    const el = sectionRef.current;
    if (el && onHeightChange) {
      onHeightChange(id, Math.round(el.getBoundingClientRect().height));
    }
  }, [animH, displayCollapsed, id, onHeightChange]);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(animRafRef.current);
      onAnimState?.(id, false);
    };
  }, [id, onAnimState]);

  return (
    <section
      id={`panel-${id}`}
      ref={(el) => {
        setNodeRef(el);
        sectionRef.current = el;
      }}
      style={{
        ...(dndTransform
          ? { transform: CSS.Transform.toString(transform), transition }
          : {}),
        ...(enterDelay != null ? { animationDelay: `${enterDelay}ms` } : {}),
      }}
      className={`scroll-mt-[52px] rounded-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.18)] md:scroll-mt-[61px] ${
        compact ? "px-5 py-3.5" : "p-5"
      } ${
        isHole
          ? "border-dashed border-amber-400 bg-amber-50/60 opacity-60"
           : `border-line bg-surface ${editMode ? "ring-2 ring-amber-300" : ""}`
        } ${enterDelay != null ? "panel-enter" : ""}`}
    >
      <div className="flex items-center gap-2">
        {editMode && !isHole && (
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`Przeciągnij: ${title}`}
            className="cursor-grab touch-none rounded p-1.5 text-muted active:cursor-grabbing"
          >
            <GripIcon />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {titleIcon && (
              <span aria-hidden className="shrink-0 text-[#c0392b] dark:text-cream">
                {titleIcon}
              </span>
            )}
            <h2
              className={`${compact ? "text-[22px]" : "text-[26px]"} text-accent dark:text-[#7cc99a]`}
            >
              {title}
            </h2>
            {titleBadge}
          </div>
          {subtitle && (
            <p className="mt-0.5 text-sm text-muted">{subtitle}</p>
          )}
        </div>
        {headerRight !== undefined ? (
          headerRight
        ) : (
          <>
            {badge > 0 && (
              <span
                key={badge}
                aria-label={`${badge} ${plural(badge, [
                  "nieprzeczytana wiadomość",
                  "nieprzeczytane wiadomości",
                  "nieprzeczytanych wiadomości",
                ])}`}
                className="badge-pop inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#14532d] px-1.5 text-xs font-bold text-white dark:bg-accent"
              >
                {badge}
              </span>
            )}
            {!noCollapse && (
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={!collapsed}
                aria-label={collapsed ? `Rozwiń sekcję ${title}` : `Zwiń sekcję ${title}`}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-mist hover:text-ink"
              >
                <ChevronIcon
                  className={`${collapsed ? "rotate-0" : "rotate-180"} transition-transform duration-200 ease-out motion-reduce:transition-none`}
                />
              </button>
            )}
          </>
        )}
      </div>
      {children ? (
        <div
          ref={animWrapRef}
          style={{
            height:
              animH != null ? `${animH}px` : displayCollapsed ? "0px" : undefined,
            overflow: animH != null || displayCollapsed ? "hidden" : "visible",
            visibility:
              displayCollapsed && animH == null ? "hidden" : undefined,
          }}
        >
          <div className="mt-3">{children}</div>
        </div>
      ) : null}
    </section>
  );
}

function ChipButton({
  id,
  title,
  unread,
  active,
  iconOnly = false,
  onClick,
}: {
  id: PanelId;
  title: string;
  unread: number;
  active: boolean;
  iconOnly?: boolean;
  onClick: () => void;
}) {
  const compact = iconOnly && !active;
  return (
    <button
      type="button"
      data-chip={id}
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      aria-label={compact ? title : undefined}
      className={`relative flex shrink-0 items-center gap-1.5 rounded-full border text-sm font-semibold transition-colors duration-200 ${
        compact
          ? "h-9 w-9 justify-center border-cream/55 bg-white/10 text-cream hover:bg-white/20"
          : `px-3.5 py-1.5 ${
              active
                ? "border-cream bg-cream text-[#0d4024]"
                : "border-cream/55 bg-white/10 text-cream hover:bg-white/20"
            }`
      }`}
    >
      <span aria-hidden className="shrink-0">
        {PANEL_ICONS[id]}
      </span>
      {!compact && title}
      {unread > 0 && (
        <span
          key={unread}
          aria-label={`${unread} ${plural(unread, [
            "nieprzeczytana wiadomość",
            "nieprzeczytane wiadomości",
            "nieprzeczytanych wiadomości",
          ])}`}
          className={`badge-pop inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-xs font-bold transition-colors duration-200 ${
            compact
              ? "absolute -right-1 -top-1 bg-cream text-[#0d4024]"
              : active
                ? "bg-[#0d4024] text-cream"
                : "bg-cream text-[#0d4024]"
          }`}
        >
          {unread}
        </span>
      )}
    </button>
  );
}

function SortableChip({
  id,
  title,
  unread,
  active,
  onClick,
}: {
  id: PanelId;
  title: string;
  unread: number;
  active: boolean;
  onClick: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: `chip-${id}` });
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-chip={id}
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      {...attributes}
      {...listeners}
      className={`flex shrink-0 cursor-grab touch-none items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors duration-200 active:cursor-grabbing ${
        active
          ? "border-cream bg-cream text-[#0d4024]"
          : "border-cream/55 bg-white/10 text-cream hover:bg-white/20"
       } ${isDragging ? "opacity-40" : ""}`}
    >
      <span aria-hidden className="shrink-0">
        {PANEL_ICONS[id]}
      </span>
      {title}
      {unread > 0 && (
        <span
          key={unread}
          aria-label={`${unread} ${plural(unread, [
            "nieprzeczytana wiadomość",
            "nieprzeczytane wiadomości",
            "nieprzeczytanych wiadomości",
          ])}`}
          className={`badge-pop inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-xs font-bold transition-colors duration-200 ${
            active ? "bg-[#0d4024] text-cream" : "bg-cream text-[#0d4024]"
          }`}
        >
          {unread}
        </span>
      )}
    </button>
  );
}

function GiftsBody({
  gifts,
  listBudget,
  themeBudget,
}: {
  gifts: GiftsData;
  listBudget: number;
  themeBudget: number;
}) {
  const [giftState, giftAction, giftPending] = useActionState(
    toggleGiftReady,
    { ok: false }
  );
  if (gifts.kind === "late") {
    return (
      <div className="rounded-[10px] border border-dashed border-line bg-mist p-4 text-sm text-muted">
        Losowanie już się odbyło. Dołączyłeś po jego rozpoczęciu.
      </div>
    );
  }
  if (gifts.kind === "waiting") {
    return (
      <div className="rounded-[10px] border border-dashed border-honey-200 bg-honey-50 p-4 text-sm text-muted">
        Czekamy na losowanie. W grze {participationVerb(gifts.count)} udział{" "}
        <strong>{gifts.count}</strong>{" "}
        {plural(gifts.count, ["osoba", "osoby", "osób"])}.
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <article className="flex flex-col gap-2.5 rounded-[14px] bg-mist p-4">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="inline-flex h-[26px] items-center gap-1.5 rounded-full bg-sage-200 px-2.5 text-xs font-bold text-list-ink">
            <ListIcon />
            Z listy życzeń
          </span>
          <span className="ml-auto flex flex-col items-end">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#4a5c50] dark:text-muted">
              Budżet
            </span>
            <span className="text-base font-bold tabular-nums text-[#15251b] dark:text-ink">
              do {listBudget} zł
            </span>
          </span>
        </div>
        <p className="text-sm text-[#4a5c50] dark:text-muted">
          Kupujesz prezent dla
        </p>
        <p className="flex items-center gap-2.5 text-[28px] font-bold leading-tight text-[#0f3d24] dark:text-[#7cc99a]">
          <Avatar
            name={gifts.listGift.person}
            src={gifts.listGift.avatarUrl}
            size={36}
          />
          {declineName(gifts.listGift.person, "gen")}
        </p>
        <p className="text-sm text-[#4a5c50] dark:text-muted">
          Ułożone według {possessive(gifts.listGift.person)} preferencji, od
          najbardziej wymarzonego.
        </p>
        {gifts.listGift.wishes.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {gifts.listGift.wishes.map((wish, index) => (
              <GiftWishRow key={wish.id} wish={wish} index={index} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[#4a5c50] dark:text-muted">
            Ta osoba nie dodała jeszcze życzeń.
          </p>
        )}
      </article>

      <article className="flex flex-col gap-2.5 rounded-[14px] bg-honey-50 p-4">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="inline-flex h-[26px] items-center gap-1.5 rounded-full bg-honey-200 px-2.5 text-xs font-bold text-honey-800">
            <TagIcon />
            Prezent tematyczny
          </span>
          <span className="ml-auto flex flex-col items-end">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5b5240] dark:text-honey-800">
              Budżet
            </span>
            <span className="text-base font-bold tabular-nums text-[#15251b] dark:text-ink">
              do {themeBudget} zł
            </span>
          </span>
        </div>
        <p className="text-sm text-[#4a5c50] dark:text-muted">
          Kupujesz prezent dla
        </p>
        <p className="flex items-center gap-2.5 text-[28px] font-bold leading-tight text-[#0f3d24] dark:text-[#7cc99a]">
          <Avatar
            name={gifts.themeGift.person}
            src={gifts.themeGift.avatarUrl}
            size={36}
          />
          {declineName(gifts.themeGift.person, "gen")}
        </p>
        <div className="rounded-[10px] bg-surface px-4 py-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5b5240] dark:text-honey-800">
            Temat
          </p>
          <p className="mt-1.5 text-[26px] font-bold leading-snug text-[#0f3d24] dark:text-[#7cc99a]">
            {capitalizeFirst(gifts.themeGift.theme)}
          </p>
          <p className="mt-2 text-sm text-[#4a5c50] dark:text-muted">
            Wybierz prezent związany z tym tematem. Pomysł zostawiamy Tobie.
          </p>
        </div>
      </article>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData();
          fd.set("gift_ready", String(!gifts.giftReady));
          giftAction(fd);
        }}
      >
        <button
          type="submit"
          disabled={giftPending}
          className={`inline-flex w-fit items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60 ${
            gifts.giftReady
              ? "bg-accent text-white hover:bg-accent/90"
              : "border border-accent bg-surface text-accent hover:bg-mist"
          }`}
        >
          {giftPending ? (
            <GiftSpinnerIcon />
          ) : gifts.giftReady ? (
            <GiftCheckIcon />
          ) : (
            <GiftIcon />
          )}
          {gifts.giftReady
            ? "Prezent gotowy — kliknij, aby odznaczyć"
            : "Oznacz prezent jako gotowy"}
        </button>
        {!giftState.ok && giftState.error && (
          <p className="mt-2 text-sm text-red-600">{giftState.error}</p>
        )}
      </form>

      <p className="flex items-center gap-2 text-sm text-[#4a5c50] dark:text-muted">
        <LockIcon />
        Tylko Ty widzisz, komu kupujesz prezent.
      </p>
    </div>
  );
}

function wishNumberStyle(index: number): CSSProperties {
  const t = Math.min(Math.max(index / 4, 0), 1);
  const g = (1 - t) * 100;
  return {
    backgroundColor: `color-mix(in srgb, var(--color-accent) ${g}%, var(--color-mist))`,
    color:
      g > 50
        ? "#ffffff"
        : `color-mix(in srgb, var(--color-accent-deep) ${g * 2}%, var(--color-muted))`,
  };
}

function GiftWishRow({ wish, index }: { wish: Wish; index: number }) {
  const cardClass =
    "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 rounded-[14px] bg-surface p-3";
  const inner = (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-start gap-2">
          <span
            style={wishNumberStyle(index)}
            className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
          >
            {index + 1}
          </span>
          <span className="min-w-0 text-[15px] font-semibold leading-snug text-ink">
            {wish.text}
          </span>
        </div>
        {wish.link && (
          <div className="pl-7">
            <span className="inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-[#4a5c50] dark:text-muted">
              Zobacz w sklepie
              <ExternalLinkIcon />
            </span>
          </div>
        )}
      </div>
      {wish.price != null ? (
        <span className="whitespace-nowrap text-[15px] font-medium tabular-nums text-[#15251b] dark:text-ink">
          {formatPrice(wish.price)}
        </span>
      ) : (
        <span className="inline-flex w-fit items-center rounded-full bg-mist px-2 py-0.5 text-xs font-medium text-muted">
          Cena nieznana
        </span>
      )}
    </>
  );
  if (wish.link) {
    return (
      <li>
        <a
          href={wish.link}
          target="_blank"
          rel="noopener noreferrer"
          className={`${cardClass} transition-colors hover:bg-[#f3f8f4] dark:hover:bg-sage-150 focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-[#1d6b3d] focus-visible:outline-offset-2`}
        >
          {inner}
        </a>
      </li>
    );
  }
  return (
    <li>
      <div className={cardClass}>{inner}</div>
    </li>
  );
}

function capitalizeFirst(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function ReadyDoneBadge() {
  return (
    <span className="inline-flex h-[26px] items-center gap-1.5 rounded-full bg-sage-200 px-2.5 text-xs font-bold text-list-ink">
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M20 6L9 17l-5-5" />
      </svg>
      Gotowe
    </span>
  );
}

function readyHeader(
  ready: {
    hasWish: boolean;
    hasTheme: boolean;
    isReady: boolean;
    lotteryDone: boolean;
    lateJoiner: boolean;
  },
  onMissingClick: () => void
): { subtitle: string; badge: ReactNode } {
  if (ready.lateJoiner) {
    return {
      subtitle: "Losowanie już się odbyło — gotowość nie jest wymagana.",
      badge: null,
    };
  }
  if (ready.lotteryDone) {
    return { subtitle: "Losowanie już się odbyło.", badge: null };
  }
  if (ready.isReady) {
    return { subtitle: "Dodane: życzenia i temat prezentu", badge: <ReadyDoneBadge /> };
  }
  if (ready.hasWish && ready.hasTheme) {
    return {
      subtitle: "Wszystko uzupełnione — potwierdź gotowość.",
      badge: (
        <span className="inline-flex h-[26px] items-center rounded-full bg-honey-200 px-2.5 text-xs font-bold text-honey-800">
          Do potwierdzenia
        </span>
      ),
    };
  }
  const missing = [
    !ready.hasWish && "życzenia",
    !ready.hasTheme && "temat",
  ]
    .filter(Boolean)
    .join(" i ");
  return {
    subtitle: "Potwierdź gotowość, gdy uzupełnisz listę życzeń i temat.",
    badge: (
      <button
        type="button"
        onClick={onMissingClick}
        className="inline-flex h-[26px] items-center rounded-full bg-honey-200 px-2.5 text-xs font-bold text-honey-800 hover:opacity-80"
      >
        Brakuje: {missing}
      </button>
    ),
  };
}

function DashboardSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-5 pb-16 pt-4 md:pt-7">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="h-64 animate-pulse rounded-[18px] bg-sage-150/60" />
        <div className="h-80 animate-pulse rounded-[18px] bg-sage-150/60" />
        <div className="h-72 animate-pulse rounded-[18px] bg-sage-150/60" />
        <div className="h-96 animate-pulse rounded-[18px] bg-sage-150/60" />
      </div>
    </div>
  );
}

export function Dashboard({
  userName,
  profile,
  gifts,
  chats,
  groupChat,
  wishes,
  dishes,
  playlist,
  kids,
  party,
  ready,
  organizer,
}: {
  userName: string;
  profile: { fullName: string; avatarUrl: string | null; hasUpload: boolean };
  gifts: GiftsData;
  chats: {
    me: string;
    threads: Thread[];
    lotteryDone: boolean;
    lateJoiner: boolean;
    participants: DmParticipant[];
    dmThreads: DmThread[];
    anonThreads: AnonDmThread[];
    childThreads: ChildChatThread[];
    zrutkaThreads: ZrutkaChatThread[];
    groupChatThreads: GroupChatThread[];
    kids: ChildPickerItem[];
  };
  groupChat: { me: string; messages: ChatMessage[] };
  wishes: {
    wishes: Wish[];
    theme: string | null;
    themeLocked: boolean;
    themeLockReason: string | null;
  };
  dishes: Dish[];
  playlist: PlaylistPanelData;
  kids: ChildrenData;
  party: {
    startsAt: string | null;
    label: string;
    isOrganizer: boolean;
    listBudget: number | null;
    themeBudget: number | null;
    hiddenPanels: string[];
  };
  ready: {
    hasWish: boolean;
    hasTheme: boolean;
    isReady: boolean;
    lotteryDone: boolean;
    lateJoiner: boolean;
  };
  organizer: {
    participants: {
      id: string;
      full_name: string;
      is_ready: boolean;
      gift_ready: boolean;
      has_theme: boolean;
      wish_count: number;
      theme_text: string | null;
      avatar_url: string | null;
    }[];
    lateJoiners: { id: string; full_name: string; avatar_url: string | null }[];
    lotteryDone: boolean;
    startsAt: string | null;
    location: string | null;
    notes: string | null;
    label: string;
    listBudget: number | null;
    themeBudget: number | null;
    errorReports: {
      id: number;
      description: string;
      full_name: string;
      created_at: string;
      screenshot_url: string | null;
      avatar_url: string | null;
    }[];
  } | null;
}) {
  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({
    profile: true,
  });
  const [view, setView] = useState<"1col" | "2col">("2col");
  const [editMode, setEditMode] = useState(false);
  const [activeId, setActiveId] = useState<PanelId | null>(null);
  const [overId, setOverId] = useState<PanelId | null>(null);
  const [activeChip, setActiveChip] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [containerW, setContainerW] = useState(0);
  const [measured, setMeasured] = useState(false);
  const [animating, setAnimating] = useState<Record<string, boolean>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const chipDragRef = useRef<{
    x: number;
    sl: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const suppressChipClickRef = useRef(false);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const chatsPanelRef = useRef<ChatsPanelHandle>(null);
  const [chatUnread, setChatUnread] = useState(() =>
    chats.threads.reduce((sum, t) => sum + t.unread, 0)
  );
  const [groupUnread, setGroupUnread] = useState(0);
  const [openChildRequest, setOpenChildRequest] = useState<{
    childId: number;
  } | null>(null);
  const [wishCount, setWishCount] = useState(wishes.wishes.length);
  const [revealed, setRevealed] = useState(false);
  const [topBarHidden, setTopBarHidden] = useState(false);
  const [activePanel, setActivePanel] = useState<PanelId | null>(null);
  const lastScrollY = useRef(0);
  const chipNavLockUntil = useRef(0);
  const visibleIdsRef = useRef<PanelId[]>([]);
  const chipNavRef = useRef<HTMLElement>(null);
  const desktopChipNavRef = useRef<HTMLElement>(null);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const [chipFades, setChipFades] = useState({ left: false, right: false });
  const [entering, setEntering] = useState(false);
  const lastActivePanel = useRef<PanelId | null>(null);
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const chatBackSyncing = useRef(0);
  const chatEntryActive = useRef(false);

  useEffect(() => {
    const syncPop = (n = 1) => {
      chatBackSyncing.current += n;
      window.history.go(-n);
      window.setTimeout(() => {
        chatBackSyncing.current = Math.max(0, chatBackSyncing.current - n);
      }, 500);
    };
    if (isDesktop) {
      if (chatEntryActive.current) {
        chatEntryActive.current = false;
        const depth = chatsPanelRef.current?.level ?? 0;
        syncPop(depth + 1);
      }
      return;
    }
    if (chatOpen) {
      window.history.pushState({ chat: 1, level: 0 }, "");
      chatEntryActive.current = true;
    } else if (chatEntryActive.current) {
      chatEntryActive.current = false;
      const depth = chatsPanelRef.current?.level ?? 0;
      syncPop(depth + 1);
    }
  }, [chatOpen, isDesktop]);

  useEffect(() => {
    if (isDesktop) return;
    const onPop = () => {
      if (chatBackSyncing.current > 0) {
        chatBackSyncing.current -= 1;
        return;
      }
      if (!chatOpenRef.current) return;
      const panel = chatsPanelRef.current;
      if (panel && panel.goBack()) {
        return;
      }
      chatEntryActive.current = false;
      setChatOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [isDesktop]);

  useEffect(() => {
    try {
      if (localStorage.getItem("lottery-revealed-v1")) setRevealed(true);
    } catch {
      // localStorage niedostępny — ignoruj
    }
  }, []);

  const markRevealed = useCallback(() => {
    try {
      localStorage.setItem("lottery-revealed-v1", "1");
    } catch {
      // localStorage niedostępny — ignoruj
    }
    setRevealed(true);
  }, []);

  const handleHeightChange = useCallback((id: string, h: number) => {
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }));
  }, []);

  const handleAnimState = useCallback((id: string, on: boolean) => {
    setAnimating((prev) => {
      if (on) return { ...prev, [id]: true };
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const dishesFormAnim = useCallback(
    (on: boolean) => handleAnimState("form-dishes", on),
    [handleAnimState]
  );
  const wishesFormAnim = useCallback(
    (on: boolean) => handleAnimState("form-wishes", on),
    [handleAnimState]
  );
  const childrenFormAnim = useCallback(
    (on: boolean) => handleAnimState("form-children", on),
    [handleAnimState]
  );

  useEffect(() => {
    const saved = loadLayout();
    if (saved) {
      setLayout(normalizeLayout(saved));
      setCollapsed((prev) => ({ ...prev, ...(saved.collapsed ?? {}) }));
      if (saved.view === "2col" || saved.view === "1col") setView(saved.view);
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    setEntering(true);
    const t = window.setTimeout(() => setEntering(false), 1500);
    return () => window.clearTimeout(t);
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ order: layout.order, collapsed, view })
      );
    } catch {
      // localStorage niedostępny — ignoruj
    }
  }, [layout, collapsed, view, hydrated]);

  const handleUnreadChange = useCallback(
    (total: number) => setChatUnread(total),
    []
  );

  const handleGroupUnreadChange = useCallback(
    (total: number) => setGroupUnread(total),
    []
  );

  const handleOpenChildChat = useCallback((childId: number) => {
    setOpenChildRequest({ childId });
    setChatOpen(true);
  }, []);

  const handleOpenChildHandled = useCallback(
    () => setOpenChildRequest(null),
    []
  );

  useEffect(() => {
    if (!chatOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setChatOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chatOpen]);

  useEffect(() => {
    if (!chatOpen) return;
    const { body, documentElement } = document;
    const prevBody = body.style.overflow;
    const prevHtml = documentElement.style.overflow;
    body.style.overflow = "hidden";
    documentElement.style.overflow = "hidden";
    return () => {
      body.style.overflow = prevBody;
      documentElement.style.overflow = prevHtml;
    };
  }, [chatOpen]);

  const chatKbPadding = useVisualViewportPadding(chatOpen);

  const chatDebugRef = useRef<HTMLDivElement>(null);
  const [chatDebug, setChatDebug] = useState<string[]>([]);
  useLayoutEffect(() => {
    if (!chatOpen) {
      setChatDebug([]);
      return;
    }
    const measure = () => {
      const dialog = chatDebugRef.current;
      if (!dialog) return;
      const vv = window.visualViewport;
      const lines: string[] = [
        `dialog=${dialog.offsetHeight} kb=${chatKbPadding} innerH=${window.innerHeight} vvH=${vv ? Math.round(vv.height) : "?"} vvOffT=${vv ? Math.round(vv.offsetTop) : "?"}`,
      ];
      const kids = Array.from(dialog.children) as HTMLElement[];
      kids.forEach((k, i) => lines.push(`c${i}=${k.offsetHeight}`));
      if (kids.length === 0) {
        setChatDebug(lines);
        return;
      }
      let cur = kids.length > 1 ? kids[kids.length - 1] : kids[0];
      for (let depth = 2; depth <= 7; depth++) {
        const ck = Array.from(cur.children) as HTMLElement[];
        if (ck.length === 0) {
          lines.push(`L${depth}=-`);
          break;
        }
        lines.push(`L${depth}=${ck.map((k) => k.offsetHeight).join(",")}`);
        cur = ck[ck.length - 1];
      }
      setChatDebug(lines);
    };
    measure();
    const t1 = window.setTimeout(measure, 250);
    const t2 = window.setTimeout(measure, 800);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", measure);
    };
  }, [chatOpen, chatKbPadding]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  function onDragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    if (id.startsWith("chip-")) {
      setActiveChip(id);
    } else {
      setActiveId(id as PanelId);
    }
    setOverId(null);
  }

  function onDragOver(event: DragOverEvent) {
    const a = String(event.active.id);
    if (a.startsWith("chip-")) return;
    const over = event.over;
    if (!over || String(over.id).startsWith("chip-")) {
      setOverId(null);
      return;
    }
    setOverId(String(over.id) as PanelId);
  }

  function suppressChipClick() {
    suppressChipClickRef.current = true;
    window.setTimeout(() => {
      suppressChipClickRef.current = false;
    }, 150);
  }

  function onDragEnd(event: DragEndEvent) {
    const a = String(event.active.id);
    if (a.startsWith("chip-")) suppressChipClick();
    setActiveId(null);
    setOverId(null);
    setActiveChip(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const o = String(over.id);
    if (a.startsWith("chip-") !== o.startsWith("chip-")) return;
    const from = (a.startsWith("chip-") ? a.slice(5) : a) as PanelId;
    const to = (o.startsWith("chip-") ? o.slice(5) : o) as PanelId;
    setLayout((prev) => {
      const oldIndex = prev.order.indexOf(from);
      const newIndex = prev.order.indexOf(to);
      if (oldIndex < 0 || newIndex < 0) return prev;
      return { ...prev, order: arrayMove(prev.order, oldIndex, newIndex) };
    });
  }

  function onDragCancel() {
    if (activeChip) suppressChipClick();
    setActiveId(null);
    setOverId(null);
    setActiveChip(null);
  }

  function resetLayout() {
    setLayout(DEFAULT_LAYOUT);
    setCollapsed({ profile: true });
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignoruj
    }
  }

  const isVisible = (id: PanelId) =>
    (id !== "organizer" || organizer) &&
    (id !== "ready" || !(ready.lotteryDone || ready.lateJoiner)) &&
    (id !== "gifts" || gifts.kind !== "waiting") &&
    (organizer || !party.hiddenPanels.includes(id));

  const visible = layout.order.filter(isVisible);

  visibleIdsRef.current = visible;

  useEffect(() => {
    let raf = 0;
    function run() {
      raf = 0;
      const y = window.scrollY;
      if (y < 8 || y < lastScrollY.current - 4) {
        setTopBarHidden(false);
      } else if (
        y > lastScrollY.current + 4 &&
        Date.now() > chipNavLockUntil.current
      ) {
        setTopBarHidden(true);
      }
      lastScrollY.current = y;
      let current: PanelId | null = null;
      for (const id of visibleIdsRef.current) {
        const el = document.getElementById(`panel-${id}`);
        if (el && el.getBoundingClientRect().top <= 120) current = id;
      }
      if (current !== lastActivePanel.current) {
        if (lastActivePanel.current !== null && current !== null) {
          const nav = (isDesktop ? desktopChipNavRef : chipNavRef).current;
          const chip = nav?.querySelector<HTMLElement>(
            `[data-chip="${current}"]`
          );
          if (nav && chip) {
            const reduced = window.matchMedia(
              "(prefers-reduced-motion: reduce)"
            ).matches;
            nav.scrollTo({
              left: chip.offsetLeft - (nav.clientWidth - chip.offsetWidth) / 2,
              behavior: reduced ? "auto" : "smooth",
            });
          }
        }
        lastActivePanel.current = current;
      }
      setActivePanel((prev) => (prev === current ? prev : current));
    }
    // rAF: wiele zdarzeń scrolla między klatkami = jedno wywołanie
    function onScroll() {
      if (raf) return;
      raf = requestAnimationFrame(run);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [isDesktop]);

  const updateChipFades = useCallback(() => {
    const el = (isDesktop ? desktopChipNavRef : chipNavRef).current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setChipFades((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right }
    );
  }, [isDesktop]);

  const visibleKey = visible.join(",");

  useEffect(() => {
    if (activePanel && !visibleIdsRef.current.includes(activePanel)) {
      setActivePanel(visibleIdsRef.current[0] ?? null);
    }
  }, [visibleKey, activePanel]);

  useEffect(() => {
    updateChipFades();
    window.addEventListener("resize", updateChipFades);
    return () => window.removeEventListener("resize", updateChipFades);
  }, [updateChipFades, visibleKey, view]);

  useLayoutEffect(() => {
    if (!hydrated) return;
    const c = containerRef.current;
    if (c) {
      const w = Math.round(c.clientWidth);
      setContainerW((prev) => (prev === w ? prev : w));
    }
    setHeights((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of visibleKey.split(",")) {
        if (!id) continue;
        const el = document.getElementById(`panel-${id}`);
        if (!el) continue;
        const h = Math.round(el.getBoundingClientRect().height);
        if (next[id] !== h) {
          next[id] = h;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setMeasured(true);
  }, [hydrated, visibleKey]);

  useEffect(() => {
    if (!hydrated) return;
    let raf = 0;
    const pending = new Map<Element, number>();
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        pending.set(el, Math.round(el.getBoundingClientRect().height));
      }
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        let containerH = 0;
        const nextHeights: Record<string, number> = {};
        pending.forEach((h, el) => {
          if (el === containerRef.current) {
            containerH = h;
          } else {
            nextHeights[el.id.slice("panel-".length)] = h;
          }
        });
        pending.clear();
        if (containerH) {
          const w = Math.round(containerRef.current!.clientWidth);
          setContainerW((prev) => (prev === w ? prev : w));
        }
        if (Object.keys(nextHeights).length > 0) {
          setHeights((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const [k, v] of Object.entries(nextHeights)) {
              if (next[k] !== v) {
                next[k] = v;
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
        setMeasured(true);
      });
    });
    if (containerRef.current) ro.observe(containerRef.current);
    for (const id of visibleKey.split(",")) {
      if (!id) continue;
      const el = document.getElementById(`panel-${id}`);
      if (el) ro.observe(el);
    }
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [hydrated, visibleKey]);

  const isTwoCol = view === "2col";
  const absLayout = containerW > 0;
  const anyAnimating = Object.keys(animating).length > 0;
  const previewVisible =
    activeId && overId && activeId !== overId
      ? arrayMove(visible, visible.indexOf(activeId), visible.indexOf(overId))
      : visible;
  const masonryLayout = absLayout
    ? computeLayout(
        previewVisible,
        heights,
        containerW,
        isDesktop && isTwoCol ? 2 : 1
      )
    : null;

  const panels: Record<PanelId, { title: string; body: ReactNode }> = {
    profile: {
      title: "Twoje dane",
      body: (
        <MemoNameForm
          fullName={profile.fullName}
          avatarUrl={profile.avatarUrl}
          hasUpload={profile.hasUpload}
        />
      ),
    },
    gifts: {
      title: "Prezenty",
      body: (
        <MemoGiftsBody
          gifts={gifts}
          listBudget={effectiveListBudget(party.listBudget)}
          themeBudget={effectiveThemeBudget(party.themeBudget)}
        />
      ),
    },
    "group-chat": {
      title: "Czat wspólny",
      body: (
        <MemoGroupChatSection
          me={groupChat.me}
          messages={groupChat.messages}
          collapsed={!!collapsed["group-chat"]}
          isOrganizer={party.isOrganizer}
          onUnreadChange={handleGroupUnreadChange}
        />
      ),
    },
    wishes: {
      title: "Życzenia",
      body: (
        <MemoWishForm
          wishes={wishes.wishes}
          theme={wishes.theme}
          themeLocked={wishes.themeLocked}
          themeLockReason={wishes.themeLockReason}
          listBudget={effectiveListBudget(party.listBudget)}
          themeBudget={effectiveThemeBudget(party.themeBudget)}
          onCountChange={setWishCount}
          onAnimState={wishesFormAnim}
        />
      ),
    },
    potrawy: {
      title: "Potrawy",
      body: (
        <MemoDishForm
          dishes={dishes}
          narrow={isTwoCol}
          onAnimState={dishesFormAnim}
        />
      ),
    },
    playlista: {
      title: "Playlista",
      body: <MemoPlaylistPanel playlist={playlist} />,
    },
    children: {
      title: "Dzieci",
      body: (
        <MemoChildrenPanel
          {...kids}
          narrow={isTwoCol}
          onAnimState={childrenFormAnim}
          onOpenChildChat={handleOpenChildChat}
        />
      ),
    },
    ready: {
      title: "Gotowość",
      body: (
        <MemoReadySection
          {...ready}
          count={gifts.kind === "waiting" ? gifts.count : 0}
        />
      ),
    },
    organizer: {
      title: "Panel organizatora",
      body: organizer ? (
        <MemoOrganizerPanel {...organizer} hiddenPanels={party.hiddenPanels} />
      ) : null,
    },
  };

  function goToWishes() {
    goToPanel("wishes");
  }

  function goToPanel(id: PanelId) {
    setCollapsed((prev) => ({ ...prev, [id]: false }));
    document
      .getElementById(`panel-${id}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderCard(id: PanelId, index: number) {
    const isReadyPanel = id === "ready";
    const readyInfo = isReadyPanel
      ? readyHeader(ready, goToWishes)
      : null;
    return (
      <PanelCard
        key={id}
        id={id}
        title={panels[id].title}
        titleIcon={PANEL_ICONS[id]}
        titleBadge={
          id === "wishes" ? (
            <span className="rounded-full bg-sage-100 px-2 py-0.5 text-xs font-semibold text-accent dark:bg-sage-300 dark:text-[#e6f6ec]">
              {wishCount}/5
            </span>
          ) : undefined
        }
        badge={id === "group-chat" && collapsed[id] ? groupUnread : 0}
        subtitle={readyInfo?.subtitle}
        headerRight={readyInfo ? readyInfo.badge : undefined}
        noCollapse={isReadyPanel}
        compact={isReadyPanel}
        collapsed={isReadyPanel ? false : !!collapsed[id]}
        onToggle={() =>
          setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }))
        }
        editMode={editMode}
        isHole={activeId === id}
        enterDelay={entering ? index * 50 : undefined}
        dndTransform={!absLayout}
        reducedMotion={reducedMotion}
        onHeightChange={handleHeightChange}
        onAnimState={handleAnimState}
      >
        {isReadyPanel &&
        (ready.lotteryDone || ready.lateJoiner)
          ? null
          : panels[id].body}
      </PanelCard>
    );
  }

  const chipUnread = (id: PanelId) => (id === "group-chat" ? groupUnread : 0);

  function handleChipClick(id: PanelId) {
    if (suppressChipClickRef.current) {
      suppressChipClickRef.current = false;
      return;
    }
    chipNavLockUntil.current = Date.now() + 1200;
    goToPanel(id);
  }

  function onChipNavPointerDown(e: ReactPointerEvent) {
    if (e.pointerType !== "mouse") return;
    chipDragRef.current = {
      x: e.clientX,
      sl: e.currentTarget.scrollLeft,
      moved: false,
      pointerId: e.pointerId,
    };
  }

  function onChipNavPointerMove(e: ReactPointerEvent) {
    const drag = chipDragRef.current;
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

  function onChipNavPointerUp(e: ReactPointerEvent) {
    const drag = chipDragRef.current;
    if (drag?.moved) {
      suppressChipClick();
      if (e.currentTarget.hasPointerCapture(drag.pointerId)) {
        e.currentTarget.releasePointerCapture(drag.pointerId);
      }
    }
    chipDragRef.current = null;
  }

  function onChipNavClickCapture(e: ReactMouseEvent) {
    if (suppressChipClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function renderChipNav(
    ref: Ref<HTMLElement>,
    opts?: { sortable?: boolean; dragScroll?: boolean; iconOnly?: boolean }
  ) {
    const { sortable = false, dragScroll = false, iconOnly = false } = opts ?? {};
    return (
      <div className="relative min-w-0 flex-1">
        <nav
          ref={ref}
          aria-label="Przejdź do sekcji"
          onScroll={updateChipFades}
          onPointerDown={dragScroll ? onChipNavPointerDown : undefined}
          onPointerMove={dragScroll ? onChipNavPointerMove : undefined}
          onPointerUp={dragScroll ? onChipNavPointerUp : undefined}
          onPointerCancel={dragScroll ? onChipNavPointerUp : undefined}
          onClickCapture={dragScroll ? onChipNavClickCapture : undefined}
          className="no-scrollbar flex gap-2 overflow-x-auto px-1"
        >
          {sortable ? (
            <SortableContext
              items={visible.map((id) => `chip-${id}`)}
              strategy={horizontalListSortingStrategy}
            >
              {visible.map((id) => (
                <SortableChip
                  key={id}
                  id={id}
                  title={panels[id].title}
                  unread={chipUnread(id)}
                  active={activePanel === id}
                  onClick={() => handleChipClick(id)}
                />
              ))}
            </SortableContext>
          ) : (
            visible.map((id) => (
              <ChipButton
                key={id}
                id={id}
                title={panels[id].title}
                unread={chipUnread(id)}
                active={activePanel === id}
                iconOnly={iconOnly}
                onClick={() => handleChipClick(id)}
              />
            ))
          )}
        </nav>
        {chipFades.left && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-[#0d4024] to-transparent dark:from-[#061a13]"
          />
        )}
        {chipFades.right && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-[#0d4024] to-transparent dark:from-[#061a13]"
          />
        )}
      </div>
    );
  }

  return (
    <main
        className={`mx-auto flex w-full flex-1 flex-col gap-5 px-5 pb-16 pt-4 md:pt-7 ${
        isTwoCol ? "max-w-[1200px]" : "max-w-[800px]"
      }`}
    >
      {hydrated && gifts.kind === "done" && !revealed && (
        <LotteryReveal onDone={markRevealed} />
      )}
      <header className="flex flex-col gap-2">
          <h1 className="text-[38px] leading-tight text-cream">
            Świąteczna Tablica
          </h1>
        <Countdown startsAt={party.startsAt} label={party.label} />
      </header>
      <div
        className={`sticky top-0 z-30 -mx-5 -mt-3 flex h-[52px] items-center gap-1.5 bg-[#0d4024] px-3 transition-transform duration-200 dark:bg-[#061a13] md:hidden ${
          topBarHidden ? "-translate-y-full" : ""
        }`}
      >
        {editMode ? (
          <div className="flex w-full items-center gap-2">
            {renderChipNav(chipNavRef, { sortable: true })}
            <button
              type="button"
              onClick={resetLayout}
              className="inline-flex h-9 shrink-0 items-center rounded-[10px] border border-cream/55 bg-white/10 px-3 text-sm font-semibold text-cream hover:bg-white/20"
            >
              Resetuj
            </button>
            <button
              type="button"
              onClick={() => setEditMode(false)}
              className="inline-flex h-9 shrink-0 items-center rounded-[10px] bg-accent px-3 text-sm font-semibold text-white hover:bg-accent/90"
            >
              Gotowe
            </button>
          </div>
        ) : (
          <>
            {renderChipNav(chipNavRef, { iconOnly: true })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? "Zamknij menu" : "Otwórz menu"}
              aria-expanded={mobileMenuOpen}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-cream/55 bg-white/10 text-cream hover:bg-white/20"
            >
              <MenuIcon open={mobileMenuOpen} />
            </button>
          </>
        )}
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
      >
      <div className="sticky top-0 z-30 hidden -mx-5 -mt-3 border-b border-cream/10 bg-[#0d4024] px-5 dark:bg-[#061a13] md:block">
        {editMode ? (
          <div className="flex items-center gap-2 py-2">
            {renderChipNav(desktopChipNavRef, { sortable: true })}
            <button
              type="button"
              onClick={resetLayout}
              className="inline-flex h-11 shrink-0 items-center rounded-[10px] border border-cream/55 bg-white/10 px-4 text-sm font-semibold text-cream hover:bg-white/20"
            >
              Resetuj układ
            </button>
            <button
              type="button"
              onClick={() => setEditMode(false)}
              className="inline-flex h-11 shrink-0 items-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white hover:bg-accent/90"
            >
              Gotowe
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 py-2">
            {renderChipNav(desktopChipNavRef, { dragScroll: true })}
            <Menu
              align="end"
              panelClassName="w-64"
              trigger={({ open, toggle, ref }) => (
                <button
                  ref={ref}
                  type="button"
                  onClick={toggle}
                  aria-haspopup="menu"
                  aria-expanded={open}
                  aria-label={open ? "Zamknij menu" : "Otwórz menu"}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-cream/55 bg-white/10 text-cream hover:bg-white/20"
                >
                  <MenuIcon open={open} />
                </button>
              )}
            >
              <div className="flex items-center gap-2.5 px-3 py-2">
                <Avatar name={userName} src={profile.avatarUrl} size={32} />
                <span className="truncate font-medium text-cream">
                  {userName}
                </span>
              </div>
              <div className="mx-1 my-1 border-t border-cream/20" />
              <MenuItem onClick={() => setEditMode(true)}>
                <SlidersIcon />
                Dostosuj układ
              </MenuItem>
              <MenuItem
                radio
                active={view === "1col"}
                onClick={() => setView("1col")}
              >
                <OneColIcon />
                1 kolumna
              </MenuItem>
              <MenuItem
                radio
                active={view === "2col"}
                onClick={() => setView("2col")}
              >
                <TwoColIcon />
                2 kolumny
              </MenuItem>
              <MenuItem onClick={() => setReportOpen(true)}>
                <ReportIcon />
                Zgłoś błąd
              </MenuItem>
              <div className="mx-1 my-1 border-t border-cream/20" />
              <NotificationToggle variant="row" />
              <ThemeToggle variant="row" />
              <div className="mx-1 my-1 border-t border-cream/20" />
              <LogoutButton variant="row" />
            </Menu>
          </div>
        )}
      </div>

      <BottomSheet
        open={mobileMenuOpen && !editMode}
        onClose={() => setMobileMenuOpen(false)}
        className="md:hidden"
        contentClassName="min-h-0 overflow-y-auto p-2"
        closeOnBackdrop
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <Avatar name={userName} src={profile.avatarUrl} size={32} />
            <span className="truncate font-medium text-ink">{userName}</span>
          </div>
          <div className="mx-1 border-t border-line" />
          <button
            type="button"
            onClick={() => {
              setEditMode(true);
              setMobileMenuOpen(false);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-ink hover:bg-mist"
          >
            <SlidersIcon />
            Dostosuj układ
          </button>
          <button
            type="button"
            onClick={() => {
              setReportOpen(true);
              setMobileMenuOpen(false);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-ink hover:bg-mist"
          >
            <ReportIcon />
            Zgłoś błąd
          </button>
          <div className="flex flex-col">
            <NotificationToggle variant="row" tone="light" />
            <ThemeToggle variant="row" tone="light" />
          </div>
          <div className="border-t border-line pt-1">
            <LogoutButton variant="row" tone="light" />
          </div>
        </div>
      </BottomSheet>

      <ErrorReportForm
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        activePanel={activePanel}
      />

      <>
          <button
            type="button"
            onClick={() => setChatOpen(true)}
            aria-label={
              chatUnread > 0
                ? `Otwórz czaty (${chatUnread} nieprzeczytanych)`
                : "Otwórz czaty"
            }
            className="fixed bottom-4 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-accent text-white shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition-colors duration-150 hover:bg-accent/90"
          >
            <ChatsIcon />
            {chatUnread > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#c0392b] px-1 text-xs font-bold text-white">
                {chatUnread > 99 ? "99+" : chatUnread}
              </span>
            )}
          </button>
          <div
            className={`fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4 ${chatOpen ? "" : "pointer-events-none"}`}
            inert={!chatOpen}
          >
            <div
              aria-hidden
              onClick={() => setChatOpen(false)}
              className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ease-out motion-reduce:transition-none ${chatOpen ? "opacity-100" : "opacity-0"}`}
            />
            <div
              ref={chatDebugRef}
              role="dialog"
              aria-modal="true"
              aria-label="Czaty"
              className={`relative flex w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition-[opacity,transform,visibility] duration-200 ease-out motion-reduce:transition-none chat-dialog-h sm:h-[min(720px,86vh)] sm:w-[min(960px,92vw)] sm:rounded-2xl ${chatOpen ? "visible translate-y-0 scale-100 opacity-100" : "invisible translate-y-full opacity-0 sm:translate-y-2 sm:scale-[0.98]"}`}
              style={
                {
                  "--chat-kb": `${chatKbPadding}px`,
                  marginBottom: chatKbPadding,
                } as CSSProperties
              }
            >
              <div className="flex shrink-0 items-center justify-between px-4 pb-1 pt-3">
                <h2 className="flex items-center gap-2 text-xl font-bold text-[#0f3d24] dark:text-[#7cc99a]">
                  <ChatsIcon />
                  Czaty
                </h2>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => chatsPanelRef.current?.openNewChat()}
                    aria-label="Nowy czat"
                    className="flex h-9 items-center gap-1.5 rounded-full bg-accent px-3.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-accent/90"
                  >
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
                      <path d="M12 5v14" />
                      <path d="M5 12h14" />
                    </svg>
                    Nowy czat
                  </button>
                <button
                  type="button"
                  onClick={() => setChatOpen(false)}
                  aria-label="Zamknij czaty"
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-muted transition duration-200 hover:rotate-90 hover:scale-110 hover:text-ink"
                >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden
                    >
                      <path d="M18 6 6 18" />
                      <path d="m6 6 12 12" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 sm:overflow-y-auto">
                <MemoChatsPanel
                  ref={chatsPanelRef}
                  me={chats.me}
                  threads={chats.threads}
                  lotteryDone={chats.lotteryDone}
                  collapsed={!chatOpen}
                  participants={chats.participants}
                  dmThreads={chats.dmThreads}
                  anonThreads={chats.anonThreads}
                  childThreads={chats.childThreads}
                  zrutkaThreads={chats.zrutkaThreads}
                  groupChatThreads={chats.groupChatThreads}
                  kids={chats.kids}
                  openChildRequest={openChildRequest}
                  onOpenChildHandled={handleOpenChildHandled}
                  onUnreadChange={handleUnreadChange}
                />
              </div>
            </div>
            {chatOpen && (
              <div className="fixed left-2 top-2 z-[70] max-w-[95vw] rounded-md bg-black/85 p-2 font-mono text-[11px] leading-snug text-lime-300 shadow-lg">
                {chatDebug.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </div>
      </>

      {hydrated ? (
          <div
            ref={containerRef}
            className={`${absLayout ? "relative" : "flex flex-col gap-5"} -mt-3 md:mt-0`}
            style={
              absLayout && masonryLayout
                ? { height: masonryLayout.totalH }
                : undefined
            }
          >
            <SortableContext
              items={visible}
              strategy={absLayout ? rectSortingStrategy : verticalListSortingStrategy}
            >
              {visible.map((id, i) => {
                const p = masonryLayout?.pos.get(id);
                return (
                  <div
                    key={id}
                    className={absLayout ? "absolute" : undefined}
                    style={
                      absLayout && p && masonryLayout
                        ? {
                            top: p.top,
                            left: p.left,
                            width: masonryLayout.colW,
                            transition:
                              measured && !reducedMotion && !anyAnimating
                                ? "top 250ms ease, left 250ms ease"
                                : undefined,
                          }
                        : undefined
                    }
                  >
                    {renderCard(id, i)}
                  </div>
                );
              })}
            </SortableContext>
          </div>
      ) : (
        <DashboardSkeleton />
      )}
        <DragOverlay>
            {activeChip ? (
              <div className="flex items-center gap-1.5 rounded-full border border-cream bg-cream px-3.5 py-1.5 text-sm font-semibold text-[#0d4024] shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
                <span aria-hidden className="shrink-0">
                  {PANEL_ICONS[activeChip.slice(5) as PanelId]}
                </span>
                {panels[activeChip.slice(5) as PanelId].title}
              </div>
            ) : activeId ? (
              <section
                style={{ height: heights[activeId] || undefined }}
                className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface p-5 shadow-[0_8px_24px_rgba(0,0,0,0.18)] ring-2 ring-amber-300"
              >
                <div className="flex items-center gap-2">
                  <span aria-hidden className="shrink-0 text-muted">
                    <GripIcon />
                  </span>
                  <span
                    aria-hidden
                    className="shrink-0 text-[#c0392b] dark:text-cream"
                  >
                    {PANEL_ICONS[activeId]}
                  </span>
                  <h2 className="min-w-0 flex-1 text-[26px] text-accent dark:text-[#7cc99a]">
                    {panels[activeId].title}
                  </h2>
                </div>
                <div className="mt-3 min-h-0 flex-1 rounded-xl bg-mist/50" />
              </section>
            ) : null}
        </DragOverlay>
      </DndContext>
    </main>
  );
}
