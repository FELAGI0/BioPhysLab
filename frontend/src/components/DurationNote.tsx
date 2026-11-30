/** Подпись «Выполнено за X.X сек» под результатом AI-запроса. */

/**
 * Показывает время выполнения запроса, если бэкенд его вернул.
 * Округление — до одного знака после запятой.
 */
export function DurationNote({ ms }: { ms?: number }) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return null
  const seconds = (ms / 1000).toFixed(1)
  return (
    <p className="text-sm text-slate-500 dark:text-slate-400">
      Выполнено за {seconds} сек
    </p>
  )
}
