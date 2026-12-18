"use client";

import { useEffect, useRef, useState, useActionState } from "react";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import {
  addWish,
  editWish,
  removeWish,
  restoreWish,
  saveTheme,
  type ActionResult,
} from "@/app/actions";
import { budgetError, parsePrice } from "@/lib/budget";
import { createClient } from "@/lib/supabase/client";
import { formatPrice } from "@/lib/format";
import { THEME_IDEAS } from "@/lib/theme-ideas";
import { useMediaQuery } from "@/lib/use-media-query";
import { useCollapse } from "@/lib/use-collapse";
import { Presence } from "@/components/presence";
import { BottomSheet } from "@/components/bottom-sheet";
import { ConfirmDialog, type ConfirmState } from "@/components/confirm-dialog";
import { LinkPasteField } from "@/components/link-paste-field";

export type Wish = {
  id: number;
  text: string;
  link: string | null;
  price: number | null;
};

const empty: ActionResult = { ok: false };

export function WishForm({
  wishes,
  theme,
  themeLocked,
  themeLockReason,
  listBudget,
  themeBudget,
  onCountChange,
  onAnimState,
}: {
  wishes: Wish[];
  theme: string | null;
  themeLocked: boolean;
  themeLockReason: string | null;
  listBudget: number;
  themeBudget: number;
  onCountChange?: (count: number) => void;
  onAnimState?: (on: boolean) => void;
}) {
  const [wishState, addWishAction, addingWish] = useActionState(addWish, empty);
  const [themeState, saveThemeAction, savingTheme] = useActionState(
    saveTheme,
    empty
  );
  const [editState, editWishAction, editPending] = useActionState(
    editWish,
    empty
  );
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [themeValue, setThemeValue] = useState(theme ?? "");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [editLink, setEditLink] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [undoWish, setUndoWish] = useState<{
    wish: Wish;
    index: number;
  } | null>(null);
  const [localWishes, setLocalWishes] = useState<Wish[]>(wishes);
  const [menuWish, setMenuWish] = useState<Wish | null>(null);
  const [addPrice, setAddPrice] = useState("");
  const [addText, setAddText] = useState("");
  const [addLink, setAddLink] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [clearConfirm, setClearConfirm] = useState<ConfirmState | null>(
    null
  );
  const addPriceRef = useRef<HTMLInputElement>(null);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const { mounted: addFormMounted, shown: addFormShown } = useCollapse(
    addOpen && isDesktop
  );
  useEffect(() => {
    if (!isDesktop || !onAnimState) return;
    onAnimState(true);
    const t = setTimeout(() => onAnimState(false), 250);
    return () => clearTimeout(t);
  }, [addFormShown, isDesktop, onAnimState]);

  const addParsed = parsePrice(addPrice);
  const addOverBudget =
    addParsed.kind === "value" && addParsed.grosze > listBudget * 100;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    setLocalWishes(wishes);
  }, [wishes]);

  useEffect(() => {
    onCountChange?.(localWishes.length);
  }, [localWishes.length, onCountChange]);

  useEffect(() => {
    if (editState.ok) setEditingId(null);
  }, [editState]);

  useEffect(() => {
    if (wishState.ok) {
      setAddPrice("");
      setAddText("");
      setAddLink("");
      setAddOpen(false);
    }
  }, [wishState]);

  useEffect(() => {
    if (!undoWish) return;
    const t = setTimeout(() => setUndoWish(null), 5000);
    return () => clearTimeout(t);
  }, [undoWish]);

  function startEdit(wish: Wish) {
    setEditingId(wish.id);
    setEditText(wish.text);
    setEditLink(wish.link ?? "");
    setEditPrice(wish.price != null ? String(wish.price) : "");
  }

  function drawTheme() {
    const idea = THEME_IDEAS[Math.floor(Math.random() * THEME_IDEAS.length)];
    setThemeValue(idea);
  }

  function handleRemove(wish: Wish) {
    const index = localWishes.findIndex((w) => w.id === wish.id);
    setLocalWishes((prev) => prev.filter((w) => w.id !== wish.id));
    setUndoWish({ wish, index: index === -1 ? localWishes.length - 1 : index });
    const fd = new FormData();
    fd.set("id", String(wish.id));
    removeWish(fd);
  }

  function handleUndo() {
    if (!undoWish) return;
    const { wish, index } = undoWish;
    const beforeId = localWishes[index]?.id ?? null;
    setLocalWishes((prev) => {
      const next = [...prev];
      next.splice(Math.min(index, next.length), 0, wish);
      return next;
    });
    const fd = new FormData();
    fd.set("text", wish.text);
    fd.set("link", wish.link ?? "");
    fd.set("price", wish.price != null ? String(wish.price) : "");
    if (beforeId != null) fd.set("before_id", String(beforeId));
    restoreWish(fd);
    setUndoWish(null);
  }

  function handleMove(wish: Wish, dir: -1 | 1) {
    const index = localWishes.findIndex((w) => w.id === wish.id);
    const target = index + dir;
    if (index === -1 || target < 0 || target >= localWishes.length) return;
    const prev = localWishes;
    const next = arrayMove(localWishes, index, target);
    setReorderError(null);
    setLocalWishes(next);
    createClient()
      .rpc("reorder_wishes", { p_ids: next.map((w) => w.id) })
      .then(({ error }) => {
        if (error) {
          setLocalWishes(prev);
          setReorderError("Nie udało się zapisać kolejności życzeń.");
        }
      });
  }

  function handleMoveTo(wish: Wish, target: number) {
    const index = localWishes.findIndex((w) => w.id === wish.id);
    if (index === -1 || index === target) return;
    if (target < 0 || target >= localWishes.length) return;
    const prev = localWishes;
    const next = arrayMove(localWishes, index, target);
    setReorderError(null);
    setLocalWishes(next);
    createClient()
      .rpc("reorder_wishes", { p_ids: next.map((w) => w.id) })
      .then(({ error }) => {
        if (error) {
          setLocalWishes(prev);
          setReorderError("Nie udało się zapisać kolejności życzeń.");
        }
      });
  }

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = localWishes.findIndex((w) => w.id === active.id);
    const newIndex = localWishes.findIndex((w) => w.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const prev = localWishes;
    const next = arrayMove(localWishes, oldIndex, newIndex);
    setReorderError(null);
    setLocalWishes(next);
    createClient()
      .rpc("reorder_wishes", { p_ids: next.map((w) => w.id) })
      .then(({ error }) => {
        if (error) {
          setLocalWishes(prev);
          setReorderError("Nie udało się zapisać kolejności życzeń.");
        }
      });
  }

  const menuIndex = menuWish
    ? localWishes.findIndex((w) => w.id === menuWish.id)
    : -1;

  const editingWish =
    editingId != null
      ? localWishes.find((w) => w.id === editingId) ?? null
      : null;

  const menuActions = menuWish ? (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => {
          handleMoveTo(menuWish, 0);
          setMenuWish(null);
        }}
        disabled={menuIndex === 0}
        aria-label={`Na samą górę: ${menuWish.text}`}
        className="flex items-center gap-2 rounded-xl border border-input-line bg-mist px-4 py-2.5 text-sm font-medium text-ink hover:bg-icon-hover disabled:opacity-50"
      >
        <ArrowToTopIcon />
        Na samą górę
      </button>
      <button
        type="button"
        onClick={() => {
          handleMove(menuWish, -1);
          setMenuWish(null);
        }}
        disabled={menuIndex === 0}
        aria-label={`Przenieś wyżej: ${menuWish.text}`}
        className="flex items-center gap-2 rounded-xl border border-input-line bg-mist px-4 py-2.5 text-sm font-medium text-ink hover:bg-icon-hover disabled:opacity-50"
      >
        <ArrowUpIcon />
        Przenieś wyżej
      </button>
      <button
        type="button"
        onClick={() => {
          handleMove(menuWish, 1);
          setMenuWish(null);
        }}
        disabled={menuIndex === localWishes.length - 1}
        aria-label={`Przenieś niżej: ${menuWish.text}`}
        className="flex items-center gap-2 rounded-xl border border-input-line bg-mist px-4 py-2.5 text-sm font-medium text-ink hover:bg-icon-hover disabled:opacity-50"
      >
        <ArrowDownIcon />
        Przenieś niżej
      </button>
      <button
        type="button"
        onClick={() => {
          handleMoveTo(menuWish, localWishes.length - 1);
          setMenuWish(null);
        }}
        disabled={menuIndex === localWishes.length - 1}
        aria-label={`Na sam dół: ${menuWish.text}`}
        className="flex items-center gap-2 rounded-xl border border-input-line bg-mist px-4 py-2.5 text-sm font-medium text-ink hover:bg-icon-hover disabled:opacity-50"
      >
        <ArrowToBottomIcon />
        Na sam dół
      </button>
      <button
        type="button"
        onClick={() => {
          startEdit(menuWish);
          setMenuWish(null);
        }}
        aria-label={`Edytuj życzenie: ${menuWish.text}`}
        className="flex items-center gap-2 rounded-xl border border-input-line bg-mist px-4 py-2.5 text-sm font-medium text-ink hover:bg-icon-hover"
      >
        <PencilIcon />
        Edytuj
      </button>
      <button
        type="button"
        onClick={() => {
          handleRemove(menuWish);
          setMenuWish(null);
        }}
        aria-label={`Usuń życzenie: ${menuWish.text}`}
        className="flex items-center gap-2 rounded-xl border border-danger-soft bg-danger-soft px-4 py-2.5 text-sm font-medium text-danger hover:opacity-80"
      >
        <TrashIcon />
        Usuń
      </button>
      <button
        type="button"
        onClick={() => setMenuWish(null)}
        className="rounded-xl px-4 py-2 text-sm font-medium text-muted hover:bg-mist"
      >
        Anuluj
      </button>
    </div>
  ) : null;

  const addButton = (
    <button
      type="button"
      onClick={() => setAddOpen(true)}
      className="flex w-full items-center gap-2 rounded-[10px] border border-dashed border-input-line bg-surface px-3 py-2.5 text-left text-sm font-medium text-ink hover:bg-mist"
    >
      <PlusCircleIcon />
      Dodaj życzenie
    </button>
  );

  const addForm = (
    <form
      action={addWishAction}
      onSubmit={(e) => {
        if (addOverBudget) {
          e.preventDefault();
          addPriceRef.current?.focus();
        }
      }}
      className="flex flex-col gap-3 rounded-[10px] border border-line bg-mist p-3.5"
    >
      <h4 className="text-sm font-semibold text-ink">Dodaj życzenie</h4>
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="wish-add-text"
          className="text-[13px] font-medium text-faint"
        >
          Życzenie
        </label>
        <input
          id="wish-add-text"
          name="text"
          value={addText}
          onChange={(e) => setAddText(e.target.value)}
          required
          maxLength={500}
          placeholder="Czego sobie życzysz?"
          autoComplete="off"
          className="rounded-xl border border-input-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-placeholder"
        />
        <p className="text-sm text-muted">np. kubek, książka, voucher</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex flex-1 flex-col gap-1.5">
          <label
            htmlFor="wish-add-link"
            className="text-[13px] font-medium text-faint"
          >
            Link (opcjonalnie)
          </label>
          <LinkPasteField
            id="wish-add-link"
            name="link"
            value={addLink}
            onChange={setAddLink}
          />
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-[140px]">
          <label
            htmlFor="wish-add-price"
            className="text-[13px] font-medium text-faint"
          >
            Cena (zł)
          </label>
          <input
            id="wish-add-price"
            ref={addPriceRef}
            name="price"
            type="text"
            inputMode="decimal"
            value={addPrice}
            onChange={(e) => setAddPrice(e.target.value)}
            placeholder="np. 49,99"
            autoComplete="off"
            aria-invalid={addOverBudget || undefined}
            aria-describedby={
              addOverBudget
                ? "wish-price-error wish-budget-hint"
                : "wish-budget-hint"
            }
            className="w-full rounded-xl border border-input-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-placeholder"
          />
        </div>
      </div>
      <p id="wish-budget-hint" className="text-sm text-muted">
        Budżet na prezent z listy: do {listBudget} zł
      </p>
      {addOverBudget && (
        <p
          id="wish-price-error"
          role="alert"
          className="text-sm font-medium text-danger"
        >
          {budgetError(listBudget)}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={addingWish}
          className="inline-flex min-w-[152px] items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:bg-sage-150 disabled:text-accent-deep disabled:hover:bg-sage-150"
        >
          {addingWish ? (
            <>
              <SpinnerIcon />
              Dodawanie…
            </>
          ) : (
            <>
              <PlusCircleIcon />
              Dodaj życzenie
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => setAddOpen(false)}
          disabled={addingWish}
          className="rounded-xl border border-input-line bg-surface px-4 py-2 text-sm font-medium hover:bg-mist disabled:opacity-50"
        >
          Anuluj
        </button>
        {!isDesktop && (
          <button
            type="button"
            onClick={() =>
              setClearConfirm({
                message: "Wyczyścić wprowadzone dane?",
                confirmLabel: "Wyczyść",
                onConfirm: () => {
                  setAddText("");
                  setAddLink("");
                  setAddPrice("");
                },
              })
            }
            disabled={addingWish || (!addText && !addLink && !addPrice)}
            className="rounded-xl border border-input-line bg-surface px-4 py-2 text-sm font-medium hover:bg-mist disabled:opacity-50"
          >
            Wyczyść
          </button>
        )}
      </div>
      {!wishState.ok && wishState.error && (
        <p className="text-sm text-red-600">{wishState.error}</p>
      )}
    </form>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted">
          Widzi je tylko osoba, która Cię wylosuje. Kolejność możesz zmieniać,
          przeciągając.
        </p>
        <p className="text-sm text-muted">
          Pierwsze miejsce = najbardziej wymarzone.
        </p>
      </div>

      {localWishes.length > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={localWishes.map((w) => w.id)}
            strategy={verticalListSortingStrategy}
          >
            <ul className="flex flex-col gap-2">
              {localWishes.map((wish, index) => (
                <SortableWishItem
                  key={wish.id}
                  wish={wish}
                  index={index}
                  isEditing={editingId === wish.id && isDesktop}
                  editText={editText}
                  editLink={editLink}
                  editPrice={editPrice}
                  setEditText={setEditText}
                  setEditLink={setEditLink}
                  setEditPrice={setEditPrice}
                  editWishAction={editWishAction}
                  editingWish={editPending}
                   editState={editState}
                   cancelEdit={() => setEditingId(null)}
                   onMenu={setMenuWish}
                   listBudget={listBudget}
                />
              ))}
              {localWishes.length < 5 && (!addOpen || !isDesktop) && (
                <li>{addButton}</li>
              )}
              {localWishes.length < 5 && addFormMounted && (
                <li
                  className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                    addFormShown
                      ? "grid-rows-[1fr] opacity-100"
                      : "grid-rows-[0fr] opacity-0"
                  }`}
                >
                  <div className="overflow-hidden" inert={!addFormShown}>
                    {addForm}
                  </div>
                </li>
              )}
            </ul>
          </SortableContext>
        </DndContext>
      )}
      {reorderError && (
        <p className="text-sm text-red-600">{reorderError}</p>
      )}

      {localWishes.length >= 5 ? (
        <p className="text-sm text-muted">
          Osiągnięto limit — usuń któreś życzenie, aby dodać nowe
        </p>
      ) : (
        <>
          {localWishes.length === 0 && (
            <div className="flex flex-col gap-2">
              {(!addOpen || !isDesktop) && addButton}
              {addFormMounted && (
                <div
                  className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                    addFormShown
                      ? "grid-rows-[1fr] opacity-100"
                      : "grid-rows-[0fr] opacity-0"
                  }`}
                >
                  <div className="overflow-hidden" inert={!addFormShown}>
                    {addForm}
                  </div>
                </div>
              )}
            </div>
          )}
          {!isDesktop && (
            <BottomSheet open={addOpen} onClose={() => setAddOpen(false)}>
              {addForm}
            </BottomSheet>
          )}
        </>
      )}

      <hr className="border-line" />

      <div>
        <h3 className="text-base font-semibold">Temat Twojego prezentu</h3>
        <p className="mt-1 text-sm text-muted">
          {themeLocked
            ? `Temat prezentu jest zablokowany: ${themeLockReason ?? "losowanie się już odbyło"}.`
            : "Osoba, która Cię wylosuje, kupi prezent związany z tym tematem."}
        </p>
      </div>

      <form action={saveThemeAction} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="theme-input"
            className="text-[13px] font-medium text-faint"
          >
            Temat
          </label>
          <div className="relative">
            <input
              id="theme-input"
              name="theme"
              value={themeValue}
            onChange={(e) => setThemeValue(e.target.value)}
            required
            maxLength={300}
            readOnly={themeLocked}
            onKeyDown={(e) => {
              if (themeLocked && e.key === "Enter") e.preventDefault();
            }}
            placeholder={
              themeLocked
                ? "Temat zablokowany"
                : "np. coś ciepłego na zimowe wieczory"
            }
            autoComplete="off"
              className={`w-full rounded-xl border border-input-line px-3.5 py-2.5 text-sm placeholder:text-placeholder ${
                themeLocked ? "bg-mist pr-10 text-faint" : "bg-surface text-ink"
              }`}
            />
            {themeLocked && (
              <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-faint">
                <LockIcon />
              </span>
            )}
          </div>
        </div>
        <p className="text-sm text-muted">
          Budżet na prezent tematyczny: do {themeBudget} zł
        </p>
        {!themeLocked && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={savingTheme || themeValue.trim() === (theme ?? "")}
              aria-live="polite"
              className="w-fit inline-flex min-w-[136px] items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:bg-sage-150 disabled:text-accent-deep disabled:hover:bg-sage-150"
            >
              {savingTheme ? (
                <>
                  <SpinnerIcon />
                  Zapisuję…
                </>
              ) : themeValue.trim() === theme && theme != null ? (
                <>
                  <CheckIcon />
                  Zapisano
                </>
              ) : (
                "Zapisz temat"
              )}
            </button>
            <button
              type="button"
              onClick={drawTheme}
              disabled={savingTheme}
              className="w-fit inline-flex min-w-[184px] items-center justify-center gap-2 rounded-xl border border-input-line bg-surface px-4 py-2 text-sm font-medium hover:bg-mist disabled:opacity-50"
            >
              <DiceIcon />
              Podpowiedz temat
            </button>
          </div>
        )}
        {!themeState.ok && themeState.error && (
          <p className="text-sm text-red-600">{themeState.error}</p>
        )}
      </form>

      <div
        aria-live="polite"
        className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2"
      >
        {undoWish && (
          <div className="flex items-center gap-3 rounded-xl bg-ink px-4 py-2.5 text-sm text-white shadow-lg dark:bg-surface dark:text-foreground">
            Usunięto
            <button
              type="button"
              onClick={handleUndo}
              className="font-semibold underline underline-offset-2 hover:text-cream"
            >
              Cofnij
            </button>
          </div>
        )}
      </div>

      {!isDesktop && editingWish && (
        <BottomSheet open onClose={() => setEditingId(null)}>
          <EditWishForm
            wish={editingWish}
            editText={editText}
            editLink={editLink}
            editPrice={editPrice}
            setEditText={setEditText}
            setEditLink={setEditLink}
            setEditPrice={setEditPrice}
            editWishAction={editWishAction}
            pending={editPending}
            editState={editState}
            cancelEdit={() => setEditingId(null)}
            listBudget={listBudget}
          />
        </BottomSheet>
      )}

      <ConfirmDialog state={clearConfirm} onClose={() => setClearConfirm(null)} />

      {!isDesktop && (
        <BottomSheet
          open={!!menuWish}
          onClose={() => setMenuWish(null)}
          title={menuWish?.text}
          closeOnBackdrop
        >
          {menuActions}
        </BottomSheet>
      )}
      {isDesktop && (
        <Presence
          open={!!menuWish}
          className="fixed inset-0 z-50 flex items-end justify-center p-4"
          onClick={() => setMenuWish(null)}
          backdrop
          sheetClassName="relative w-full max-w-xs"
          sheetOnClick={(e) => e.stopPropagation()}
        >
          {menuWish && (
            <div className="rounded-2xl bg-surface p-4 shadow-lg">
              <p className="mb-3 truncate text-sm font-semibold text-ink">
                {menuWish.text}
              </p>
              {menuActions}
            </div>
          )}
        </Presence>
      )}
    </div>
  );
}

