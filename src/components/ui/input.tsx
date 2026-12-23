import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * shadcn/ui Input with Lullquill's quiet field skin. Validation state is
 * driven by aria-invalid="true" so callers keep native semantics.
 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "block h-9 w-full min-w-0 rounded-md border border-lq-input-border bg-lq-input-bg px-[11px] font-sans text-sm leading-[1.4] text-lq-text outline-none transition-[border-color,box-shadow] duration-[120ms] ease-out",
        "placeholder:text-lq-input-placeholder",
        "hover:border-lq-border-strong",
        "focus:border-lq-accent focus:shadow-[0_0_0_3px_var(--lq-focus-halo)] focus-visible:outline-none",
        "aria-invalid:border-lq-danger aria-invalid:shadow-[0_0_0_3px_var(--lq-danger-ring)] aria-invalid:hover:border-lq-danger aria-invalid:focus:border-lq-danger",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { Input }
