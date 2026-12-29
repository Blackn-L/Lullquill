import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Maximize, Minus, Plus } from 'lucide-react';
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
import { toErrorMessage } from '@/bridge';
import { DEFAULT_PDF_OPTIONS, type PdfOptions } from '@/export/layout';
import type { PdfPreview, PreviewLoader } from '@/export/pdf-preview';
import type { ModalApi, ModalHost } from './modal';
import '@/styles/pdf-dialog.css';

interface PreviewResult {
  options: PdfOptions;
  preview?: PdfPreview;
  error?: string;
}

function usePreview(options: PdfOptions, load?: PreviewLoader) {
  const [result, setResult] = useState<PreviewResult>();
  const [page, setPage] = useState(1);
  const [sheet, setSheet] = useState<{ preview: PdfPreview; page: number; element: HTMLElement }>();
  const current = result?.options === options ? result : undefined;
  const preview = current?.preview;

  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    const { signal } = controller;
    let loaded: PdfPreview | undefined;
    const timer = window.setTimeout(async () => {
      try {
        const next = await load(options, signal);
        if (signal.aborted) {
          next.dispose();
          return;
        }
        loaded = next;
        setPage(previous => Math.min(previous, next.pageCount));
        setResult({ options, preview: next });
      } catch (error) {
        if (!signal.aborted) setResult({ options, error: toErrorMessage(error) });
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      loaded?.dispose();
    };
  }, [options, load]);

  useEffect(() => {
    if (!preview) return;
    const controller = new AbortController();
    const { signal } = controller;
    preview.render(page, signal).then(element => {
      if (!signal.aborted) setSheet({ preview, page, element });
    }).catch(error => {
      if (!signal.aborted) setResult({ options, error: toErrorMessage(error) });
    });
    return () => controller.abort();
  }, [options, preview, page]);

  const element = sheet && sheet.preview === preview && sheet.page === page ? sheet.element : undefined;
  return { preview, page, setPage, element, error: current?.error, busy: !!load && !element && !current?.error };
}

function PreviewPane({ state, retry }: { state: ReturnType<typeof usePreview>; retry(): void }) {
  const { preview, page, setPage, element, error, busy } = state;
  const viewport = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null);
  const scale = zoom ?? fit;

  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box || !preview) return;
    const resize = () => setFit(Math.max(0.1, Math.min(
      (box.clientWidth - 36) / preview.width, (box.clientHeight - 36) / preview.height,
    )));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    return () => observer.disconnect();
  }, [preview]);

  useLayoutEffect(() => {
    if (!element || !paper.current) return;
    paper.current.replaceChildren(element);
    viewport.current?.scrollTo(0, 0);
  }, [element]);

  return (
    <section className="pdf-preview" aria-label="PDF 预览" aria-busy={busy}>
      <div className="pdf-viewport" ref={viewport}>
        {error ? (
          <div className="pdf-error">
            <p role="alert">预览失败，{error}</p>
            <Button type="button" variant="outline" className="btn" data-action="retry" onClick={retry}>重试</Button>
          </div>
        ) : preview && element ? (
          <div className="pdf-frame" style={{ width: preview.width * scale, height: preview.height * scale }}>
            <div className="pdf-sheet" ref={paper} role="img" aria-label={`第 ${page} 页，共 ${preview.pageCount} 页`}
              style={{ width: preview.width, height: preview.height, transform: `scale(${scale})` }} />
          </div>
        ) : <span role="status">正在生成预览…</span>}
      </div>
      <div className="pdf-tools">
        <button type="button" aria-label="上一页" title="上一页" disabled={!preview || page <= 1}
          onClick={() => setPage(page - 1)}><ChevronLeft /></button>
        <span aria-live="polite">{preview ? `${page} / ${preview.pageCount}` : '—'}</span>
        <button type="button" aria-label="下一页" title="下一页" disabled={!preview || page >= preview.pageCount}
          onClick={() => setPage(page + 1)}><ChevronRight /></button>
        <span className="pdf-divider" />
        <button type="button" aria-label="缩小" title="缩小" disabled={!preview || scale <= 0.25}
          onClick={() => setZoom(Math.max(0.25, Math.ceil(scale * 4 - 1) / 4))}><Minus /></button>
        <button type="button" aria-label="实际大小" title="实际大小" disabled={!preview}
          onClick={() => setZoom(1)}>{preview ? Math.round(scale * 100) + '%' : '—'}</button>
        <button type="button" aria-label="放大" title="放大" disabled={!preview || scale >= 2}
          onClick={() => setZoom(Math.min(2, Math.floor(scale * 4 + 1) / 4))}><Plus /></button>
        <button type="button" aria-label="适应窗口" title="适应窗口" disabled={!preview}
          onClick={() => setZoom(null)}><Maximize /></button>
      </div>
    </section>
  );
}

function PdfDialog({
  api,
  browserPreview,
  initialToc,
  load,
  finish,
}: {
  api: ModalApi;
  browserPreview: boolean;
  initialToc?: boolean;
  load?: PreviewLoader;
  finish: (options: PdfOptions | null) => void;
}) {
  const systemHeader = !browserPreview && PLATFORM === 'macos';
  const [options, setOptions] = useState<PdfOptions>({ ...DEFAULT_PDF_OPTIONS, toc: initialToc });
  const state = usePreview(options, load);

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
    if (!state.busy) finish(options);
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
        <div className="pdf-layout">
          <div className="modal-body">
            <DialogDescription className={browserPreview ? 'pdf-hint' : 'sr-only'}>
              {browserPreview ? '在打印对话框中选择“另存为 PDF”，分页以打印预览为准。' : '设置 PDF 的页面布局、主题和内容。'}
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
              {state.preview?.warning && <p className="pdf-warning" role="status">{state.preview.warning}</p>}
            </form>
          </div>
          {load && <PreviewPane state={state} retry={() => setOptions({ ...options })} />}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="btn" data-action="cancel" onClick={api.dismiss}>
            取消
          </Button>
          <Button type="submit" form="pdf-form" className="btn btn--primary" data-action="submit" disabled={state.busy}>
            {browserPreview ? '打开打印对话框' : state.error ? '直接导出' : '导出 PDF'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openPdfDialog(
  host: ModalHost, browserPreview: boolean, initialToc?: boolean, load?: PreviewLoader,
): Promise<PdfOptions | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (options: PdfOptions | null) => {
      if (settled) return;
      settled = true;
      host.close();
      resolve(options);
    };

    host.present(api => <PdfDialog api={api} browserPreview={browserPreview} initialToc={initialToc} load={load} finish={finish} />, {
      onDismiss: () => finish(null),
      onRuntimeError: reject,
    });
  });
}
