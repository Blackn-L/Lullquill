import { createRoot } from 'react-dom/client';
import { Palette } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { setTheme, THEMES, type ThemeId } from '@/lib/theme-store';
import { useTheme } from '@/lib/use-theme';

/**
 * Status-bar theme switcher. Radix DropdownMenu supplies the roving focus,
 * radio semantics (menuitemradio + aria-checked), typeahead and focus return;
 * selecting a theme applies and persists it immediately.
 */
export function ThemeSwitcher() {
  const theme = useTheme();

  const handleChange = (value: string) => {
    if (value !== theme.id) {
      setTheme(value as ThemeId);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          id="theme-tag"
          className="theme-tag"
          data-theme={theme.id}
          aria-label={`切换主题，当前：${theme.label}`}
          title={`主题：${theme.label}`}
        >
          <span className="theme-tag__dot" aria-hidden="true" />
          <Palette className="theme-tag__compact-icon" size={15} strokeWidth={1.8} aria-hidden="true" />
          <span className="theme-tag__label">{theme.label}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" sideOffset={8} aria-label="选择主题">
        <DropdownMenuLabel>主题</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme.id} onValueChange={handleChange}>
          {THEMES.map(item => (
            <DropdownMenuRadioItem
              key={item.id}
              value={item.id}
              data-theme-option={item.id}
              title={item.description}
            >
              <span className="theme-menu__swatch" aria-hidden="true">
                {item.swatches.map((color, index) => (
                  <span
                    key={index}
                    className="theme-menu__dot"
                    style={{ backgroundColor: color }}
                  />
                ))}
              </span>
              <span className="theme-menu__label">{item.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="theme-menu__hint font-normal tracking-normal text-[11px]">
          {theme.description}
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Mount the status-bar theme menu island into its layout-transparent host. */
export function mountThemeSwitcher(container: HTMLElement): void {
  createRoot(container).render(<ThemeSwitcher />);
}
