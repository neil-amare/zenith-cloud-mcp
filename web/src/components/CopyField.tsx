import * as React from "react";
import { Check, Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/copy";
import { cn } from "@/lib/utils";

/** Hook that flips to true for a moment after a successful copy. */
export function useCopy(text: string, what: string) {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = React.useCallback(async () => {
    const ok = await copyText(text, what);
    if (!ok) return;
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  }, [text, what]);
  return { copied, copy };
}

export function CopyIcon({ copied, className }: { copied: boolean; className?: string }) {
  return copied ? <Check className={cn("text-emerald-600", className)} /> : <Copy className={className} />;
}

/** Read-only mono input with an attached copy button. Keeps a stable element id for E2E and deep links. */
export function CopyField({
  id,
  value,
  label = "Copy",
  what,
  ariaLabel,
  primary = false,
  className,
  bare = false,
}: {
  id: string;
  value: string;
  label?: string;
  what: string;
  ariaLabel: string;
  primary?: boolean;
  className?: string;
  bare?: boolean;
}) {
  const { copied, copy } = useCopy(value, what);
  return (
    <div
      className={cn(
        "flex h-10 min-w-0 items-center gap-1 rounded-lg bg-white p-1 transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20",
        bare ? "rounded-none border-0 focus-within:ring-0" : "border shadow-xs",
        className,
      )}
    >
      <input
        id={id}
        type="text"
        readOnly
        spellCheck={false}
        value={value}
        aria-label={ariaLabel}
        onFocus={(e) => e.currentTarget.select()}
        className="h-8 min-w-0 flex-1 truncate bg-transparent px-2 font-mono text-[12.5px] text-zinc-800 outline-none"
      />
      <Button type="button" size="xs" variant={primary ? "default" : "outline"} onClick={copy} className="min-w-[78px]">
        <CopyIcon copied={copied} className={primary && copied ? "text-emerald-300" : undefined} />
        <span>{copied ? "Copied" : label}</span>
      </Button>
    </div>
  );
}
