/**
 * Rejects if a save takes too long, so a button never sits on "…" forever
 * (a weak signal, or the browser's sign-in lock held by another tab).
 */
export function withTimeout<T>(work: Promise<T>, ms = 15000, message = 'That is taking too long. Check your signal and try again.'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms)
    work.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}
