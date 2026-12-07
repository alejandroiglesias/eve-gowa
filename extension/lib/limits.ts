const HOUR_MS = 3_600_000;

export type Admission = "within" | "reached" | "over";

/**
 * Counts messages per key, in hours that start with the first one. The first message past the limit is the one that
 * reached it. A message that comes again does not count again.
 */
export function hourlyLimit(limit: number, now: () => number = Date.now): (key: string, messageId: string) => Admission {
  const hours = new Map<string, { readonly since: number; readonly ids: string[] }>();
  return (key, messageId) => {
    for (const [old, { since }] of hours) if (now() - since >= HOUR_MS) hours.delete(old);
    const { since, ids } = hours.get(key) || { since: now(), ids: [] };
    hours.set(key, { since, ids });
    if (ids.length <= limit && !ids.includes(messageId)) ids.push(messageId);
    const place = ids.indexOf(messageId);
    if (place === -1) return "over";
    return place < limit ? "within" : "reached";
  };
}

/** Runs at most this much work at once. The rest waits its turn. */
export function atMost(places: number): <T>(work: () => Promise<T>) => Promise<T> {
  const waiting: (() => void)[] = [];
  let free = places;
  return async (work) => {
    if (free > 0) free -= 1;
    else await new Promise<void>((start) => waiting.push(start));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}
