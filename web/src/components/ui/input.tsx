import * as React from "react";

import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 w-full min-w-0 rounded-md border border-input bg-white px-3 py-1 text-base text-foreground shadow-xs transition-[color,border-color,box-shadow] outline-none sm:text-sm",
        "placeholder:text-zinc-400 selection:bg-gold/25 hover:border-zinc-300",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/20",
        "read-only:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
