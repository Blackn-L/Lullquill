import { useRef, useState, type CSSProperties } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { lowlight } from '../editor/extensions';
import type { ModalApi, ModalHost } from './modal';
import { notify } from './toaster';

const languages = [...lowlight.listLanguages(), 'mermaid'].sort();

function LanguageDialog({ api, initial, apply }: {
  api: ModalApi;
  initial: string;
  apply(language: string): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);
  return (
    <Dialog open onOpenChange={open => { if (!open) api.dismiss(); }}>
      <DialogContent
        className="modal--form"
        style={{ '--lq-modal-width': '380px' } as CSSProperties}
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          input.current?.focus();
          input.current?.select();
        }}
      >
        <DialogHeader><DialogTitle>代码块语言</DialogTitle></DialogHeader>
        <div className="modal-body">
          <form id="code-language-form" className="field" onSubmit={event => {
            event.preventDefault();
            const language = input.current!.value.trim();
            if (!/^[\w+.#-]*$/.test(language)) {
              setInvalid(true);
              input.current?.focus();
              return;
            }
            api.close();
            apply(language);
          }}>
            <Label htmlFor="code-language">语言标识（留空移除）</Label>
            <Input
              ref={input} id="code-language" list="code-languages" defaultValue={initial}
              placeholder="例如 javascript、rust、mermaid" autoComplete="off" spellCheck={false}
              aria-invalid={invalid} aria-describedby="code-language-error" onChange={() => setInvalid(false)}
            />
            <datalist id="code-languages">
              {languages.map(language => <option key={language} value={language} />)}
            </datalist>
            <p id="code-language-error" className="field-error" role="alert" hidden={!invalid}>
              请输入字母、数字或 + . # - _ 符号
            </p>
          </form>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="btn" onClick={api.dismiss}>取消</Button>
          <Button type="submit" form="code-language-form" className="btn btn--primary">确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openCodeLanguage(host: ModalHost, initial: string, apply: (language: string) => void): void {
  host.present(api => <LanguageDialog api={api} initial={initial} apply={apply} />, {
    onRuntimeError: () => notify('无法打开代码块语言设置', 'error'),
  });
}
