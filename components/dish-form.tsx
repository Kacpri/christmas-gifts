"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useActionState,
  type MouseEvent,
  type ReactNode,
} from "react";

import {
  addDish,
  editDish,
  removeDish,
  restoreDish,
  type ActionResult,
} from "@/app/actions";
import { createClient } from "@/lib/supabase/client";
import { useMediaQuery } from "@/lib/use-media-query";
import { useCollapse } from "@/lib/use-collapse";
import { Avatar } from "@/components/avatar";
import { Select } from "@/components/select";
import { BottomSheet } from "@/components/bottom-sheet";
import { ConfirmDialog, type ConfirmState } from "@/components/confirm-dialog";
import {
  DISH_CATEGORIES,
  dishCategoryBadge,
  dishCategoryLabel,
  type DishCategory,
} from "@/lib/dishes";
import { capitalizeFirst, formatQuantity, plural } from "@/lib/format";

export type Dish = {
  id: number;
  name: string;
  category: DishCategory;
  author: string;
  authorAvatarUrl: string | null;
  isMine: boolean;
  quantity: string | null;
  likeCount: number;
  likedByMe: boolean;
};

type SortField = "time" | "name" | "person" | "category" | "likes";
type SortDir = "asc" | "desc";

const empty: ActionResult = { ok: false };
const PER_PAGE_DESKTOP = 10;
const PER_PAGE_MOBILE = 8;
const PER_PAGE_OPTIONS = [
  { value: String(PER_PAGE_DESKTOP), label: String(PER_PAGE_DESKTOP) },
  { value: "15", label: "15" },
  { value: "20", label: "20" },
  { value: "all", label: "Wszystkie" },
];

const CATEGORY_OPTIONS = DISH_CATEGORIES.map((c) => ({
  value: c.value,
  label: c.label,
  icon: <DishCategoryIcon category={c.value} />,
}));

const SORT_OPTIONS: { value: SortField; label: string; icon: ReactNode }[] = [
  { value: "time", label: "Czas dodania", icon: <ClockIcon /> },
  { value: "name", label: "Nazwa", icon: <TypeIcon /> },
  { value: "person", label: "Osoba", icon: <UserIcon /> },
  { value: "category", label: "Kategoria", icon: <TagIcon /> },
  { value: "likes", label: "Polubienia", icon: <HeartIcon /> },
];

const DEFAULT_DIR: Record<SortField, SortDir> = {
  time: "desc",
  name: "asc",
  person: "asc",
  category: "asc",
  likes: "desc",
};

const CATEGORY_ORDER: Record<string, number> = Object.fromEntries(
  DISH_CATEGORIES.map((c, i) => [c.value, i])
);

function compareDishes(a: Dish, b: Dish, field: SortField): number {
  switch (field) {
    case "time":
      return a.id - b.id;
    case "name":
      return a.name.localeCompare(b.name, "pl");
    case "person":
      return a.author.localeCompare(b.author, "pl");
    case "category":
      return CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category];
    case "likes":
      return a.likeCount - b.likeCount;
  }
}

