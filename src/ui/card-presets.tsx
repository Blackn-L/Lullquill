import { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cardStyleSettings, readCardPresets, writeCardPreset, type CardPreset } from '../export/cards/preferences';
import type { CardFormat, CardOptions } from '../export/cards/types';

export function CardPresets({ options, format, apply }: {
  options: CardOptions;
  format: CardFormat;
  apply: (preset: CardPreset) => void;
}) {
  const quote = !!options.quote;
  const [presets, setPresets] = useState(() => readCardPresets(quote));
  const [selected, setSelected] = useState('');
  const [action, setAction] = useState<'save' | 'delete' | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const settings = cardStyleSettings(options, format);
  const preset = presets.find(item => item.name === selected);
  const matches = preset && preset.format === format && JSON.stringify(preset.options) === JSON.stringify(settings.options);
  const duplicate = presets.some(item => item.name === name.trim());

  function close() {
    setAction(null);
    setError('');
    setName('');
    trigger.current?.focus();
  }

  function commit() {
    const title = name.trim();
    if (!title) return;
    try {
      setPresets(writeCardPreset(quote, title, action === 'delete' ? null : settings));
      setSelected(action === 'delete' ? '' : title);
      close();
    } catch {
      setError('无法更新本机模板，请检查存储空间或权限。');
    }
  }

  return (
    <div className="cards-presets">
      <div className="cards-preset-row">
        {!!presets.length && (
          <select
            id="cards-preset" aria-label="我的模板" value={matches ? selected : ''} disabled={!!action}
            onChange={event => {
              const next = presets.find(item => item.name === event.target.value);
              if (next) {
                setSelected(next.name);
                apply(next);
              }
            }}
          >
            <option value="" disabled>我的模板</option>
            {presets.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
          </select>
        )}
        {matches && (
          <Button
            variant="ghost" size="icon-sm" aria-label="删除模板" title="删除模板" disabled={!!action}
            onClick={() => { setName(selected); setAction('delete'); }}
          ><Trash2 size={14} /></Button>
        )}
        <Button
          ref={trigger} variant="outline" size="sm" id="cards-store-preset" aria-expanded={action === 'save'}
          onClick={() => action ? close() : setAction('save')}
        >存为模板…</Button>
      </div>
      {action && (
        <form
          onSubmit={event => { event.preventDefault(); commit(); }}
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) close();
          }}
        >
          {action === 'save' ? (
            <Input
              autoFocus autoComplete="off" aria-label="模板名称" placeholder="模板名称" value={name}
              onChange={event => setName(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
              }}
            />
          ) : <p>删除模板“{name}”？</p>}
          <div className="cards-preset-row">
            <Button autoFocus={action === 'delete'} size="sm" type="button" variant="ghost" onClick={close}>取消</Button>
            {action === 'delete'
              ? <Button type="submit" variant="destructive" size="sm">确认删除</Button>
              : <Button type="submit" size="sm" disabled={!name.trim()}>{duplicate ? '覆盖同名模板' : '保存模板'}</Button>}
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}
