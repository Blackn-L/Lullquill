import { useRef, useState } from 'react';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import type { ModalApi, ModalHost } from './modal';

interface MathDialogProps {
  api: ModalApi;
  kind: 'inline' | 'block';
  initial: string;
  editing: boolean;
  finish(value: string | null): void;
}

function MathDialog({ api, kind, initial, editing, finish }: MathDialogProps) {
  const [value, setValue] = useState(initial);
  const field = useRef<HTMLTextAreaElement>(null);
  const block = kind === 'block';
  const valid = !!value.trim() && (block ? !/\$\$[ \t]*$/m.test(value) : !/\n|(?:^|[^\\])\$/.test(value));
  const submit = () => { if (valid) finish(value.trim()); };
  return (
    <Dialog open onOpenChange={open => { if (!open) api.dismiss(); }}>
      <DialogContent
        className="math-dialog"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          field.current?.focus();
          field.current?.select();
        }}
      >
        <DialogHeader>
          <DialogTitle>{editing ? '编辑' : '插入'}{block ? '块级公式' : '行内公式'}</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <DialogDescription>输入 LaTeX 公式，省略两侧的分隔符。</DialogDescription>
          <textarea
            ref={field}
            aria-label="LaTeX 公式"
            rows={block ? 5 : 2}
            spellCheck={false}
            placeholder={block ? '\\sum_{i=1}^{n} i' : 'E = mc^2'}
            value={value}
            onChange={event => setValue(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && (!block || event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                submit();
              }
            }}
          />
          {!valid && value.trim() && <p role="alert">请检查分隔符和换行。</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="btn" onClick={api.dismiss}>取消</Button>
          <Button type="button" className="btn btn--primary" disabled={!valid} onClick={submit}>
            {editing ? '确定' : '插入'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function showMathDialog(host: ModalHost, kind: 'inline' | 'block', initial: string, editing: boolean) {
  return new Promise<string | null>(resolve => {
    function finish(value: string | null) {
      host.close();
      resolve(value);
    }
    host.present(api => <MathDialog {...{ api, kind, initial, editing, finish }} />, {
      onDismiss: () => finish(null),
    });
  });
}