export function DishForm({
  dishes,
  narrow = false,
  onAnimState,
}: {
  dishes: Dish[];
  narrow?: boolean;
  onAnimState?: (on: boolean) => void;
}) {
  const [addState, addAction, adding] = useActionState(addDish, empty);
  const [editState, editAction, editing] = useActionState(editDish, empty);
  const [query, setQuery] = useState("");
  const [personFilter, setPersonFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [addCategory, setAddCategory] = useState<DishCategory | "">("");
  const [sortField, setSortField] = useState<SortField>("time");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(1);
  const [perPageChoice, setPerPageChoice] = useState(String(PER_PAGE_DESKTOP));
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editQuantity, setEditQuantity] = useState("");
  const [editCategory, setEditCategory] = useState<DishCategory>("glowne");
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [removedIds, setRemovedIds] = useState<Record<number, boolean>>({});
  const [undoDish, setUndoDish] = useState<Dish | null>(null);

  useEffect(() => {
    if (!undoDish) return;
    const t = setTimeout(() => setUndoDish(null), 5000);
    return () => clearTimeout(t);
  }, [undoDish]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addQuantity, setAddQuantity] = useState("");
  const [clearConfirm, setClearConfirm] = useState<ConfirmState | null>(null);
  const addFormRef = useRef<HTMLFormElement>(null);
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
  const [mobileMenuDish, setMobileMenuDish] = useState<Dish | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  const pendingScrollRef = useRef<number | null>(null);
  const [likeOverrides, setLikeOverrides] = useState<
    Record<number, { likedByMe: boolean; likeCount: number }>
  >({});

  function startLongPress(dish: Dish) {
    longPressFired.current = false;
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      longPressFired.current = true;
      setMobileMenuDish(dish);
      window.setTimeout(() => {
        longPressFired.current = false;
      }, 400);
    }, 500);
  }

  function cancelLongPress() {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  useEffect(() => {
    setLikeOverrides({});
  }, [dishes]);

  function handleLike(dish: Dish) {
    const prev = likeOverrides[dish.id] ?? {
      likedByMe: dish.likedByMe,
      likeCount: dish.likeCount,
    };
    const next = {
      likedByMe: !prev.likedByMe,
      likeCount: prev.likeCount + (prev.likedByMe ? -1 : 1),
    };
    setLikeOverrides((o) => ({ ...o, [dish.id]: next }));
    createClient()
      .rpc("toggle_dish_like", { p_dish_id: dish.id })
      .then(({ error }) => {
        if (error) {
          setLikeOverrides((o) => ({ ...o, [dish.id]: prev }));
        }
      });
  }

  useEffect(() => {
    if (editState.ok) setEditingId(null);
  }, [editState]);

  useEffect(() => {
    if (addState.ok) {
      setAddCategory("");
      setAddName("");
      setAddQuantity("");
      setAddOpen(false);
    }
  }, [addState]);

  useEffect(() => {
    if (addFormShown) {
      addFormRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [addFormShown]);

  const authors = useMemo(
    () =>
      Array.from(new Set(dishes.map((d) => d.author))).sort((a, b) =>
        a.localeCompare(b, "pl")
      ),
    [dishes]
  );

  const avatarByAuthor = new Map(dishes.map((d) => [d.author, d.authorAvatarUrl]));
  const personOptions = [
    { value: "all", label: "Wszyscy" },
    ...authors.map((a) => ({
      value: a,
      label: a,
      icon: <Avatar name={a} src={avatarByAuthor.get(a) ?? null} size={20} />,
    })),
  ];
  const categoryFilterOptions = [
    { value: "all", label: "Wszystkie" },
    ...CATEGORY_OPTIONS,
  ];

  const q = query.trim().toLowerCase();
  const filtered = dishes
    .filter((d) => !removedIds[d.id])
    .filter((d) => {
      if (q && !d.name.toLowerCase().includes(q)) return false;
      if (personFilter !== "all" && d.author !== personFilter) return false;
      if (categoryFilter !== "all" && d.category !== categoryFilter)
        return false;
      return true;
    })
    .sort((a, b) => {
      const base = compareDishes(a, b, sortField);
      return sortDir === "asc" ? base : -base;
    });

  const perPage = isDesktop
    ? perPageChoice === "all"
      ? Math.max(1, filtered.length)
      : Number(perPageChoice)
    : PER_PAGE_MOBILE;

  const filterActive =
    q !== "" || personFilter !== "all" || categoryFilter !== "all";

  function clearFilters() {
    setQuery("");
    setPersonFilter("all");
    setCategoryFilter("all");
    setPage(1);
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice(
    (currentPage - 1) * perPage,
    currentPage * perPage
  );

  function startEdit(dish: Dish) {
    setEditingId(dish.id);
    setEditName(dish.name);
    setEditQuantity(dish.quantity ?? "");
    setEditCategory(dish.category);
  }

  function handleRemove(dish: Dish) {
    setConfirm({
      message: `Usunąć potrawę „${capitalizeFirst(dish.name)}"?`,
      confirmLabel: "Usuń",
      tone: "danger",
      onConfirm: () => {
        setRemovedIds((prev) => ({ ...prev, [dish.id]: true }));
        setUndoDish(dish);
        const fd = new FormData();
        fd.set("id", String(dish.id));
        removeDish(fd).then((res) => {
          if (!res.ok) {
            setRemovedIds((prev) => {
              if (!(dish.id in prev)) return prev;
              const next = { ...prev };
              delete next[dish.id];
              return next;
            });
            setUndoDish(null);
          }
        });
      },
    });
  }

  function handleUndoDish() {
    if (!undoDish) return;
    setRemovedIds((prev) => {
      if (!(undoDish.id in prev)) return prev;
      const next = { ...prev };
      delete next[undoDish.id];
      return next;
    });
    const fd = new FormData();
    fd.set("name", undoDish.name);
    fd.set("category", undoDish.category);
    fd.set("quantity", undoDish.quantity ?? "");
    restoreDish(fd);
    setUndoDish(null);
  }

  function handleSortField(v: string) {
    const f = v as SortField;
    setSortField(f);
    setSortDir(DEFAULT_DIR[f]);
    setPage(1);
  }

  function toggleSortDir() {
    setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    setPage(1);
  }

  function changePage(next: number) {
    pendingScrollRef.current = window.scrollY;
    setPage(next);
  }

  useEffect(() => {
    const saved = pendingScrollRef.current;
    if (saved == null) return;
    pendingScrollRef.current = null;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.scrollTo({ top: saved });
      });
    });
  }, [page]);

  const editingDish =
    editingId != null ? dishes.find((d) => d.id === editingId) ?? null : null;

  const addButton = (
    <button
      type="button"
      onClick={() => setAddOpen(true)}
      aria-expanded={false}
      className="flex w-full items-center justify-center gap-2 rounded-[10px] border border-dashed border-input-line bg-surface px-3 py-2.5 text-sm font-medium text-ink hover:bg-mist"
    >
      <PlusCircleIcon />
      Dodaj potrawę
    </button>
  );

  const addForm = (
    <form
      ref={addFormRef}
      action={addAction}
      className="flex flex-col gap-3 rounded-[10px] bg-mist p-3 scroll-mt-[52px] md:scroll-mt-[61px]"
    >
      <h4 className="text-sm font-semibold text-ink">Dodaj potrawę</h4>
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="dish-add-name"
          className="text-[13px] font-medium text-faint"
        >
          Nazwa
        </label>
        <input
          id="dish-add-name"
          name="name"
          value={addName}
          onChange={(e) => setAddName(e.target.value)}
          required
          maxLength={120}
          placeholder="Co przynosisz? (np. szarlotka)"
          autoComplete="off"
          className="w-full rounded-xl border border-input-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-placeholder"
        />
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex flex-1 flex-col gap-1.5">
          <label
            htmlFor="dish-add-category"
            className="text-[13px] font-medium text-faint"
          >
            Kategoria
          </label>
          <Select
            id="dish-add-category"
            name="category"
            value={addCategory}
            onChange={(v) => setAddCategory(v as DishCategory)}
            options={CATEGORY_OPTIONS}
            direction="up"
            scrollable={false}
            leadingIcon={<TagIcon />}
            placeholder="Wybierz kategorię"
            className="w-full"
          />
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-[180px]">
          <label
            htmlFor="dish-add-quantity"
            className="text-[13px] font-medium text-faint"
          >
            Ilość
          </label>
          <input
            id="dish-add-quantity"
            name="quantity"
            value={addQuantity}
            onChange={(e) => setAddQuantity(e.target.value)}
            maxLength={12}
            placeholder="np. 2 kg"
            autoComplete="off"
            className="w-full rounded-xl border border-input-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-placeholder"
          />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={adding || addCategory === ""}
          className="inline-flex min-w-[152px] items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:bg-sage-150 disabled:text-accent-deep disabled:hover:bg-sage-150"
        >
          {adding ? (
            <>
              <SpinnerIcon />
              Dodawanie…
            </>
          ) : (
            <>
              <PlusCircleIcon />
              Dodaj potrawę
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => setAddOpen(false)}
          disabled={adding}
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
                  setAddName("");
                  setAddQuantity("");
                  setAddCategory("");
                },
              })
            }
            disabled={
              adding || (!addName && !addQuantity && addCategory === "")
            }
            className="rounded-xl border border-input-line bg-surface px-4 py-2 text-sm font-medium hover:bg-mist disabled:opacity-50"
          >
            Wyczyść
          </button>
        )}
      </div>
      {!addState.ok && addState.error && (
        <p className="text-sm text-red-600">{addState.error}</p>
      )}
    </form>
  );

  const editForm = editingDish ? (
    <form
      action={(formData) => {
        formData.set("id", String(editingDish.id));
        editAction(formData);
      }}
      className="flex flex-col gap-3"
    >
      <h4 className="text-sm font-semibold text-ink">Edytuj potrawę</h4>
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="dish-edit-name"
          className="text-[13px] font-medium text-faint"
        >
          Nazwa
        </label>
        <input
          id="dish-edit-name"
          name="name"
          value={editName}
          onChange={(e) => setEditName(e.target.value)}
          required
          maxLength={120}
          autoComplete="off"
          className="w-full rounded-xl border border-input-line bg-surface px-3 py-2 text-sm text-ink"
        />
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex w-full flex-col gap-1.5 sm:w-[150px]">
          <label
            htmlFor="dish-edit-quantity"
            className="text-[13px] font-medium text-faint"
          >
            Ilość
          </label>
          <input
            id="dish-edit-quantity"
            name="quantity"
            value={editQuantity}
            onChange={(e) => setEditQuantity(e.target.value)}
            maxLength={12}
            placeholder="np. 2 kg"
            autoComplete="off"
            className="w-full rounded-xl border border-input-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-placeholder"
          />
        </div>
        <div className="flex flex-1 flex-col gap-1.5">
          <label
            htmlFor="dish-edit-category"
            className="text-[13px] font-medium text-faint"
          >
            Kategoria
          </label>
          <Select
            id="dish-edit-category"
            name="category"
            value={editCategory}
            onChange={(v) => setEditCategory(v as DishCategory)}
            options={CATEGORY_OPTIONS}
            scrollable={false}
            className="w-full"
          />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={editing}
          className="inline-flex min-w-[132px] items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:bg-sage-150 disabled:text-accent-deep disabled:hover:bg-sage-150"
        >
          {editing ? (
            <>
              <SpinnerIcon />
              Zapisywanie…
            </>
          ) : (
            "Zapisz"
          )}
        </button>
        <button
          type="button"
          onClick={() => setEditingId(null)}
          disabled={editing}
          className="rounded-xl border border-input-line bg-surface px-4 py-2 text-sm font-medium hover:bg-mist disabled:opacity-50"
        >
          Anuluj
        </button>
      </div>
      {!editState.ok && editState.error && (
        <p className="text-sm text-red-600">{editState.error}</p>
      )}
    </form>
  ) : null;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="text-sm text-muted">
          Wspólna lista potraw — każdy dodaje to, co przynosi.
        </p>
        <div className="mt-2 flex flex-col">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <span
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                aria-hidden
              >
                <SearchIcon />
              </span>
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Szukaj potrawy…"
                aria-label="Szukaj potrawy"
                autoComplete="off"
                className="w-full rounded-xl border border-input-line bg-surface py-2.5 pl-10 pr-3.5 text-sm text-ink placeholder:text-placeholder"
              />
            </div>
            {isDesktop && (
              <Select
                leadingIcon={<RowsIcon />}
                value={perPageChoice}
                onChange={(v) => {
                  setPerPageChoice(v);
                  setPage(1);
                }}
                options={PER_PAGE_OPTIONS}
                scrollable={false}
                className="w-36 shrink-0"
              />
            )}
            <button
              type="button"
              onClick={() => setFiltersOpen((o) => !o)}
              aria-expanded={filtersOpen}
              aria-label={filtersOpen ? "Ukryj filtry" : "Pokaż filtry"}
              className={`relative flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border ${
                filtersOpen
                  ? "border-accent bg-mist text-ink"
                  : "border-input-line bg-surface text-muted hover:bg-mist"
              }`}
            >
              <FunnelIcon />
              {(personFilter !== "all" || categoryFilter !== "all") && (
                <span
                  className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent"
                  aria-hidden
                />
              )}
            </button>
          </div>
          <div
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
              filtersOpen
                ? "grid-rows-[1fr] opacity-100"
                : "grid-rows-[0fr] opacity-0"
            }`}
          >
            <div className="overflow-hidden" inert={!filtersOpen}>
              <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:flex-wrap">
            <Select
              leadingIcon={<UserIcon />}
              value={personFilter}
              onChange={(v) => {
                setPersonFilter(v);
                setPage(1);
              }}
              options={personOptions}
              className={narrow ? "w-full flex-1" : "w-full sm:w-44"}
            />
            <Select
              leadingIcon={<TagIcon />}
              value={categoryFilter}
              onChange={(v) => {
                setCategoryFilter(v);
                setPage(1);
              }}
              options={categoryFilterOptions}
              scrollable={false}
              className={narrow ? "w-full flex-1" : "w-full sm:w-44"}
            />
            <div
              className={
                narrow
                  ? "flex w-full items-center gap-1.5"
                  : "flex w-full items-center gap-1.5 sm:w-auto sm:min-w-[200px] sm:flex-1"
              }
            >
              <Select
                leadingIcon={<SortFieldIcon field={sortField} />}
                value={sortField}
                onChange={handleSortField}
                options={SORT_OPTIONS}
                className="flex-1"
              />
              <button
                type="button"
                onClick={toggleSortDir}
                aria-label="Odwróć kierunek sortowania"
                title={sortDir === "asc" ? "Rosnąco" : "Malejąco"}
                className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border border-input-line bg-surface text-muted hover:bg-mist"
              >
                  <SortDirIcon dir={sortDir} />
                </button>
                </div>
                </div>
            </div>
          </div>
        </div>
      </div>

      {filterActive && dishes.length > 0 && (
        <p className="text-xs text-muted">
          Pokazano {filtered.length} z {dishes.length}
        </p>
      )}

      {pageItems.length === 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="rounded-[10px] border border-dashed border-line bg-mist p-4 text-sm text-muted">
            {dishes.length === 0 ? (
              <p>Nikt jeszcze nie dodał potraw.</p>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <p>Nic nie znaleziono.</p>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-xl border border-input-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-mist"
                >
                  Wyczyść filtry
                </button>
              </div>
            )}
          </div>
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
      ) : (
        <>
          <ul className="flex flex-col gap-1.5">
            {pageItems.map((dish) => {
              const like =
                likeOverrides[dish.id] ?? {
                  likedByMe: dish.likedByMe,
                  likeCount: dish.likeCount,
                };
              return editingId === dish.id && isDesktop ? (
                <li
                  key={dish.id}
                  className="flex flex-col gap-2 rounded-[10px] bg-mist p-[10px] md:p-3"
                >
                  {editForm}
                </li>
              ) : (
              <li
                key={dish.id}
                className="group flex min-h-12 items-center gap-3 rounded-[10px] bg-mist px-[10px] md:px-3 py-2 transition-colors hover:bg-sage-100"
                onTouchStart={dish.isMine ? () => startLongPress(dish) : undefined}
                onTouchEnd={dish.isMine ? cancelLongPress : undefined}
                onTouchMove={dish.isMine ? cancelLongPress : undefined}
                onTouchCancel={dish.isMine ? cancelLongPress : undefined}
              >
                <span
                  title={dishCategoryLabel(dish.category)}
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${dishCategoryBadge(dish.category)}`}
                >
                  <DishCategoryIcon category={dish.category} />
                </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">
                      {capitalizeFirst(dish.name)}
                    </p>
                    <p className="flex items-center gap-1.5 text-xs text-muted">
                      {dish.isMine ? (
                        <span className="shrink-0 rounded bg-sage-100 px-1.5 py-0.5 text-[10px] font-semibold text-accent-deep dark:bg-sage-200 dark:text-list-ink">
                          Ty
                        </span>
                      ) : (
                        <span className="truncate">{dish.author}</span>
                      )}
                      {dish.quantity && (
                        <span className="truncate sm:hidden">
                          · {formatQuantity(dish.quantity)}
                        </span>
                      )}
                    </p>
                  </div>
                  <span className="hidden w-[72px] shrink-0 text-right text-sm text-muted sm:block">
                    {dish.quantity ? formatQuantity(dish.quantity) : ""}
                  </span>
                  <div className="flex w-8 shrink-0 items-center justify-end gap-0.5 md:w-[74px]">
                    <div
                      className={`flex w-full justify-end ${
                        dish.isMine ? "group-hover:hidden" : ""
                      }`}
                    >
                      <LikeButton
                        likedByMe={like.likedByMe}
                        likeCount={like.likeCount}
                        isDesktop={isDesktop}
                        onClick={(e) => {
                          if (longPressFired.current) {
                            e.preventDefault();
                            longPressFired.current = false;
                            return;
                          }
                          handleLike(dish);
                        }}
                      />
                    </div>
                    {dish.isMine && (
                      <div className="hidden items-center gap-0.5 group-hover:flex">
                        <button
                          type="button"
                          onClick={() => startEdit(dish)}
                          aria-label="Edytuj potrawę"
                          title="Edytuj"
                          className="group/btn flex h-9 w-9 items-center justify-center rounded-lg text-muted"
                        >
                          <span className="inline-flex transition-transform duration-150 ease-out pointer-fine:group-hover/btn:scale-[1.2] motion-reduce:transition-none">
                            <PencilIcon />
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemove(dish)}
                          aria-label="Usuń potrawę"
                          title="Usuń"
                          className="group/btn flex h-9 w-9 items-center justify-center rounded-lg text-danger"
                        >
                          <span className="inline-flex transition-transform duration-150 ease-out pointer-fine:group-hover/btn:scale-[1.2] motion-reduce:transition-none">
                            <TrashIcon />
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                  {dish.isMine && (
                    <button
                      type="button"
                      onClick={(e) => {
                        if (longPressFired.current) {
                          e.preventDefault();
                          longPressFired.current = false;
                          return;
                        }
                        setMobileMenuDish(dish);
                      }}
                      aria-label={`Opcje potrawy: ${dish.name}`}
                      title="Opcje"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-icon-hover [@media(hover:hover)]:hidden"
                    >
                      <MoreIcon />
                    </button>
                  )}
                </li>
              );
            })}
            {(!addOpen || !isDesktop) && <li>{addButton}</li>}
            {addFormMounted && (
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
            {totalPages > 1 &&
              pageItems.length < perPage &&
              Array.from({ length: perPage - pageItems.length }).map(
                (_, i) => (
                  <li
                    key={`ph-${i}`}
                    className="min-h-12 rounded-[10px] px-3 py-2"
                    aria-hidden
                  >
                    <div className="flex items-center gap-3">
                      <span className="h-8 w-8 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm leading-5">{"\u00A0"}</p>
                        <p className="text-xs leading-4">{"\u00A0"}</p>
                      </div>
                    </div>
                  </li>
                )
              )}
          </ul>

          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => changePage(Math.max(1, currentPage - 1))}
                disabled={currentPage === 1}
                className="flex items-center gap-1.5 rounded-lg border border-input-line bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:bg-mist disabled:opacity-50"
              >
                <PageArrowIcon dir="left" />
                {isDesktop && "Poprzednia"}
              </button>
              <span className="text-xs text-muted">
                {isDesktop
                  ? `Strona ${currentPage} z ${totalPages} · ${filtered.length} ${plural(filtered.length, [
                      "potrawa",
                      "potrawy",
                      "potraw",
                    ])}`
                  : `strona ${currentPage} z ${totalPages}`}
              </span>
              <button
                type="button"
                onClick={() => changePage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage === totalPages}
                className="flex items-center gap-1.5 rounded-lg border border-input-line bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:bg-mist disabled:opacity-50"
              >
                {isDesktop && "Następna"}
                <PageArrowIcon dir="right" />
              </button>
            </div>
          )}
        </>
      )}

      {!isDesktop && (
        <BottomSheet open={addOpen} onClose={() => setAddOpen(false)}>
          {addForm}
        </BottomSheet>
      )}
      {!isDesktop && editingDish && (
        <BottomSheet open onClose={() => setEditingId(null)}>
          {editForm}
        </BottomSheet>
      )}

      <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} />
      <ConfirmDialog
        state={clearConfirm}
        onClose={() => setClearConfirm(null)}
      />

      <div
        aria-live="polite"
        className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2"
      >
        {undoDish && (
          <div className="flex items-center gap-3 rounded-xl bg-ink px-4 py-2.5 text-sm text-white shadow-lg dark:bg-surface dark:text-foreground">
            Usunięto
            <button
              type="button"
              onClick={handleUndoDish}
              className="font-semibold underline underline-offset-2 hover:text-cream"
            >
              Cofnij
            </button>
          </div>
        )}
      </div>

      <BottomSheet
        open={!!mobileMenuDish}
        onClose={() => setMobileMenuDish(null)}
        title={mobileMenuDish ? capitalizeFirst(mobileMenuDish.name) : undefined}
        closeOnBackdrop
      >
        {mobileMenuDish && (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                startEdit(mobileMenuDish);
                setMobileMenuDish(null);
              }}
              className="flex items-center gap-2 rounded-xl border border-input-line bg-mist px-4 py-2.5 text-sm font-medium text-ink hover:bg-icon-hover"
            >
              <PencilIcon />
              Edytuj
            </button>
            <button
              type="button"
              onClick={() => {
                handleRemove(mobileMenuDish);
                setMobileMenuDish(null);
              }}
              className="flex items-center gap-2 rounded-xl border border-danger-soft bg-danger-soft px-4 py-2.5 text-sm font-medium text-danger hover:opacity-80"
            >
              <TrashIcon />
              Usuń
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuDish(null)}
              className="rounded-xl px-4 py-2 text-sm font-medium text-muted hover:bg-mist"
            >
              Anuluj
            </button>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}

