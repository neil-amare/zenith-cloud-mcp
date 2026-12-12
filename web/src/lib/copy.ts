import { toast } from "sonner";

/** Copies text and confirms with a toast. `what` names the thing copied, e.g. "MCP URL". */
export async function copyText(text: string, what: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`, { duration: 2200 });
    return true;
  } catch {
    toast.error("Copy failed", { description: "Select the text and copy it manually." });
    return false;
  }
}
