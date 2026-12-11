export default function PriceRefreshBar({ progress, total }: { progress: number; total: number }) {
  const hasStarted = total > 0 && progress > 0
  const percent = hasStarted ? Math.min(100, (progress / total) * 100) : 0
  return (
    <span className="inline-flex items-center gap-2 text-xs text-stone-400" role="status">
      <span className="w-20 h-1.5 rounded-full bg-stone-800 overflow-hidden" aria-hidden="true">
        {hasStarted
          ? <span className="block h-full bg-amber-600 transition-[width] duration-300" style={{ width: `${percent}%` }} />
          : <span className="block h-full w-1/3 bg-amber-700/70 animate-pulse" />}
      </span>
      Updating prices
    </span>
  )
}
