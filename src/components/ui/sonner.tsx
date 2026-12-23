import * as React from "react"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"
import { useTheme } from "@/lib/themes"

/**
 * shadcn/ui Sonner toaster wired to Lullquill's own theme store instead of
 * next-themes. Notifications are rendered as theme-tokenised custom toasts by
 * src/ui/toaster.tsx; the icon map and CSS variables also theme any standard
 * `toast.success()` / `toast.error()` calls added in the future.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useTheme()

  return (
    <Sonner
      theme={theme.colorScheme}
      position="bottom-center"
      offset={{ bottom: 44 }}
      mobileOffset={{ bottom: 44 }}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          // The custom card sizes itself to its message up to the viewport
          // width (same measure as the previous toast region).
          "--width": "calc(100vw - 32px)",
          "--normal-bg": "var(--lq-surface-inverse)",
          "--normal-text": "var(--lq-text-on-inverse)",
          "--normal-border": "transparent",
          "--border-radius": "8px",
        } as React.CSSProperties
      }
      toastOptions={{
        // Custom notification cards are centred inside Sonner's positioning
        // list item; the wrapper stays invisible and only Sonner's motion,
        // timers and portal layout apply to it.
        style: {
          left: 0,
          right: 0,
          width: "100%",
          display: "flex",
          justifyContent: "center",
          // The card owns the quiet 160ms rise/fade (see `.toast`); keep
          // Sonner's positioning wrapper to a short opacity hand-off instead
          // of its slower default slide so notices settle immediately.
          transition: "opacity 80ms linear",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
