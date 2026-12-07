import extension from "../extension.ts";

/** The mount's settings under the names the modules read. Read on each use, after the mount binds them. */
export const config = {
  get GOWA_URL() { return extension.config.gowa.url; },
  get GOWA_AUTH() { return extension.config.gowa.auth; },
  get GOWA_DEVICE() { return extension.config.gowa.device; },
  get GOWA_WEBHOOK_SECRET() { return extension.config.gowa.webhookSecret; },
  get OWNER() { return extension.config.owner; },
  get TIME_ZONE() { return extension.config.timeZone; },
  get DATA_DIR() { return extension.config.dataDir; },
  get TRANSCRIPTION_MODEL() { return extension.config.transcriptionModel; },
};
