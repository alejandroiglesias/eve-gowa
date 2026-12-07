import { timingSafeEqual } from "node:crypto";

/** Compares without revealing, by how long it takes, where the texts differ. */
export function sameSecret(left: string, right: string): boolean {
  const [a, b] = [Buffer.from(left), Buffer.from(right)];
  return a.length === b.length && timingSafeEqual(a, b);
}