function SortDirIcon({ dir }: { dir: SortDir }) {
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
      className={dir === "asc" ? "" : "rotate-180"}
      aria-hidden
    >
      <path d="M12 19V5" />
      <path d="M5 12l7-7 7 7" />
    </svg>
  );
}

function PageArrowIcon({ dir }: { dir: "left" | "right" }) {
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
      className={dir === "left" ? "rotate-180" : ""}
      aria-hidden
    >
      <path d="M5 12h14" />
      <path d="M12 5l7 7-7 7" />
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

function MoreIcon() {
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
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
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

function SearchIcon() {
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
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function UserIcon() {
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
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function TagIcon() {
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
      <path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
      <path d="M7.5 7.5h.01" />
    </svg>
  );
}

function ClockIcon() {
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
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function TypeIcon() {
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
      <polyline points="4 7 4 4 20 4 20 7" />
      <line x1="9" x2="15" y1="20" y2="20" />
      <line x1="12" x2="12" y1="4" y2="20" />
    </svg>
  );
}

function FunnelIcon() {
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
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  );
}

function RowsIcon() {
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
      <path d="M3 5h18" />
      <path d="M3 12h18" />
      <path d="M3 19h18" />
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

function HeartIcon({
  filled = false,
  className,
}: {
  filled?: boolean;
  className?: string;
}) {
  const path =
    "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z";
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path
        d={path}
        fill="none"
        className={`transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          filled ? "opacity-0" : "opacity-100"
        }`}
      />
      <path
        d={path}
        fill="currentColor"
        className={`transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          filled ? "opacity-100" : "opacity-0"
        }`}
      />
    </svg>
  );
}

function LikeButton({
  likedByMe,
  likeCount,
  onClick,
  isDesktop,
}: {
  likedByMe: boolean;
  likeCount: number;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  isDesktop: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const [pop, setPop] = useState(false);
  const clickedSinceHoverRef = useRef(false);
  const popTimerRef = useRef<number | null>(null);
  const freshHover = hovered && !clickedSinceHoverRef.current;
  const filled = likedByMe ? !freshHover : freshHover;
  const heart = (
    <span
      aria-hidden
      className={`inline-flex transition-[scale,color] duration-300 ease-out pointer-fine:group-hover/btn:scale-[1.2] motion-reduce:transition-none ${
        pop ? "heart-pop" : ""
      } ${likedByMe ? "text-danger" : "text-muted"}`}
    >
      <HeartIcon filled={filled} className="size-5" />
    </span>
  );
  const shared = {
    type: "button" as const,
    onClick: (e: MouseEvent<HTMLButtonElement>) => {
      clickedSinceHoverRef.current = true;
      if (!likedByMe) {
        setPop(true);
        if (popTimerRef.current) clearTimeout(popTimerRef.current);
        popTimerRef.current = window.setTimeout(() => setPop(false), 300);
      }
      onClick(e);
    },
    onMouseEnter: () => {
      clickedSinceHoverRef.current = false;
      setHovered(true);
    },
    onMouseLeave: () => setHovered(false),
    "aria-label": likedByMe ? "Odpolub potrawę" : "Polub potrawę",
    title: likedByMe ? "Odpolub" : "Polub",
  };
  return isDesktop ? (
    <button
      {...shared}
      className="group/btn flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm text-muted"
    >
      {heart}
      <span className="w-4 text-right tabular-nums text-xs">
        {likeCount > 0 ? (likeCount > 99 ? "99+" : likeCount) : ""}
      </span>
    </button>
  ) : (
    <button
      {...shared}
      className="group/btn flex h-8 w-8 shrink-0 flex-col items-center justify-start rounded-lg pt-1.5 text-muted"
    >
      {heart}
      {likeCount > 0 && (
        <span className="text-xs leading-none tabular-nums">
          {likeCount > 99 ? "99+" : likeCount}
        </span>
      )}
    </button>
  );
}

function SortFieldIcon({ field }: { field: SortField }) {
  if (field === "time") return <ClockIcon />;
  if (field === "name") return <TypeIcon />;
  if (field === "person") return <UserIcon />;
  return <TagIcon />;
}

function DishCategoryIcon({ category }: { category: DishCategory }) {
  let paths: ReactNode;
  switch (category) {
    case "zupa":
      paths = (
        <>
          <path d="M11.248 3c.273.1.808.53.747 1.36-.05.83-.938 1.2-.989 2.02-.06.78.333 1.24.727 1.62" />
          <path d="M16.252 3c.268.1.794.53.745 1.36-.06.83-.923 1.2-.993 2.02-.05.78.338 1.24.725 1.62" />
          <path d="M19.5 12 22 6" />
          <path d="M4 12a1 1 0 00-.99 1.133A9 9 0 0012 21a9 9 0 008.99-7.867A1 1 0 0020 12z" />
          <path d="M6.252 3c.268.1.794.53.745 1.36-.06.83-.923 1.2-.993 2.02-.05.78.338 1.24.735 1.62" />
          <path d="M7 21h10" />
        </>
      );
      break;
    case "przystawka":
      paths = (
        <>
          <path d="m2.37 11.223 8.372-6.777a2 2 0 0 1 2.516 0l8.371 6.777" />
          <path d="M21 15a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-5.25" />
          <path d="M3 15a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h9" />
          <path d="m6.67 15 6.13 4.6a2 2 0 0 0 2.8-.4l3.15-4.2" />
          <rect width="20" height="4" x="2" y="11" rx="1" />
        </>
      );
      break;
    case "ryby":
      paths = (
        <>
          <path d="M6.5 12c.94-3.46 4.94-6 8.5-6 3.56 0 6.06 2.54 7 6-.94 3.47-4.94 6-8.5 6-3.56 0-6.06-2.53-7-6Z" />
          <path d="M18 12v.5" />
          <path d="M16 17.93a9.77 9.77 0 0 1 0-11.86" />
          <path d="M7 10.67C7 8 5.58 5.97 2.73 5.5c-1 1.5-1 5 .23 6.5-1.24 1.5-1.24 5-.23 6.5C5.58 18.03 7 16 7 13.33" />
        </>
      );
      break;
    case "glowne":
      paths = (
        <>
          <path d="M15.4 15.63a7.875 6 135 1 1 6.23-6.23 4.5 3.43 135 0 0-6.23 6.23" />
          <path d="m8.29 12.71-2.6 2.6a2.5 2.5 0 1 0-1.65 4.65A2.5 2.5 0 1 0 8.7 18.3l2.59-2.59" />
        </>
      );
      break;
    case "dodatek":
      paths = (
        <>
          <path d="M19.496 12a2.5 2.5 0 00.399-2.214A2 2 0 0020.32 6.5 2 2 0 0019 3a2 2 0 00-1.5.68 2 2 0 00-3.287.424 2.5 2.5 0 00-3.189 2.06A3 3 0 0012 12l4-4" />
          <path d="M4 12a1 1 0 00-.99 1.133A9 9 0 0012 21a9 9 0 008.99-7.867A1 1 0 0020 12z" />
          <path d="M7 21h10" />
          <path d="M9.85 6.907A3.5 3.5 0 005.05 12" />
        </>
      );
      break;
    case "deser":
      paths = (
        <>
          <path d="m7 11 4.08 10.35a1 1 0 0 0 1.84 0L17 11" />
          <path d="M17 7A5 5 0 0 0 7 7" />
          <path d="M17 7a2 2 0 0 1 0 4H7a2 2 0 0 1 0-4" />
        </>
      );
      break;
    case "napoj":
      paths = (
        <>
          <path d="M5.116 4.104A1 1 0 0 1 6.11 3h11.78a1 1 0 0 1 .994 1.105L17.19 20.21A2 2 0 0 1 15.2 22H8.8a2 2 0 0 1-2-1.79z" />
          <path d="M6 12a5 5 0 0 1 6 0 5 5 0 0 0 6 0" />
        </>
      );
      break;
    default:
      paths = (
        <>
          <circle cx="12" cy="12" r="1" />
          <circle cx="19" cy="12" r="1" />
          <circle cx="5" cy="12" r="1" />
        </>
      );
  }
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
      {paths}
    </svg>
  );
}
