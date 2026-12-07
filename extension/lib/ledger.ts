import { defineState } from "eve/context";
import type { LedgerEntry } from "./asked.ts";

/** Outside the history, so a compaction does not rewrite it. */
export const ledger = defineState<readonly LedgerEntry[]>("eve-gowa.ledger", () => []);
