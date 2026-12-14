"use client";

import { useEffect } from "react";

function expectedTheme(): string | null {
  try {
    const t = localStorage.getItem("theme");
    if (t) return t === "dark" ? "dark" : "light";
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  } catch {
    return null;
  }
}

function applyTheme() {
  const theme = expectedTheme();
  if (!theme) return;
  const el = document.documentElement;
  if (el.getAttribute("data-theme") === theme) return;
  el.classList.add("theme-switching");
  el.setAttribute("data-theme", theme);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.classList.remove("theme-switching");
    });
  });
}

export function ThemeSync() {
  useEffect(() => {
    applyTheme();
    const el = document.documentElement;
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type !== "attributes" || m.attributeName !== "data-theme") {
          continue;
        }
        applyTheme();
      }
    });
    observer.observe(el, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  return null;
}
