import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-md border px-1.5 py-px text-xs leading-[18px] font-medium whitespace-nowrap [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-zinc-100 text-zinc-700",
        outline: "border-zinc-200 bg-white text-zinc-600",
        success: "border-emerald-200/80 bg-emerald-50 text-emerald-700",
        warning: "border-amber-200/90 bg-amber-50 text-amber-800",
        destructive: "border-red-200/80 bg-red-50 text-red-700",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";
  return <Comp data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

const DOT_COLORS = {
  success: "bg-emerald-500",
  warning: "bg-gold",
  destructive: "bg-red-500",
  muted: "bg-zinc-300",
} as const;

function StatusDot({ tone, className }: { tone: keyof typeof DOT_COLORS; className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block size-1.5 shrink-0 rounded-full", DOT_COLORS[tone], className)} />;
}

export { Badge, StatusDot, badgeVariants };
