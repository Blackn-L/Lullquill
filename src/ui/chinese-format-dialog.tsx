import { memo, useMemo, useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { createChineseFormatPlan } from '@/editor/chinese-format';
import type { ModalApi, ModalHost } from './modal';
import '@/styles/chinese-format.css';

type FormatPlan = ReturnType<typeof createChineseFormatPlan>;

const rules = [
  ['spacing', '中英文与数字间距'],
  ['punctuation', '中文标点'],
  ['units', '数字与单位间距'],
] as const;

const pageSize = 20;
type Change = FormatPlan['changes'][number];

const Comparison = memo(function Comparison({ change }: { change: Change }) {
  const before: ReactNode[] = [];
  const after: ReactNode[] = [];
  let cursor = 0;
  for (const { from, to, text } of change.edits) {
    const unchanged = change.before.slice(cursor, from);
    before.push(unchanged);
    after.push(unchanged);
    if (from < to) before.push(<mark key={from}>{change.before.slice(from, to)}</mark>);
    after.push(text === ' '
      ? <mark key={from} className="typeset-space" aria-label="新增空格" title="新增空格">{text}</mark>
      : <mark key={from}>{text}</mark>);
    cursor = to;
  }
  const tail = change.before.slice(cursor);
  return (
    <dl id={`typeset-change-${change.id}`}>
      <dt>原文</dt><dd>{before}{tail}</dd>
      <dt>排版后</dt><dd>{after}{tail}</dd>
    </dl>
  );
});

interface ChangesProps {
  changes: Change[];
  selected: ReadonlySet<number>;
  onCheck: (changes: Change[], checked: boolean) => void;
}

function Changes({ changes, selected, onCheck }: ChangesProps) {
  const [page, setPage] = useState(0);
  const start = page * pageSize;
  const pages = Math.ceil(changes.length / pageSize);
  if (!changes.length) return <p className="typeset-empty" role="status">当前范围内没有需要调整的文字</p>;
  return (
    <>
      <div className="typeset-actions">
        <span role="status">已选 {selected.size} / {changes.length} 段</span>
        <Button size="sm" variant="ghost" onClick={() => onCheck(changes, true)}>全选</Button>
        <Button size="sm" variant="ghost" onClick={() => onCheck(changes, false)}>全不选</Button>
        {pages > 1 && (
          <select aria-label="预览页" value={page} onChange={event => setPage(Number(event.target.value))}>
            {Array.from({ length: pages }, (_, index) => {
              const first = index * pageSize + 1;
              const last = Math.min((index + 1) * pageSize, changes.length);
              return <option key={index} value={index}>第 {first === last ? first : `${first}–${last}`} 段</option>;
            })}
          </select>
        )}
      </div>
      <div key={page} className="typeset-preview" role="region" aria-label="排版前后对照" tabIndex={0}>
        {changes.slice(start, start + pageSize).map((change, index) => (
          <div className="typeset-change" key={change.id}>
            <label>
              <input
                type="checkbox" checked={selected.has(change.id)}
                aria-label={`第 ${start + index + 1} 段`} aria-describedby={`typeset-change-${change.id}`}
                onChange={event => onCheck([change], event.target.checked)}
              />
            </label>
            <Comparison change={change} />
          </div>
        ))}
      </div>
    </>
  );
}

interface FormatInput {
  editor: Editor;
  source: HTMLTextAreaElement | null;
  isCurrent: () => boolean;
  onFailure: (message: string) => void;
}

function ChineseFormatDialog({ api, input }: { api: ModalApi; input: FormatInput }) {
  const { editor, source, isCurrent, onFailure } = input;
  const [hasSelection] = useState(() => source
    ? source.selectionStart !== source.selectionEnd
    : !editor.state.selection.empty);
  const [selectionOnly, setSelectionOnly] = useState(hasSelection);
  const [options, setOptions] = useState({ spacing: true, punctuation: true, units: true });
  const [excluded, setExcluded] = useState(new Set<number>());
  const plan = useMemo(() => {
    if (!isCurrent()) return null;
    return createChineseFormatPlan(editor, source, options, selectionOnly);
  }, [editor, source, isCurrent, options, selectionOnly]);
  const selected = new Set<number>();
  for (const { id } of plan?.changes ?? []) {
    if (!excluded.has(id)) selected.add(id);
  }

  function check(changes: Change[], checked: boolean) {
    const next = new Set(excluded);
    for (const { id } of changes) {
      if (checked) next.delete(id);
      else next.add(id);
    }
    setExcluded(next);
  }

  function apply() {
    if (!plan || !selected.size) return;
    api.close();
    if (!isCurrent() || !plan.apply(selected)) onFailure('无法应用排版，请重新打开预览。');
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) api.dismiss(); }}>
      <DialogContent className="modal--typeset" onCloseAutoFocus={api.handleCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>中文自动排版</DialogTitle>
          <DialogDescription className="sr-only">选择排版规则，检查改动后应用。</DialogDescription>
          {hasSelection && (
            <select
              aria-label="排版范围" value={selectionOnly ? 'selection' : 'document'}
              onChange={event => setSelectionOnly(event.target.value === 'selection')}
            >
              <option value="selection">选区</option>
              <option value="document">全文</option>
            </select>
          )}
        </DialogHeader>
        <div className="modal-body">
          <fieldset aria-label="排版规则">
            {rules.map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox" checked={options[key]} name={key}
                  onChange={event => setOptions({ ...options, [key]: event.target.checked })}
                />
                {label}
              </label>
            ))}
          </fieldset>
          {!plan ? <p role="alert">文稿已更改，请重新打开预览。</p>
            : !Object.values(options).some(Boolean) ? <p role="status">请选择排版规则</p>
            : <Changes
                key={JSON.stringify([selectionOnly, options])}
                changes={plan.changes} selected={selected} onCheck={check}
              />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={api.dismiss}>取消</Button>
          <Button disabled={!selected.size} onClick={apply}>应用排版</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openChineseFormatDialog(host: ModalHost, input: FormatInput): void {
  host.present(api => <ChineseFormatDialog api={api} input={input} />, {
    onRuntimeError: () => input.onFailure('无法打开排版预览。'),
  });
}
