// The standalone eve-gowa server: `node server/main.ts`, with its settings in the environment (see README.md).
import gowa from "../extension/extension.ts";
import { createApp } from "./app.ts";
import { serveHandler } from "./http.ts";
import { readSettings } from "./settings.ts";

const settings = readSettings(process.env);

// Binds the extension's settings, as an agent's mount file would. The tools and the webhook read them on each use.
gowa({
  gowa: settings.gowa,
  // Nobody else holds the MCP token, so whoever calls with it is the owner.
  owner: { principalId: "mcp-token" },
  timeZone: settings.timeZone,
  dataDir: settings.dataDir,
  ...(settings.transcriptionModel ? { transcriptionModel: settings.transcriptionModel } : {}),
});

const server = serveHandler(createApp({ mcpToken: settings.mcpToken, events: settings.events }));
server.listen(settings.port, settings.host, () => {
  console.log(`[server] eve-gowa listens on port ${settings.port}; important messages ${settings.events ? "go to the event webhook" : "are not forwarded"}`);
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
