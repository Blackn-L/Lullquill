import { createRoot } from 'react-dom/client';
import { Monitor, Palette } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { setTheme, THEMES } from '@/lib/theme-store';
import { useTheme, useThemePreference } from '@/lib/use-theme';

/**
 * Status-bar theme switcher. Radix DropdownMenu supplies the roving focus,
 * radio semantics (menuitemradio + aria-checked), typeahead and focus return;
 * selecting a theme applies and persists it immediately.
 */
export function ThemeSwitcher() {
  const theme = useTheme();
  const preference = useThemePreference();
  const system = preference === 'system';
  const label = system ? `跟随系统（${theme.label}）` : theme.label;

  const handleChange = (value: string) => {
    if (value !== preference) setTheme(value);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          id="theme-tag"
          className="theme-tag"
          data-theme={theme.id}
          aria-label={`切换主题，当前：${label}`}
          title={`主题：${label}`}
        >
          <span className="theme-tag__dot" aria-hidden="true" />
          <Palette className="theme-tag__compact-icon" size={15} strokeWidth={1.8} aria-hidden="true" />
          <span className="theme-tag__label">{system ? '跟随系统' : theme.label}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" sideOffset={8} aria-label="选择主题">
        <DropdownMenuLabel>主题</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={preference} onValueChange={handleChange}>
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
          <DropdownMenuRadioItem value="system" data-theme-option="system">
            <Monitor className="mx-[6px] text-lq-text-muted" size={16} aria-hidden="true" />
            <span className="theme-menu__label">跟随系统</span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="theme-menu__hint font-normal tracking-normal text-[11px]">
          {system ? `当前使用 ${theme.label}` : theme.description}
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Mount the status-bar theme menu island into its layout-transparent host. */
export function mountThemeSwitcher(container: HTMLElement): void {
  createRoot(container).render(<ThemeSwitcher />);
}
