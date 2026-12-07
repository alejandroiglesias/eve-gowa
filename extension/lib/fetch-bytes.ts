const TIMEOUT_MS = 30_000;

/** Downloads a file, or fails with its status. Errors leave out the URL, which can carry a token. */
export async function fetchBytes(url: string, headers: Record<string, string> = {}): Promise<Uint8Array> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Download failed (HTTP ${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}
