import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/**
 * shadcn/ui Button, restyled for Lullquill's token contract.
 * Keeps the standard variant/size API (default = brand primary action).
 * `.btn` / `.btn--primary` are compatibility hooks for existing selectors and
 * carry no styles of their own.
 *
 * Focus ring: never pair `outline-none` with `focus-visible:outline-2`.
 * Tailwind v4's `outline-none` sets `--tw-outline-style: none`, which
 * `outline-2` reads back, so the computed outline-style stays `none` and
 * keyboard focus disappears. `outline-solid` writes `solid` into that variable
 * only on focus-visible; at rest the outline is absent.
 */
const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap border text-[13px] leading-none font-medium select-none transition-[background-color,border-color,color,box-shadow] duration-[120ms] ease-out focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11 disabled:pointer-events-none disabled:cursor-default disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "border-lq-accent bg-lq-accent text-lq-text-on-accent hover:border-lq-accent-hover hover:bg-lq-accent-hover active:border-lq-accent-active active:bg-lq-accent-active focus-visible:outline-lq-focus-ring-primary",
        outline:
          "border-lq-button-border bg-lq-button-bg text-lq-button-text hover:border-lq-border-button-hover hover:bg-lq-button-hover-bg active:border-lq-border-button-hover active:bg-lq-button-active-bg focus-visible:outline-lq-focus-ring",
        secondary:
          "border-lq-border bg-lq-surface text-lq-text hover:bg-lq-surface-hover active:bg-lq-surface-active focus-visible:outline-lq-focus-ring",
        ghost:
          "border-transparent bg-transparent text-lq-text-muted hover:bg-lq-surface-hover hover:text-lq-text active:bg-lq-surface-active focus-visible:outline-lq-focus-ring",
        destructive:
          "border-transparent bg-transparent text-lq-danger hover:border-transparent hover:bg-lq-danger-soft hover:text-lq-danger-hover active:bg-lq-danger-soft-active focus-visible:outline-lq-focus-ring",
        link: "border-transparent bg-transparent text-lq-link underline-offset-4 hover:underline focus-visible:outline-lq-focus-ring",
      },
      size: {
        default: "h-[34px] min-w-16 gap-1.5 rounded-md px-[15px]",
        sm: "h-7 min-w-0 gap-1 rounded-md px-2.5 text-xs",
        lg: "h-9 min-w-0 gap-1.5 rounded-md px-4",
        icon: "size-8 rounded-md p-0",
        "icon-sm": "size-7 rounded-md p-0",
        "icon-lg": "size-9 rounded-md p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
