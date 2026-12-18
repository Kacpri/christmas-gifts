"use client";

import { useEffect, useRef, useState, useActionState } from "react";

import {
  addTask,
  deleteTask,
  markReady,
  toggleGiftDone,
  toggleTask,
  updateTask,
  type ActionResult,
} from "@/app/actions";
import { ConfirmDialog, type ConfirmState } from "@/components/confirm-dialog";

export type Task = {
  key: string;
  label: string;
  done: boolean;
  kind: "auto" | "action" | "gift" | "manual";
  group: 0 | 1 | 2;
  counter?: { value: number; target?: number };
  deadline: string | null;
  linkPanel?: string;
  manualId?: number;
  assignmentId?: number;
  description?: string | null;
  createdAt?: string;
};

export type TasksData = {
  tasks: Task[];
  isLateJoiner: boolean;
  lotteryDone: boolean;
};

const empty: ActionResult = { ok: false };

function formatDeadline(iso: string): string {
  return new Date(iso).toLocaleDateString("pl-PL", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
  });
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear()
  );
}

function relativeTime(iso: string): string {
  const now = new Date();
  const deadline = new Date(iso);
  const diffMs = deadline.getTime() - now.getTime();
  if (diffMs < 0) {
    const days = Math.max(1, Math.ceil(-diffMs / 86400000));
    return `−${days} dni`;
  }
  if (sameDay(deadline, now)) return "dziś";
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameDay(deadline, tomorrow)) return "jutro";
  const days = Math.round(diffMs / 86400000);
  return `${days} dni`;
}

function toDatetimeLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function helpText(task: Task): string {
  switch (task.kind) {
    case "auto":
      if (task.key === "wishes") return "Dodaj min. 2 życzenia na liście prezentów.";
      if (task.key === "theme") return "Podaj temat prezentu, który chcesz dostać.";
      if (task.key === "dishes") return "Dodaj przynajmniej jedną potrawę.";
      if (task.key === "songs")
        return `Dodaj piosenki do wspólnej playlisty (limit: ${
          task.counter?.target ?? "–"
        }).`;
      return "";
    case "action":
      return "Potwierdź, że życzenia i temat są gotowe.";
    case "gift":
      if (task.key === "gift-list") return "Wybierz i kup prezent z listy życzeń.";
      if (task.key === "gift-theme") return "Kup prezent zgodny z podanym tematem.";
      return "";
    case "manual":
      return "";
  }
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M5 13l4 4L19 7"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path
        d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4" aria-hidden>
      <path
        d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={`h-4 w-4 ${className ?? ""}`}
      aria-hidden
    >
      <path
        d="M6 9l6 6 6-6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckSquare({
  checked,
  interactive,
  onToggle,
  label,
}: {
  checked: boolean;
  interactive: boolean;
  onToggle?: () => void;
  label: string;
}) {
  const box = (
    <span
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
        checked
          ? "border-accent bg-accent text-white"
          : "border-input-line bg-surface"
      }`}
    >
      {checked && <CheckIcon />}
    </span>
  );
  if (!interactive) return box;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      aria-pressed={checked}
      className="no-press-scale rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {box}
    </button>
  );
}

function EditTaskForm({
  task,
  updateAction,
  updating,
  onCancel,
}: {
  task: Task;
  updateAction: (fd: FormData) => void;
  updating: boolean;
  onCancel: () => void;
}) {
  const [text, setText] = useState(task.label);
  const [deadline, setDeadline] = useState(toDatetimeLocal(task.deadline));
  const [description, setDescription] = useState(task.description ?? "");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const fd = new FormData();
    fd.set("id", String(task.manualId));
    fd.set("text", text);
    fd.set("description", description);
    if (deadline) fd.set("deadline", deadline);
    updateAction(fd);
    onCancel();
  }

  return (
    <form onSubmit={submit} className="mt-2 space-y-2">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={200}
        required
        className="w-full rounded-lg border border-input-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
      />
      <input
        type="datetime-local"
        value={deadline}
        onChange={(e) => setDeadline(e.target.value)}
        className="w-full rounded-lg border border-input-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
      />
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        maxLength={500}
        rows={2}
        placeholder="Opis (opcjonalnie)"
        className="w-full rounded-lg border border-input-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
      />
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={updating}
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent/90 disabled:opacity-50"
        >
          Zapisz
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-surface"
        >
          Anuluj
        </button>
      </div>
    </form>
  );
}

export function TasksPanel({
  tasks,
  onGoToPanel,
  onProgressChange,
}: {
  tasks: TasksData;
  onGoToPanel?: (id: string) => void;
  onProgressChange?: (p: { done: number; total: number }) => void;
}) {
  const [addState, addAction, adding] = useActionState(addTask, empty);
  const [deleteState, deleteAction] = useActionState(deleteTask, empty);
  const [toggleState, toggleAction, _toggling] = useActionState(toggleTask, empty);
  const [giftState, giftAction, _gifting] = useActionState(toggleGiftDone, empty);
  const [readyState, readyAction] = useActionState(markReady, empty);
  const [updateState, updateAction, updating] = useActionState(updateTask, empty);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addText, setAddText] = useState("");
  const [addDeadline, setAddDeadline] = useState("");
  const [addDescription, setAddDescription] = useState("");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [doneOverrides, setDoneOverrides] = useState<Record<string, boolean>>({});
  const [swipe, setSwipe] = useState<{ key: string; delta: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    task: Task;
  } | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const swipedRef = useRef(false);

  // Serwer jest autorytatywny: override trzymamy tylko dopóki serwer go nie potwierdzi
  useEffect(() => {
    setDoneOverrides((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      const next: Record<string, boolean> = {};
      let changed = false;
      for (const key of keys) {
        const val = prev[key];
        const task = tasks.tasks.find((t) => t.key === key);
        if (task && task.done !== val) next[key] = val;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [tasks]);

  const effectiveDone = (task: Task): boolean =>
    doneOverrides[task.key] ?? task.done;

  const total = tasks.tasks.length;
  const done = tasks.tasks.filter((t) => effectiveDone(t)).length;
  const allDone = total > 0 && done === total;

  useEffect(() => {
    onProgressChange?.({ done, total });
  }, [done, total, onProgressChange]);

  function submitAdd(e: React.FormEvent) {
    e.preventDefault();
    const fd = new FormData();
    fd.set("text", addText);
    fd.set("description", addDescription);
    if (addDeadline) fd.set("deadline", addDeadline);
    addAction(fd);
    setAddText("");
    setAddDeadline("");
    setAddDescription("");
    setAddOpen(false);
  }

  function toggleExpand(key: string) {
    setExpandedKey((prev) => (prev === key ? null : key));
    setEditing(false);
  }

  function confirmReady() {
    setConfirm({
      message:
        "Po potwierdzeniu gotowości nie będziesz mógł zmieniać tematu. Listę życzeń nadal będziesz mógł edytować do losowania. Tej operacji nie można cofnąć.",
      confirmLabel: "Wszystko gotowe",
      tone: "primary",
      onConfirm: () => readyAction(new FormData()),
    });
  }

  function confirmDelete(task: Task) {
    setConfirm({
      message: `Usunąć zadanie „${task.label}”?`,
      confirmLabel: "Usuń",
      tone: "danger",
      onConfirm: () => {
        const fd = new FormData();
        fd.set("id", String(task.manualId));
        deleteAction(fd);
      },
    });
  }

  function toggleManual(task: Task) {
    const newDone = !effectiveDone(task);
    setDoneOverrides((prev) => ({ ...prev, [task.key]: newDone }));
    const fd = new FormData();
    fd.set("id", String(task.manualId));
    fd.set("done", String(newDone));
    toggleAction(fd);
  }

  function toggleGift(task: Task) {
    const newDone = !effectiveDone(task);
    setDoneOverrides((prev) => ({ ...prev, [task.key]: newDone }));
    const fd = new FormData();
    fd.set("id", String(task.assignmentId));
    fd.set("done", String(newDone));
    giftAction(fd);
  }

  function handleTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
    swipedRef.current = false;
  }

  function handleTouchMove(e: React.TouchEvent, key: string) {
    if (!touchStart.current) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStart.current.x;
    const dy = t.clientY - touchStart.current.y;
    if (Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < -10) {
      const clamped = Math.max(-80, dx);
      setSwipe({ key, delta: clamped });
    }
  }

  function handleTouchEnd(key: string) {
    if (swipe?.key === key && swipe.delta < -40) {
      const task = tasks.tasks.find((t) => t.key === key);
      if (task) {
        swipedRef.current = true;
        confirmDelete(task);
      }
    }
    touchStart.current = null;
    setSwipe(null);
  }

  function handleContextMenu(e: React.MouseEvent, task: Task) {
    if (task.kind !== "manual") return;
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, task });
  }

  useEffect(() => {
    if (!contextMenu) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setContextMenu(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [contextMenu]);

  const actionError =
    addState.error ??
    deleteState.error ??
    toggleState.error ??
    giftState.error ??
    readyState.error ??
    updateState.error;

  return (
    <div>
      {tasks.isLateJoiner && (
        <p className="mb-3 rounded-[10px] bg-sage-100 px-3 py-2 text-xs leading-relaxed text-accent-deep">
          Dołączyłeś po losowaniu — widać tylko wspólne liczniki i Twoje zadania.
        </p>
      )}

      {tasks.tasks.length === 0 ? (
        <p className="text-sm text-muted">Brak zadań.</p>
      ) : (
        <ul className="space-y-2">
          {tasks.tasks.map((task) => {
            const done = effectiveDone(task);
            const overdue =
              !!task.deadline && !done && new Date(task.deadline) < new Date();
            const isExpanded = expandedKey === task.key;
            return (
              <li key={task.key} className="overflow-hidden rounded-[10px] bg-mist">
                <div className="relative">
                  {task.kind === "manual" && (
                    <button
                      type="button"
                      onClick={() => confirmDelete(task)}
                      aria-label="Usuń zadanie"
                      className="absolute inset-y-0 right-0 flex w-16 items-center justify-center bg-danger text-white"
                    >
                      <TrashIcon />
                    </button>
                  )}
                  <div
                    className="relative flex items-center gap-2.5 bg-mist px-[10px] md:px-3 py-2.5"
                    style={{
                      transform:
                        swipe?.key === task.key
                          ? `translateX(${swipe.delta}px)`
                          : undefined,
                    }}
                    onTouchStart={
                      task.kind === "manual" ? handleTouchStart : undefined
                    }
                    onTouchMove={
                      task.kind === "manual"
                        ? (e) => handleTouchMove(e, task.key)
                        : undefined
                    }
                    onTouchEnd={
                      task.kind === "manual"
                        ? () => handleTouchEnd(task.key)
                        : undefined
                    }
                    onContextMenu={
                      task.kind === "manual"
                        ? (e) => handleContextMenu(e, task)
                        : undefined
                    }
                  >
                  {task.kind === "auto" && (
                    <CheckSquare checked={done} interactive={false} label={task.label} />
                  )}
                  {task.kind === "action" &&
                    (done ? (
                      <CheckSquare checked interactive={false} label={task.label} />
                    ) : (
                      <button
                        type="button"
                        onClick={confirmReady}
                        className="no-press-scale shrink-0 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-white hover:bg-accent/90"
                      >
                        Potwierdź
                      </button>
                    ))}
                  {task.kind === "gift" && (
                    <CheckSquare
                      checked={done}
                      interactive
                      onToggle={() => toggleGift(task)}
                      label={task.label}
                    />
                  )}
                  {task.kind === "manual" && (
                    <CheckSquare
                      checked={done}
                      interactive
                      onToggle={() => toggleManual(task)}
                      label={task.label}
                    />
                  )}

                  <span
                    role="button"
                    tabIndex={0}
                    aria-expanded={isExpanded}
                    title={task.label}
                    onClick={() => {
                      if (swipedRef.current) {
                        swipedRef.current = false;
                        return;
                      }
                      toggleExpand(task.key);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleExpand(task.key);
                      }
                    }}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <span
                      className={`line-clamp-2 text-sm ${
                        done ? "text-faint line-through" : "text-ink"
                      }`}
                    >
                      {task.label}
                    </span>
                  </span>

                  {task.counter && (
                    <span className="shrink-0 rounded-full bg-sage-100 px-2 py-0.5 text-xs font-semibold text-accent-deep tabular-nums">
                      {task.counter.value}
                      {task.counter.target != null ? `/${task.counter.target}` : ""}
                    </span>
                  )}

                  {task.deadline && (
                    <span
                      title={formatDeadline(task.deadline)}
                      className={`shrink-0 text-xs tabular-nums ${
                        overdue ? "font-semibold text-danger" : "text-faint"
                      }`}
                    >
                      {relativeTime(task.deadline)}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleExpand(task.key)}
                    aria-label={isExpanded ? "Zwiń" : "Rozwiń"}
                    aria-expanded={isExpanded}
                    className="no-press-scale shrink-0 rounded-md p-1 text-faint hover:bg-surface hover:text-ink"
                  >
                    <ChevronIcon
                      className={`transition-transform duration-200 ${
                        isExpanded ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-input-line/60 px-3 pb-3 pt-2">
                    <p className="text-sm font-medium text-ink">{task.label}</p>
                    {helpText(task) && (
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        {helpText(task)}
                      </p>
                    )}
                    {task.deadline && (
                      <p className="mt-1.5 text-xs text-faint">
                        Termin: {formatDeadline(task.deadline)}
                      </p>
                    )}
                    {task.kind === "manual" && task.createdAt && (
                      <p className="mt-0.5 text-xs text-faint">
                        Utworzono: {formatDeadline(task.createdAt)}
                      </p>
                    )}
                    {task.kind === "manual" && task.description && (
                      <p className="mt-2 whitespace-pre-wrap text-sm text-ink">
                        {task.description}
                      </p>
                    )}
                    {(task.linkPanel || (task.kind === "manual" && !editing)) && (
                      <div className="mt-2 flex items-center justify-end gap-1">
                        {task.linkPanel && (
                          <button
                            type="button"
                            onClick={() => onGoToPanel?.(task.linkPanel!)}
                            aria-label="Przejdź do panelu"
                            title="Przejdź do panelu"
                            className="no-press-scale rounded-md p-1.5 text-faint hover:bg-surface hover:text-accent"
                          >
                            <LinkIcon />
                          </button>
                        )}
                        {task.kind === "manual" && !editing && (
                          <>
                            <button
                              type="button"
                              onClick={() => setEditing(true)}
                              aria-label="Edytuj zadanie"
                              title="Edytuj"
                              className="no-press-scale rounded-md p-1.5 text-faint hover:bg-surface hover:text-ink"
                            >
                              <PencilIcon />
                            </button>
                            <button
                              type="button"
                              onClick={() => confirmDelete(task)}
                              aria-label="Usuń zadanie"
                              title="Usuń"
                              className="no-press-scale rounded-md p-1.5 text-faint hover:bg-surface hover:text-danger"
                            >
                              <TrashIcon />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    {task.kind === "manual" && editing && (
                      <EditTaskForm
                        key={task.key}
                        task={task}
                        updateAction={updateAction}
                        updating={updating}
                        onCancel={() => setEditing(false)}
                      />
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {allDone && (
        <p className="mt-3 text-sm font-medium text-accent">Wszystko odhaczone ✓</p>
      )}

      {!tasks.isLateJoiner && (
        <div className="mt-4">
          {!addOpen ? (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="text-sm font-medium text-accent hover:text-accent-deep"
            >
              + Dodaj zadanie
            </button>
          ) : (
            <form
              onSubmit={submitAdd}
              className="space-y-2 rounded-[10px] bg-mist p-3"
            >
              <input
                value={addText}
                onChange={(e) => setAddText(e.target.value)}
                maxLength={200}
                required
                placeholder="Co do zrobienia?"
                className="w-full rounded-lg border border-input-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
              />
              <textarea
                value={addDescription}
                onChange={(e) => setAddDescription(e.target.value)}
                maxLength={500}
                rows={2}
                placeholder="Opis (opcjonalnie)"
                className="w-full rounded-lg border border-input-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <input
                  type="datetime-local"
                  value={addDeadline}
                  onChange={(e) => setAddDeadline(e.target.value)}
                  className="flex-1 rounded-lg border border-input-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={adding}
                  className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:opacity-50"
                >
                  Dodaj
                </button>
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="rounded-lg px-3 py-2 text-sm text-muted hover:bg-surface"
                >
                  Anuluj
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {actionError && (
        <p className="mt-3 text-sm font-medium text-danger">{actionError}</p>
      )}

      {contextMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setContextMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu(null);
            }}
          />
          <div
            className="fixed z-50 min-w-32 rounded-lg border border-input-line bg-surface py-1 shadow-lg"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            <button
              type="button"
              onClick={() => {
                confirmDelete(contextMenu.task);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-sm text-danger hover:bg-mist"
            >
              <TrashIcon /> Usuń
            </button>
          </div>
        </>
      )}

      <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
