"use client";

import {
  useRef,
  useState,
  useActionState,
  useTransition,
  type ChangeEvent,
} from "react";

import {
  deleteAvatar,
  saveName,
  uploadAvatar,
  type ActionResult,
} from "@/app/actions";
import { AvatarCropDialog } from "@/components/avatar-crop-dialog";

const empty: ActionResult = { ok: false };

export function ProfileMenuSection({
  firstName,
  lastName,
  hasUpload,
  tone = "dark",
}: {
  firstName: string;
  lastName: string;
  hasUpload: boolean;
  tone?: "dark" | "light";
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(saveName, empty);
  const [firstNameValue, setFirstNameValue] = useState(firstName);
  const [lastNameValue, setLastNameValue] = useState(lastName);
  const nameChanged =
    firstNameValue.trim() !== firstName || lastNameValue.trim() !== lastName;
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, startBusy] = useTransition();
  const [deleting, startDeleting] = useTransition();
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);

  const isDark = tone === "dark";

  const inputCls = isDark
    ? "w-full rounded-lg border border-cream/20 bg-white/10 px-3 py-2 text-sm text-cream placeholder:text-cream/40"
    : "w-full rounded-lg border border-input-line bg-input-bg px-3 py-2 text-sm text-ink";
  const btnPrimary = isDark
    ? "bg-accent text-white hover:bg-accent/90 disabled:bg-white/20 disabled:text-cream/60"
    : "bg-accent text-white hover:bg-accent/90 disabled:bg-sage-150 disabled:text-accent-deep";
  const linkCls = isDark
    ? "text-accent hover:underline"
    : "text-accent-deep hover:underline";
  const dangerCls = isDark
    ? "text-[#e0685c] hover:underline"
    : "text-danger hover:underline";

  function handleAvatarFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setAvatarError(null);
    setCropFile(file);
  }

  function handleCropSave(cropped: File) {
    startBusy(async () => {
      const fd = new FormData();
      fd.append("avatar", cropped);
      const res = await uploadAvatar(empty, fd);
      if (res.ok) setCropFile(null);
      else setAvatarError(res.error ?? "Nie udało się zapisać zdjęcia.");
    });
  }

  function handleDeleteAvatar() {
    setAvatarError(null);
    startDeleting(async () => {
      const res = await deleteAvatar(empty, new FormData());
      if (!res.ok) setAvatarError(res.error ?? "Nie udało się usunąć zdjęcia.");
    });
  }

  return (
    <div className="px-1.5 py-0.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm ${
          isDark ? "text-cream hover:bg-white/10" : "text-ink hover:bg-mist"
        }`}
      >
        <span>Twoje dane</span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        >
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="flex flex-col gap-2.5 px-3 pb-3 pt-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy || deleting || pending}
              className={`text-sm font-medium disabled:opacity-50 ${linkCls}`}
            >
              Zmień zdjęcie
            </button>
            {hasUpload && (
              <button
                type="button"
                onClick={handleDeleteAvatar}
                disabled={busy || deleting || pending}
                className={`inline-flex items-center gap-1.5 text-sm disabled:opacity-50 ${dangerCls}`}
              >
                {deleting ? "Usuwanie…" : "Usuń"}
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleAvatarFile}
          />
          {avatarError && (
            <p className="text-xs text-red-400">{avatarError}</p>
          )}
          {cropFile && (
            <AvatarCropDialog
              file={cropFile}
              busy={busy}
              onClose={() => setCropFile(null)}
              onSave={handleCropSave}
            />
          )}
          <form action={formAction} className="flex flex-col gap-2">
            <input
              name="first_name"
              value={firstNameValue}
              onChange={(e) => setFirstNameValue(e.target.value)}
              required
              maxLength={50}
              aria-label="Imię"
              placeholder="Imię"
              className={inputCls}
            />
            <input
              name="last_name"
              value={lastNameValue}
              onChange={(e) => setLastNameValue(e.target.value)}
              maxLength={50}
              aria-label="Nazwisko"
              placeholder="Nazwisko (opcjonalnie)"
              className={inputCls}
            />
            <button
              type="submit"
              disabled={pending || busy || !nameChanged}
              className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-60 ${btnPrimary}`}
            >
              {pending ? "Zapisuję…" : "Zapisz"}
            </button>
            {!state.ok && state.error && (
              <p className="text-xs text-red-400">{state.error}</p>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
