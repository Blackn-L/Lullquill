import { useMemo, useState } from 'react';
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

function Changes({ plan }: { plan: FormatPlan }) {
  const [limit, setLimit] = useState(20);
  const { changes } = plan;
  return (
    <div className="typeset-preview" role="region" aria-label="排版前后对照" tabIndex={0}>
      {changes.length === 0 && <p>当前范围内没有需要调整的文字</p>}
      {changes.slice(0, limit).map(({ before, after }, index) => (
        <dl key={index}>
          <dt>原文</dt><dd>{before}</dd>
          <dt>排版后</dt><dd>{after}</dd>
        </dl>
      ))}
      {changes.length > limit && (
        <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 20)}>查看更多</Button>
      )}
    </div>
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
  const plan = useMemo(() => {
    if (!isCurrent()) return null;
    return createChineseFormatPlan(editor, source, options, selectionOnly);
  }, [editor, source, isCurrent, options, selectionOnly]);

  function apply() {
    if (!plan?.changes.length) return;
    api.close();
    if (!isCurrent() || !plan.apply()) onFailure('无法应用排版，请重新打开预览。');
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
            : <Changes key={JSON.stringify([selectionOnly, options])} plan={plan} />}
        </div>
        <DialogFooter>
          <span className="modal-footer__spacer" role="status">
            {!!plan?.changes.length && `${plan.changes.length} 段改动`}
          </span>
          <Button variant="outline" onClick={api.dismiss}>取消</Button>
          <Button disabled={!plan?.changes.length} onClick={apply}>应用排版</Button>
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
