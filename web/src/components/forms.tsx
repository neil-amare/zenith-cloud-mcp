import * as React from "react";
import { Eye, EyeOff, LoaderCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface PendingState {
  pending: boolean;
  submitter: Element | null;
}

const PendingContext = React.createContext<PendingState>({ pending: false, submitter: null });

/**
 * A native POST form. Submission stays a real browser navigation, so cookies, Origin checks, and
 * server redirects behave exactly as before. While the next page loads, submit buttons show a spinner.
 * Buttons are never `disabled` during submit, because a disabled submitter drops its name/value.
 */
export function PostForm({
  action,
  className,
  children,
  onSubmit,
  ...props
}: Omit<React.ComponentProps<"form">, "action" | "method"> & { action: string }) {
  const [state, setState] = React.useState<PendingState>({ pending: false, submitter: null });
  const pendingRef = React.useRef(false);

  React.useEffect(() => {
    const reset = (e: PageTransitionEvent) => {
      if (e.persisted) {
        pendingRef.current = false;
        setState({ pending: false, submitter: null });
      }
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  return (
    <PendingContext.Provider value={state}>
      <form
        method="POST"
        action={action}
        className={className}
        onSubmit={(e) => {
          if (pendingRef.current) {
            e.preventDefault();
            return;
          }
          onSubmit?.(e);
          if (e.defaultPrevented) return;
          pendingRef.current = true;
          setState({ pending: true, submitter: (e.nativeEvent as SubmitEvent).submitter ?? null });
        }}
        {...props}
      >
        {children}
      </form>
    </PendingContext.Provider>
  );
}

export function SubmitButton({ children, className, ...props }: Omit<React.ComponentProps<typeof Button>, "type">) {
  const { pending, submitter } = React.useContext(PendingContext);
  const ref = React.useRef<HTMLButtonElement>(null);
  const mine = pending && (submitter === null || submitter === ref.current);
  return (
    <Button ref={ref} type="submit" aria-disabled={pending || undefined} data-pending={mine || undefined} className={className} {...props}>
      {mine && <LoaderCircle className="animate-spin" />}
      {children}
    </Button>
  );
}

/** Submits a hidden form by id. Used by dropdown menu items, which cannot be submit buttons. */
export function submitFormById(id: string): void {
  const form = document.getElementById(id);
  if (form instanceof HTMLFormElement) form.requestSubmit();
}

export function Hidden({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
  className,
}: {
  label: React.ReactNode;
  htmlFor: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-2", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-[12.5px] leading-[18px] text-zinc-500">{hint}</p>}
    </div>
  );
}

export function PasswordInput({ className, ...props }: Omit<React.ComponentProps<typeof Input>, "type">) {
  const [show, setShow] = React.useState(false);
  return (
    <div className="flex h-9 w-full items-center rounded-lg border border-input bg-white pr-1 shadow-xs transition-[color,box-shadow,border-color] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/35">
      <input
        type={show ? "text" : "password"}
        className={cn(
          "h-full min-w-0 flex-1 rounded-l-lg bg-transparent px-3 text-sm text-foreground outline-none placeholder:text-zinc-400 disabled:pointer-events-none disabled:opacity-50",
          className,
        )}
        {...props}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-pressed={show}
        aria-label={show ? "Hide password" : "Show password"}
        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[5px] px-2 text-[12.5px] font-medium text-zinc-500 transition-colors outline-none hover:bg-zinc-100 hover:text-zinc-900 focus-visible:ring-[3px] focus-visible:ring-ring/35"
      >
        {show ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}
