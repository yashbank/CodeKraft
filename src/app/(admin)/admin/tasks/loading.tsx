export default function Loading() {
  return (
    <div
      className="mx-auto w-full max-w-[1600px] animate-pulse"
      aria-busy="true"
      aria-label="Loading tasks"
    >
      <div className="mb-6 h-9 w-40 rounded-lg bg-muted" />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-2xl bg-muted" />
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-80 rounded-2xl bg-muted" />
        ))}
      </div>
    </div>
  );
}
