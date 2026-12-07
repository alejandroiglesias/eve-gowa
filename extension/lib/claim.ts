import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

const AlreadyClaimed = z.object({ code: z.literal("EEXIST") });

/** Whether this is the first claim, also across crashes: creating the file is the claim, and only one writer can create it. */
export async function claim(file: string, content = ""): Promise<boolean> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, content, { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if (AlreadyClaimed.safeParse(error).success) return false;
    throw error;
  }
}
