export default function Loading() {
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-5 pb-16 pt-4 md:pt-7">
      <div className="h-10 w-40 animate-pulse rounded-xl bg-sage-150/60" />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="h-64 animate-pulse rounded-[18px] bg-sage-150/60" />
        <div className="h-80 animate-pulse rounded-[18px] bg-sage-150/60" />
        <div className="h-72 animate-pulse rounded-[18px] bg-sage-150/60" />
        <div className="h-96 animate-pulse rounded-[18px] bg-sage-150/60" />
      </div>
    </div>
  );
}
