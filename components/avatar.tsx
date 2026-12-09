export function Avatar({
  name,
  src,
  size = 28,
  online = false,
}: {
  name: string;
  src: string | null;
  size?: number;
  online?: boolean;
}) {
  const inner = src ? (
    <img
      src={src}
      alt=""
      aria-hidden
      width={size}
      height={size}
      className="shrink-0 rounded-full object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-sage-150 font-medium text-accent"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
  if (!online) return inner;
  const dot = Math.max(8, Math.round(size * 0.28));
  return (
    <span
      className="relative inline-block shrink-0"
      style={{ width: size, height: size }}
    >
      {inner}
      <span
        aria-label="online"
        title="online"
        className="absolute bottom-0 right-0 rounded-full border-2 border-surface bg-[#22c55e]"
        style={{ width: dot, height: dot }}
      />
    </span>
  );
}
