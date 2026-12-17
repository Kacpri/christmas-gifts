"use client";

import { useState, useActionState } from "react";

import {
  addTask,
  deleteTask,
  markReady,
  toggleGiftDone,
  toggleTask,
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

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4" aria-hidden>
      <path
        d="M9 6l6 6-6 6"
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

function CheckSquare({
  checked,
  interactive,
  onToggle,
  pending,
  label,
}: {
  checked: boolean;
  interactive: boolean;
  onToggle?: () => void;
  pending?: boolean;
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
      disabled={pending}
      aria-label={label}
      aria-pressed={checked}
      className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {box}
    </button>
  );
}

export function TasksPanel({
  tasks,
  onGoToPanel,
}: {
  tasks: TasksData;
  onGoToPanel?: (id: string) => void;
}) {
  const [addState, addAction, adding] = useActionState(addTask, empty);
  const [deleteState, deleteAction] = useActionState(deleteTask, empty);
  const [toggleState, toggleAction, toggling] = useActionState(toggleTask, empty);
  const [giftState, giftAction, gifting] = useActionState(toggleGiftDone, empty);
  const [readyState, readyAction] = useActionState(markReady, empty);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addText, setAddText] = useState("");
  const [addDeadline, setAddDeadline] = useState("");

  const incomplete = tasks.tasks.filter((t) => !t.done).length;
  const allDone = tasks.tasks.length > 0 && incomplete === 0;

  function submitAdd(e: React.FormEvent) {
    e.preventDefault();
    const fd = new FormData();
    fd.set("text", addText);
    if (addDeadline) fd.set("deadline", addDeadline);
    addAction(fd);
    setAddText("");
    setAddDeadline("");
    setAddOpen(false);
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
    const fd = new FormData();
    fd.set("id", String(task.manualId));
    fd.set("done", String(!task.done));
    toggleAction(fd);
  }

  function toggleGift(task: Task) {
    const fd = new FormData();
    fd.set("id", String(task.assignmentId));
    fd.set("done", String(!task.done));
    giftAction(fd);
  }

  const actionError =
    addState.error ??
    deleteState.error ??
    toggleState.error ??
    giftState.error ??
    readyState.error;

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
            const overdue =
              !!task.deadline && !task.done && new Date(task.deadline) < new Date();
            return (
              <li
                key={task.key}
                className="flex items-center gap-2.5 rounded-[10px] bg-mist px-3 py-2.5"
              >
                {task.kind === "auto" && (
                  <CheckSquare checked={task.done} interactive={false} label={task.label} />
                )}
                {task.kind === "action" &&
                  (task.done ? (
                    <CheckSquare checked interactive={false} label={task.label} />
                  ) : (
                    <button
                      type="button"
                      onClick={confirmReady}
                      className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-xs font-semibold text-white hover:bg-accent/90"
                    >
                      Potwierdź
                    </button>
                  ))}
                {task.kind === "gift" && (
                  <CheckSquare
                    checked={task.done}
                    interactive
                    pending={gifting}
                    onToggle={() => toggleGift(task)}
                    label={task.label}
                  />
                )}
                {task.kind === "manual" && (
                  <CheckSquare
                    checked={task.done}
                    interactive
                    pending={toggling}
                    onToggle={() => toggleManual(task)}
                    label={task.label}
                  />
                )}

                <span
                  className={`min-w-0 flex-1 truncate text-sm ${
                    task.done ? "text-faint line-through" : "text-ink"
                  }`}
                >
                  {task.label}
                </span>

                {task.counter && (
                  <span className="shrink-0 rounded-full bg-sage-100 px-2 py-0.5 text-xs font-semibold text-accent-deep tabular-nums">
                    {task.counter.value}
                    {task.counter.target != null ? `/${task.counter.target}` : ""}
                  </span>
                )}

                {task.deadline && (
                  <span
                    className={`shrink-0 text-xs tabular-nums ${
                      overdue ? "font-semibold text-danger" : "text-faint"
                    }`}
                  >
                    do {formatDeadline(task.deadline)}
                  </span>
                )}

                {task.linkPanel && (
                  <button
                    type="button"
                    onClick={() => onGoToPanel?.(task.linkPanel!)}
                    aria-label="Przejdź do panelu"
                    className="shrink-0 rounded-md p-1 text-faint hover:bg-surface hover:text-ink"
                  >
                    <ArrowIcon />
                  </button>
                )}

                {task.kind === "manual" && (
                  <button
                    type="button"
                    onClick={() => confirmDelete(task)}
                    aria-label="Usuń zadanie"
                    className="shrink-0 rounded-md p-1 text-faint hover:bg-surface hover:text-danger"
                  >
                    <TrashIcon />
                  </button>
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

      <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
