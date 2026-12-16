"use client";

import { useCallback, useEffect, useActionState, useRef, useState } from "react";

import { createErrorReport, type ActionResult } from "@/app/actions";
import { BottomSheet } from "@/components/bottom-sheet";
import { Lightbox } from "@/components/lightbox";
import { Presence } from "@/components/presence";
import { useMediaQuery } from "@/lib/use-media-query";

const empty: ActionResult = { ok: false };

export function ErrorReportForm({
  open,
  onClose,
  activePanel,
}: {
  open: boolean;
  onClose: () => void;
  activePanel: string | null;
}) {
  const [state, formAction, pending] = useActionState(createErrorReport, empty);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const isDesktop = useMediaQuery("(min-width: 768px)");

  const capture = useCallback(async () => {
    let el = activePanel
      ? document.getElementById(`panel-${activePanel}`)
      : null;
    if (!el) {
      let bestTop = Infinity;
      for (const p of document.querySelectorAll<HTMLElement>(
        '[id^="panel-"]'
      )) {
        const rect = p.getBoundingClientRect();
        if (rect.bottom > 0 && rect.top < bestTop) {
          bestTop = rect.top;
          el = p;
        }
      }
    }
    if (!el) return;
    setCapturing(true);
    try {
      const { domToBlob } = await import("modern-screenshot");
      const blob = await domToBlob(el, { scale: 2, type: "image/png" });
      setScreenshot(new File([blob], "screenshot.png", { type: "image/png" }));
    } catch {
      // błąd zrzutu ignorujemy — zgłoszenie bez obrazka
    } finally {
      setCapturing(false);
    }
  }, [activePanel]);

  const captureRef = useRef(capture);
  captureRef.current = capture;

  useEffect(() => {
    if (open) {
      setSent(false);
      setError(null);
      setScreenshot(null);
      setLightbox(false);
      void captureRef.current();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const { body, documentElement } = document;
    const prevBody = body.style.overflow;
    const prevHtml = documentElement.style.overflow;
    body.style.overflow = "hidden";
    documentElement.style.overflow = "hidden";
    return () => {
      body.style.overflow = prevBody;
      documentElement.style.overflow = prevHtml;
    };
  }, [open]);

  useEffect(() => {
    if (state.ok) {
      setSent(true);
      setError(null);
    } else if (state.error) {
      setError(state.error);
    }
  }, [state]);

  useEffect(() => {
    if (!screenshot) return;
    const url = URL.createObjectURL(screenshot);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [screenshot]);

  const body = sent ? (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        Dziękujemy! Zgłoszenie zostało wysłane do organizatora.
      </p>
      <button
        type="button"
        onClick={onClose}
        className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90"
      >
        Zamknij
      </button>
    </div>
  ) : (
    <form
      action={(formData) => {
        if (screenshot) formData.append("screenshot", screenshot);
        return formAction(formData);
      }}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="error-report-description"
          className="text-[13px] font-medium text-faint"
        >
          Opis problemu
        </label>
        <textarea
          id="error-report-description"
          name="description"
          required
          maxLength={500}
          rows={4}
          placeholder="Co się stało? (np. coś nie działa, nie wyświetla się)"
          autoComplete="off"
          className="w-full resize-none rounded-xl border border-input-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-placeholder"
        />
      </div>
      {screenshot && previewUrl ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setLightbox(true)}
            aria-label="Powiększ podgląd zrzutu"
            className="shrink-0 cursor-pointer rounded-lg border border-input-line"
          >
            <img
              src={previewUrl}
              alt="Podgląd zrzutu ekranu"
              className="h-20 w-20 rounded-lg object-cover"
            />
          </button>
          <div className="flex flex-col gap-1 text-left">
            <button
              type="button"
              onClick={() => void capture()}
              className="text-xs text-accent-deep hover:underline"
            >
              Zrób ponownie
            </button>
            <button
              type="button"
              onClick={() => setScreenshot(null)}
              className="text-xs text-danger hover:underline"
            >
              Usuń zrzut
            </button>
          </div>
          {lightbox && (
            <Lightbox src={previewUrl} onClose={() => setLightbox(false)} />
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void capture()}
          disabled={capturing}
          className="self-start text-xs text-accent-deep hover:underline disabled:opacity-50"
        >
          {capturing ? "Robię zrzut…" : "Dodaj zrzut ekranu"}
        </button>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={pending}
          className="flex-1 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:bg-sage-150 disabled:text-accent-deep disabled:hover:bg-sage-150"
        >
          {pending ? "Wysyłanie…" : "Wyślij"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-input-line bg-surface px-4 py-2 text-sm font-medium hover:bg-mist"
        >
          Anuluj
        </button>
      </div>
    </form>
  );

  if (isDesktop) {
    return (
      <Presence
        open={open}
        className="fixed inset-0 z-50 flex items-end justify-center p-4"
        onClick={onClose}
        backdrop
        sheetClassName="relative w-full max-w-xs"
        sheetOnClick={(e) => e.stopPropagation()}
      >
        <div className="rounded-2xl bg-surface p-4 shadow-lg">
          <p className="mb-3 text-sm font-semibold text-ink">Zgłoś błąd</p>
          {body}
        </div>
      </Presence>
    );
  }

  return (
    <BottomSheet open={open} onClose={onClose} title="Zgłoś błąd">
      {body}
    </BottomSheet>
  );
}