function SortableWishItem({
  wish,
  index,
  isEditing,
  editText,
  editLink,
  editPrice,
  setEditText,
  setEditLink,
  setEditPrice,
  editWishAction,
  editingWish,
  editState,
  cancelEdit,
  onMenu,
  listBudget,
}: {
  wish: Wish;
  index: number;
  isEditing: boolean;
  editText: string;
  editLink: string;
  editPrice: string;
  setEditText: (v: string) => void;
  setEditLink: (v: string) => void;
  setEditPrice: (v: string) => void;
  editWishAction: (formData: FormData) => void;
  editingWish: boolean;
  editState: ActionResult;
  cancelEdit: () => void;
  onMenu: (wish: Wish) => void;
  listBudget: number;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: wish.id, disabled: isEditing });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  if (isEditing) {
    return (
      <li
        ref={setNodeRef}
        style={style}
        className="flex flex-col gap-3 rounded-[10px] bg-mist p-[10px] md:p-3"
      >
        <EditWishForm
          wish={wish}
          editText={editText}
          editLink={editLink}
          editPrice={editPrice}
          setEditText={setEditText}
          setEditLink={setEditLink}
          setEditPrice={setEditPrice}
          editWishAction={editWishAction}
          pending={editingWish}
          editState={editState}
          cancelEdit={cancelEdit}
          listBudget={listBudget}
        />
      </li>
    );
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`flex min-h-16 items-center gap-2 rounded-[10px] bg-mist p-[10px] md:p-3 transition-colors hover:bg-sage-100 ${
        isDragging ? "relative z-10 opacity-50" : ""
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Przesuń życzenie: ${wish.text}`}
        title="Przesuń"
        className="group/grip flex h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-muted transition-colors duration-150 pointer-fine:hover:text-ink active:cursor-grabbing"
      >
        <span className="inline-flex motion-reduce:animate-none pointer-fine:group-hover/grip:animate-[grip-nudge_350ms_ease-out]">
          <GripIcon />
        </span>
      </button>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">
          <span className="select-none font-normal text-muted">
            {index + 1}.
          </span>{" "}
          {wish.text}
        </p>
        {(wish.price != null || wish.link) && (
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs">
            {wish.price != null && (
              <span className="font-medium tabular-nums text-[#15251b] dark:text-ink">
                {formatPrice(wish.price)}
              </span>
            )}
            {wish.link && (
              <a
                href={wish.link}
                target="_blank"
                rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-semibold text-[#14532d] pointer-fine:hover:underline dark:text-list-ink"
        >
          Zobacz
          <ExternalLinkIcon />
        </a>
            )}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={() => onMenu(wish)}
        aria-label={`Opcje życzenia: ${wish.text}`}
        className="group/btn flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted transition-colors duration-150 pointer-fine:hover:text-ink"
      >
        <span className="inline-flex transition-transform duration-150 ease-out pointer-fine:group-hover/btn:scale-[1.2] motion-reduce:transition-none">
          <MoreIcon />
        </span>
      </button>
    </li>
  );
}

function EditWishForm({
  wish,
  editText,
  editLink,
  editPrice,
  setEditText,
  setEditLink,
  setEditPrice,
  editWishAction,
  pending,
  editState,
  cancelEdit,
  listBudget,
}: {
  wish: Wish;
  editText: string;
  editLink: string;
  editPrice: string;
  setEditText: (v: string) => void;
  setEditLink: (v: string) => void;
  setEditPrice: (v: string) => void;
  editWishAction: (formData: FormData) => void;
  pending: boolean;
  editState: ActionResult;
  cancelEdit: () => void;
  listBudget: number;
}) {
  const editPriceRef = useRef<HTMLInputElement>(null);
  const editParsed = parsePrice(editPrice);
  const oldGrosze = wish.price != null ? Math.round(wish.price * 100) : null;
  const editOverBudget =
    editParsed.kind === "value" &&
    editParsed.grosze !== oldGrosze &&
    editParsed.grosze > listBudget * 100;

  return (
    <form
      action={(formData) => {
        formData.set("id", String(wish.id));
        editWishAction(formData);
      }}
      onSubmit={(e) => {
        if (editOverBudget) {
          e.preventDefault();
          editPriceRef.current?.focus();
        }
      }}
      className="flex flex-col gap-3"
    >
      <h4 className="text-sm font-semibold text-ink">Edytuj życzenie</h4>
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`wish-edit-text-${wish.id}`}
          className="text-[13px] font-medium text-faint"
        >
          Życzenie
        </label>
        <input
          id={`wish-edit-text-${wish.id}`}
          name="text"
          value={editText}
          onChange={(e) => setEditText(e.target.value)}
          required
          maxLength={500}
          autoComplete="off"
          className="w-full rounded-xl border border-input-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-placeholder"
        />
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex flex-1 flex-col gap-1.5">
          <label
            htmlFor={`wish-edit-link-${wish.id}`}
            className="text-[13px] font-medium text-faint"
          >
            Link (opcjonalnie)
          </label>
          <LinkPasteField
            id={`wish-edit-link-${wish.id}`}
            name="link"
            value={editLink}
            onChange={setEditLink}
          />
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-[140px]">
          <label
            htmlFor={`wish-edit-price-${wish.id}`}
            className="text-[13px] font-medium text-faint"
          >
            Cena (zł)
          </label>
          <input
            id={`wish-edit-price-${wish.id}`}
            ref={editPriceRef}
            name="price"
            type="text"
            inputMode="decimal"
            value={editPrice}
            onChange={(e) => setEditPrice(e.target.value)}
            placeholder="np. 49,99"
            autoComplete="off"
            aria-invalid={editOverBudget || undefined}
            aria-describedby={
              editOverBudget
                ? `wish-price-error-${wish.id} wish-budget-hint-${wish.id}`
                : `wish-budget-hint-${wish.id}`
            }
            className="w-full rounded-xl border border-input-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-placeholder"
          />
        </div>
      </div>
      <p
        id={`wish-budget-hint-${wish.id}`}
        className="text-sm text-muted"
      >
        Budżet na prezent z listy: do {listBudget} zł
      </p>
      {editOverBudget && (
        <p
          id={`wish-price-error-${wish.id}`}
          role="alert"
          className="text-sm font-medium text-danger"
        >
          {budgetError(listBudget)}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-w-[152px] items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:bg-sage-150 disabled:text-accent-deep disabled:hover:bg-sage-150"
        >
          {pending ? (
            <>
              <SpinnerIcon />
              Zapisywanie…
            </>
          ) : (
            "Zapisz zmiany"
          )}
        </button>
        <button
          type="button"
          onClick={cancelEdit}
          disabled={pending}
          className="rounded-xl border border-input-line bg-surface px-4 py-2 text-sm font-medium hover:bg-mist disabled:opacity-50"
        >
          Anuluj
        </button>
      </div>
      {!editState.ok && editState.error && (
        <p className="text-sm text-red-600">{editState.error}</p>
      )}
    </form>
  );
}

function GripIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
    >
      <circle cx="9" cy="6" r="2" fill="currentColor" />
      <circle cx="9" cy="12" r="2" fill="currentColor" />
      <circle cx="9" cy="18" r="2" fill="currentColor" />
      <circle cx="15" cy="6" r="2" fill="currentColor" />
      <circle cx="15" cy="12" r="2" fill="currentColor" />
      <circle cx="15" cy="18" r="2" fill="currentColor" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="5" cy="12" r="1.6" fill="currentColor" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
      <circle cx="19" cy="12" r="1.6" fill="currentColor" />
    </svg>
  );
}

function ArrowUpIcon() {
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
      <path d="M12 19V5" />
      <path d="M5 12l7-7 7 7" />
    </svg>
  );
}

function ArrowDownIcon() {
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
      <path d="M12 5v14" />
      <path d="M19 12l-7 7-7-7" />
    </svg>
  );
}

function ArrowToTopIcon() {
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
      <path d="M5 4h14" />
      <path d="M12 20V9" />
      <path d="M8 13l4-4 4 4" />
    </svg>
  );
}

function ArrowToBottomIcon() {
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
      <path d="M5 20h14" />
      <path d="M12 4v11" />
      <path d="M8 11l4 4 4-4" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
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
      width="15"
      height="15"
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

function CheckIcon() {
  return (
    <svg
      width="14"
      height="14"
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
  );
}

function SpinnerIcon() {
  return (
    <svg
      width="14"
      height="14"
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

function PlusCircleIcon() {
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
      <circle cx="12" cy="12" r="10" />
      <path d="M8 12h8" />
      <path d="M12 8v8" />
    </svg>
  );
}

function DiceIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <circle cx="8.5" cy="8.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="8.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="8.5" cy="15.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="15.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function PencilIcon() {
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
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function TrashIcon() {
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
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  );
}
