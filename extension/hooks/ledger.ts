import { reply } from "eve/events";
import { defineHook } from "eve/hooks";
import { remember, shown, spoken } from "../lib/asked.ts";
import { config } from "../lib/config.ts";
import { ledger } from "../lib/ledger.ts";

export default defineHook({
  events: {
    "delivery.consumed"({ data }, { session }) {
      const text = data.parts.flatMap((part) => (part.kind === "text" ? [part.text] : [])).join("\n");
      ledger.update((kept) => remember(kept, spoken(session.auth.current, text, config.OWNER)));
    },
    "turn.settled"({ data }, { session, view }) {
      const text = reply(view, data.turnId).map(({ value }) => String(value)).join("\n");
      ledger.update((kept) => remember(kept, shown(session.auth.current, text, config.OWNER)));
    },
  },
});
