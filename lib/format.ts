export function formatPrice(
  value: number | string | null | undefined
): string | null {
  if (value == null) return null;
  return (
    Number(value).toLocaleString("pl-PL", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + " zł"
  );
}

export const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("pl-PL", {
    hour: "2-digit",
    minute: "2-digit",
  });

export const listTimeOf = (iso: string) => {
  const d = new Date(iso);
  const now = new Date();
  const startOfDay = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  if (diffDays <= 0) return timeOf(iso);
  if (diffDays === 1) return "Wczoraj";
  return d.toLocaleDateString("pl-PL", { day: "numeric", month: "short" });
};

export const lastSeenOf = (iso: string) => {
  const d = new Date(iso);
  const now = new Date();
  const startOfDay = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  const time = timeOf(iso);
  if (diffDays <= 0) return `dzisiaj o ${time}`;
  if (diffDays === 1) return `wczoraj o ${time}`;
  return `${d.toLocaleDateString("pl-PL", {
    day: "numeric",
    month: "short",
  })} o ${time}`;
};

export const plural = (n: number, forms: [string, string, string]) => {
  if (n === 1) return forms[0];
  const d = n % 10;
  const h = n % 100;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return forms[1];
  return forms[2];
};

export const capitalizeFirst = (s: string) =>
  s.charAt(0).toUpperCase() + s.slice(1);

export const formatQuantity = (q: string) => {
  const s = q.trim().toLowerCase();
  const m = s.match(/^(\d+(?:[.,]\d+)?)(.*)$/);
  if (!m) return s;
  const rest = m[2].trimStart();
  return rest ? `${m[1]} ${rest}` : m[1];
};

export const participationVerb = (n: number) => {
  const d = n % 10;
  const h = n % 100;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return "biorą";
  return "bierze";
};
