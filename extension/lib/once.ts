/**
 * Shares the work of a key: a repeat while it runs, or after it succeeded, gets the same result. A failure can be tried
 * again. It remembers the last `limit` keys.
 */
export function sharedWork<T>(limit: number): (key: string, work: () => Promise<T>) => Promise<T> {
  const known = new Map<string, Promise<T>>();
  return (key, work) => {
    const before = known.get(key);
    if (before) return before;
    const started = work();
    known.set(key, started);
    started.catch(() => known.delete(key));
    for (const oldest of known.keys()) if (known.size > limit) known.delete(oldest);
    return started;
  };
}
