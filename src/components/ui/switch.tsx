"use client";

import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Interrupteur accessible, sans dépendance supplémentaire. */
export function Switch({ checked, className, ...props }: ComponentProps<"button"> & { checked: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      {...props}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20 disabled:opacity-50 dark:focus-visible:ring-zinc-100/25",
        checked ? "bg-zinc-900 dark:bg-zinc-100" : "bg-zinc-300 dark:bg-zinc-700",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-block h-4 w-4 rounded-full shadow transition-transform",
          checked
            ? "translate-x-[18px] bg-white dark:bg-zinc-950"
            : "translate-x-0.5 bg-white dark:bg-zinc-200",
        )}
      />
    </button>
  );
}
