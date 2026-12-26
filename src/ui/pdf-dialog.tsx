import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { PLATFORM } from '@/lib/platform';
import { DEFAULT_PDF_OPTIONS, type PdfOptions } from '@/export/layout';
import type { ModalApi, ModalHost } from './modal';
import '@/styles/pdf-dialog.css';

function PdfDialog({
  api,
  browserPreview,
  initialToc,
  finish,
}: {
  api: ModalApi;
  browserPreview: boolean;
  initialToc?: boolean;
  finish: (options: PdfOptions | null) => void;
}) {
  const systemHeader = !browserPreview && PLATFORM === 'macos';
  const [options, setOptions] = useState<PdfOptions>({ ...DEFAULT_PDF_OPTIONS, toc: initialToc });

  function choiceRow<K extends keyof PdfOptions>(name: K, label: string, choices: [PdfOptions[K], string][]) {
    const labelId = `pdf-${name}-label`;
    // Radix uses tabIndex to find the first stop for Shift+Tab after a radio change.
    return (
      <div className="pdf-row" role="radiogroup" aria-labelledby={labelId}>
        <span id={labelId}>{label}</span>
        <div className="pdf-choices">
          {choices.map(([value, text]) => (
            <label key={String(value)}>
              <input
                type="radio"
                name={name}
                value={String(value)}
                checked={options[name] === value}
                tabIndex={options[name] === value ? 0 : -1}
                onChange={() => setOptions({ ...options, [name]: value })}
              />
              <span>{text}</span>
            </label>
          ))}
        </div>
      </div>
    );
  }

  function checkbox(name: 'pageNumbers' | 'highlight' | 'images' | 'toc', label: string, descriptionId?: string) {
    return (
      <label>
        <input
          type="checkbox"
          name={name}
          aria-describedby={descriptionId}
          checked={options[name]}
          onChange={event => setOptions({ ...options, [name]: event.target.checked })}
        />
        {label}
      </label>
    );
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    finish(options);
  };

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) api.dismiss();
      }}
    >
      <DialogContent className="modal--pdf" onCloseAutoFocus={api.handleCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>导出 PDF</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <DialogDescription className={browserPreview ? 'pdf-hint' : 'sr-only'}>
            {browserPreview ? '在打印对话框中可选择“另存为 PDF”。' : '设置 PDF 的页面布局、主题和内容。'}
          </DialogDescription>
          <form id="pdf-form" className="form-stack" onSubmit={handleSubmit}>
            {choiceRow('paper', '纸张大小', [['A4', 'A4'], ['A5', 'A5'], ['Letter', 'Letter']])}
            {choiceRow('landscape', '页面方向', [[false, '纵向'], [true, '横向']])}
            {choiceRow('margin', '页边距', [['narrow', '窄'], ['normal', '标准'], ['wide', '宽']])}
            {choiceRow('theme', '导出主题', [['github-light', 'GitHub 浅色'], ['paper', '暖纸']])}
            <div className="pdf-content-options">
              {systemHeader
                ? checkbox('pageNumbers', '系统页眉和页码', 'pdf-header-hint')
                : checkbox('pageNumbers', '显示页码')}
              {checkbox('highlight', '代码高亮')}
              {checkbox('images', '包含图片')}
              {options.toc !== undefined && checkbox('toc', '包含目录')}
              {systemHeader && (
                <p id="pdf-header-hint" className="field-hint">系统页眉包含应用名 Lullquill 和系统时间。</p>
              )}
            </div>
          </form>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="btn" data-action="cancel" onClick={api.dismiss}>
            取消
          </Button>
          <Button type="submit" form="pdf-form" className="btn btn--primary" data-action="submit">
            {browserPreview ? '打开打印对话框' : '导出 PDF'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openPdfDialog(host: ModalHost, browserPreview: boolean, initialToc?: boolean): Promise<PdfOptions | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (options: PdfOptions | null) => {
      if (settled) return;
      settled = true;
      host.close();
      resolve(options);
    };

    host.present(api => <PdfDialog api={api} browserPreview={browserPreview} initialToc={initialToc} finish={finish} />, {
      onDismiss: () => finish(null),
      onRuntimeError: reject,
    });
  });
}
