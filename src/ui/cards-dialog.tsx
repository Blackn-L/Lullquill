import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Copy, SlidersHorizontal } from 'lucide-react';
import { desktop, toErrorMessage } from '@/bridge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { layoutCards } from '../export/cards/layout';
import { lastCardSettings, rememberCardSettings } from '../export/cards/preferences';
import { copyCardImage, saveCards } from '../export/cards/save';
import {
  type CardAnchor,
  type CardContent,
  type CardFormat,
  type CardOptions,
  type CardScope,
  type CardsInput,
} from '../export/cards/types';
import { CardPresets } from './card-presets';
import { PageBreaks, PageThumbnails } from './cards-pagination';
import type { ModalApi, ModalHost } from './modal';
import '@/styles/cards-dialog.css';

function Templates() {
  return (
    <>
      <option value="classic">经典</option>
      <option value="magazine">杂志</option>
      <option value="notes">手记</option>
      <option value="minimal">极简</option>
    </>
  );
}

function CoverSettings({ options, content, update }: {
  options: CardOptions;
  content: CardContent | null;
  update: (changes: Partial<CardOptions>) => void;
}) {
  return (
    <>
      <div className="cards-checks">
        <label>
          <input
            id="cards-cover" type="checkbox" checked={options.cover}
            onChange={event => update({ cover: event.target.checked })}
          />
          添加封面
        </label>
        {options.cover && content?.blocks.some(block => block.kind === 'image') && (
          <label>
            <input
              id="cards-cover-image" type="checkbox" checked={options.coverImage}
              onChange={event => update({ coverImage: event.target.checked })}
            />
            使用首图
          </label>
        )}
      </div>
      {options.cover && (
        <>
          <label className="cards-font">
            封面模板
            <select
              id="cards-cover-template" value={options.coverTemplate}
              onChange={event => update({ coverTemplate: event.target.value as CardOptions['coverTemplate'] })}
            >
              <option value="auto">跟随正文</option>
              <Templates />
            </select>
          </label>
          <label className="cards-field">
            封面标题
            <Input
              id="cards-cover-title" autoComplete="off" placeholder={content?.title || '默认使用文稿标题'}
              value={options.coverTitle}
              onChange={event => update({ coverTitle: event.target.value })}
            />
          </label>
          <label className="cards-field">
            副标题
            <Input
              id="cards-cover-subtitle" autoComplete="off" placeholder="可选" value={options.coverSubtitle}
              onChange={event => update({ coverSubtitle: event.target.value })}
            />
          </label>
          <label className="cards-field">
            作者
            <Input
              id="cards-cover-author" autoComplete="off" placeholder="可选" value={options.coverAuthor}
              onChange={event => update({ coverAuthor: event.target.value })}
            />
          </label>
        </>
      )}
    </>
  );
}

function CardSettings({ options, content, count, update }: {
  options: CardOptions;
  content: CardContent | null;
  count: number;
  update: (changes: Partial<CardOptions>) => void;
}) {
  const long = options.ratio === 'long';

  function slider(name: 'fontSize' | 'lineHeight' | 'margin', label: string, min: number, max: number, step = 1) {
    return (
      <label className="cards-slider">
        {label}
        <input
          id={`cards-${name}`} aria-label={label} type="range" min={min} max={max} step={step} value={options[name]}
          onChange={event => update({ [name]: event.currentTarget.valueAsNumber })}
        />
        <span>{options[name]}</span>
      </label>
    );
  }

  return (
    <>
      <label className="cards-font">
        正文字体
        <select
          id="cards-font" value={options.font}
          onChange={event => update({ font: event.target.value as CardOptions['font'] })}
        >
          <option value="sans">无衬线</option>
          <option value="serif">衬线</option>
        </select>
      </label>
      {slider('fontSize', '字号', 36, 64)}
      {slider('lineHeight', '行距', 1.3, 2, 0.05)}
      {slider('margin', '边距', 54, 140)}
      {(!options.quote || count > 1) && (
        <div className="cards-checks">
          {!options.quote && (
            <label title="取消勾选后按内容自动分页">
              <input
                id="cards-by-heading" type="checkbox" aria-describedby="cards-break-hint"
                disabled={long} checked={!long && options.byHeading}
                onChange={event => update({ byHeading: event.target.checked })}
              />
              按标题分页
            </label>
          )}
          {!long && count > 1 && (
            <label>
              <input
                id="cards-page-numbers" type="checkbox" checked={options.pageNumbers}
                onChange={event => update({ pageNumbers: event.target.checked })}
              />
              页码
            </label>
          )}
        </div>
      )}
      {!options.quote && <p id="cards-break-hint" className="field-hint">
        {long ? '长图忽略手动分页和按标题分页。' : (
          <>在源码中单独一行写 <span className="whitespace-nowrap">{'<!-- page -->'}</span> 可手动分页。</>
        )}
      </p>}
      <label className="cards-field">
        {options.quote ? '出处' : '署名'}
        <Input
          id={options.quote ? 'cards-quote-source' : 'cards-signature'} autoComplete="off" placeholder="可选"
          value={options.quote ? options.quoteSource : options.signature}
          onChange={event => update({ [options.quote ? 'quoteSource' : 'signature']: event.target.value })}
        />
      </label>
      {!options.quote && <CoverSettings options={options} content={content} update={update} />}
    </>
  );
}

function CardsDialog({ api, input }: { api: ModalApi; input: CardsInput }) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [request, setRequest] = useState<{ scope: CardScope }>({ scope: input.hasSelection ? 'selection' : 'document' });
  const [content, setContent] = useState<CardContent | null>(null);
  const [loadError, setLoadError] = useState('');
  const [initial] = useState(() => lastCardSettings(!!input.quote));
  const [options, setOptions] = useState(initial.options);
  const [expanded, setExpanded] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [pendingBreak, setPendingBreak] = useState<{
    blockIndex: number;
    previous: CardOptions['breaks'];
  } | null>(null);
  const [format, setFormat] = useState<CardFormat>(initial.format);
  const [index, setIndex] = useState(0);
  const [drawError, setDrawError] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await input.load(request.scope);
        if (active) setContent(result);
      } catch (error) {
        if (active) setLoadError(`读取文稿失败：${toErrorMessage(error)}`);
      }
    }
    void load();
    return () => { active = false; };
  }, [input, request]);

  function reload(scope: CardScope) {
    setContent(null);
    setLoadError('');
    setNotice(null);
    setIndex(0);
    setOptions(current => ({ ...current, breaks: undefined }));
    setAdjusting(false);
    setRequest({ scope });
  }

  function update(changes: Partial<CardOptions>) {
    setNotice(null);
    if (changes.cover !== undefined || changes.ratio || changes.byHeading !== undefined ||
        changes.coverTemplate || changes.coverTitle !== undefined || changes.coverSubtitle !== undefined ||
        changes.coverAuthor !== undefined || changes.coverImage !== undefined) setIndex(0);
    if (changes.ratio === 'long') setAdjusting(false);
    setOptions(current => ({ ...current, ...changes }));
  }

  function toggleBreak(anchor: CardAnchor) {
    const breaks = new Map(options.breaks);
    breaks.set(anchor.blockIndex, !anchor.breakBefore);
    setPendingBreak({ blockIndex: anchor.blockIndex, previous: options.breaks });
    update({ breaks });
  }

  // Keep the exact book used by the canvas for both export actions.
  const { book, layoutError } = useMemo(() => {
    if (!content?.blocks.length) return {};
    try {
      return { book: layoutCards(content, options) };
    } catch (error) {
      return { layoutError: `排版失败：${toErrorMessage(error)}` };
    }
  }, [content, options]);
  const count = book?.pages.length ?? 0;
  const followed = pendingBreak && book
    ? book.pages.findIndex(page => page.anchors?.some(anchor => anchor.blockIndex === pendingBreak.blockIndex))
    : -1;
  const current = followed >= 0 ? followed : Math.min(index, Math.max(0, count - 1));
  const page = book?.pages[current];
  const long = options.ratio === 'long';

  useLayoutEffect(() => {
    if (!pendingBreak) return;
    setPendingBreak(null);
    const { blockIndex, previous } = pendingBreak;
    // A split past the batch limit should only undo this particular split.
    if (layoutError) {
      setOptions(options => ({ ...options, breaks: previous }));
      setNotice({ message: layoutError, error: true });
      return;
    }
    const target = stage.current?.querySelector<HTMLButtonElement>(`[data-block="${blockIndex}"]`);
    (target ?? stage.current)?.focus({ preventScroll: true });
    if (stage.current) stage.current.scrollTop = target?.offsetTop ?? 0;
    if (!target && options.breaks?.get(blockIndex) === false && followed >= 0) {
      setNotice({ message: '上一页空间不足，已按内容自动分页' });
    }
  }, [pendingBreak, followed, options.breaks, layoutError]);

  useLayoutEffect(() => {
    if (page) setIndex(current);
    setDrawError('');
    const sheet = canvas.current;
    if (!sheet || !book || !page) return;
    try {
      book.draw(sheet, current);
    } catch (error) {
      setDrawError(`预览失败：${toErrorMessage(error)}`);
    }
    return () => {
      // A long image can retain a large backing store in WebKit.
      sheet.width = sheet.height = 0;
    };
  }, [book, current, page]);

  function go(next: number) {
    if (saving || next < 0 || next >= count) return;
    setNotice(null);
    setIndex(next);
    stage.current?.focus({ preventScroll: true });
    if (stage.current) stage.current.scrollTop = 0;
  }

  function handleKeys(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    go(current + (event.key === 'ArrowLeft' ? -1 : 1));
  }

  const previewError = loadError || layoutError || drawError;
  const canSave = !!page && !previewError && !saving;
  useEffect(() => {
    if (book && !previewError) rememberCardSettings(options, format);
  }, [book, previewError, options, format]);
  const canAdjust = !long && (adjusting || !!options.breaks?.size || book?.pages.some(sheet =>
    sheet.anchors?.some(anchor => anchor.breakBefore || !anchor.pageStart)));

  async function copy() {
    if (!canSave || !canvas.current) return;
    setSaving(true);
    setNotice(null);
    try {
      await copyCardImage(canvas.current);
      setNotice({ message: '已复制图片' });
    } catch (error) {
      setNotice({ message: toErrorMessage(error), error: true });
    } finally {
      setSaving(false);
    }
  }

  async function save(target: number | null) {
    if (!book || !canSave) return;
    setSaving(true);
    setNotice({ message: '正在导出…' });
    stage.current?.focus({ preventScroll: true });
    try {
      const saved = await saveCards(book, {
        name: input.name,
        path: input.path,
        format,
        index: target,
        onProgress: (done, total) => setNotice({ message: `正在导出 ${done} / ${total}` }),
      });
      setNotice({ message: saved ? `已导出 ${target === null ? count : 1} 张图片` : '已取消保存' });
    } catch (error) {
      setNotice({ message: `导出失败：${toErrorMessage(error)}`, error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) api.dismiss(); }}>
      <DialogContent
        className="modal--cards"
        showCloseButton={!saving}
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (event.target instanceof HTMLElement) event.target.focus();
        }}
        onKeyDown={handleKeys}
        onEscapeKeyDown={event => {
          if (event.isComposing || saving || (event.target instanceof Element && event.target.closest('.cards-presets form'))) {
            event.preventDefault();
          }
        }}
        aria-busy={saving}
      >
        <DialogHeader>
          <DialogTitle>{input.quote ? '摘录卡片' : '图文导出'}</DialogTitle>
          <DialogDescription className="sr-only">使用左右方向键翻页，按 Esc 返回文稿。</DialogDescription>
          {input.hasSelection && !input.quote && (
            <select
              id="cards-scope" aria-label="导出范围" value={request.scope} disabled={saving}
              onChange={event => reload(event.target.value as CardScope)}
            >
              <option value="document">全文</option>
              <option value="selection">选区</option>
            </select>
          )}
          {canAdjust && (
            <Button
              id="cards-adjust" size="sm" variant={adjusting ? 'secondary' : 'ghost'}
              disabled={saving} aria-pressed={adjusting}
              onClick={() => { setAdjusting(!adjusting); setExpanded(false); }}
            >
              {adjusting ? '完成分页' : '调整分页'}
            </Button>
          )}
          <div className="cards-tools">
            <select
              id="cards-template" aria-label="图文模板" value={options.template} disabled={saving}
              onChange={event => update({ template: event.target.value as CardOptions['template'] })}
            >
              <Templates />
            </select>
            <select
              id="cards-ratio" aria-label="图片比例" value={options.ratio} disabled={saving}
              onChange={event => update({ ratio: event.target.value as CardOptions['ratio'] })}
            >
              <option value="3:4">竖版 3:4</option>
              <option value="1:1">方形 1:1</option>
              <option value="9:16">竖屏 9:16</option>
              <option value="long">长图</option>
            </select>
            <select
              id="cards-theme" aria-label="图片主题" value={options.theme} disabled={saving}
              onChange={event => update({ theme: event.target.value as CardOptions['theme'] })}
            >
              <option value="paper">暖纸</option>
              <option value="white">素白</option>
              <option value="night">夜读</option>
            </select>
            <Button
              id="cards-settings" variant={expanded ? 'secondary' : 'ghost'} size="sm"
              aria-expanded={expanded} aria-controls="cards-options" disabled={saving} aria-label="更多设置"
              onClick={() => { setExpanded(!expanded); setAdjusting(false); }}
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>更多设置</span>
            </Button>
          </div>
        </DialogHeader>
        {adjusting && (
          <div className="cards-break-tools">
            <span>点击段落在段前分页，点 − 取消。仅本次导出有效。</span>
            <Button
              variant="ghost" size="sm" id="cards-reset-breaks" disabled={saving || !options.breaks?.size}
              onClick={() => update({ breaks: undefined })}
            >重置分页</Button>
          </div>
        )}
        <div className="cards-body">
          <fieldset id="cards-options" hidden={!expanded} disabled={saving} aria-label="排版设置">
            <CardPresets
              options={options} format={format}
              apply={preset => { update(preset.options); setFormat(preset.format); }}
            />
            <CardSettings options={options} content={content} count={count} update={update} />
          </fieldset>
          <div
            ref={stage} className="cards-stage" tabIndex={0} role="region" aria-label="图文预览"
            data-long={long || undefined} data-adjusting={adjusting || undefined}
          >
            <canvas
              ref={canvas} hidden={!page || !!previewError} role="img"
              aria-label={page && `第 ${current + 1} 页，${page.text}`}
            />
            {adjusting && page && content && !previewError && (
              <PageBreaks canvas={canvas} content={content} page={page} change={toggleBreak} disabled={saving} />
            )}
            {previewError ? (
              <div role="alert">
                {previewError}
                {loadError && <Button variant="outline" size="sm" onClick={() => reload(request.scope)}>重试</Button>}
              </div>
            ) : !page && (
              <p role="status">{content ? '没有可导出的图文内容' : '正在读取文稿…'}</p>
            )}
          </div>
        </div>
        {adjusting && book && count > 1 && (
          <PageThumbnails book={book} current={current} disabled={saving} go={go} />
        )}
        {!!content?.warnings.length && (
          <div className="cards-warnings" role="status">{content.warnings.join(' · ')}</div>
        )}
        {notice && <div className="cards-notice" role={notice.error ? 'alert' : 'status'}>{notice.message}</div>}
        <DialogFooter>
          {count > 1 && (
            <div className="cards-paging">
              <Button
                id="cards-prev" variant="ghost" size="icon" aria-label="上一页" title="上一页（←）"
                disabled={saving || !current} onClick={() => go(current - 1)}
              >
                <ChevronLeft size={17} aria-hidden="true" />
              </Button>
              <span aria-live="polite">{current + 1} / {count}</span>
              <Button
                id="cards-next" variant="ghost" size="icon" aria-label="下一页" title="下一页（→）"
                disabled={saving || current + 1 >= count} onClick={() => go(current + 1)}
              >
                <ChevronRight size={17} aria-hidden="true" />
              </Button>
            </div>
          )}
          {page && <span className="cards-size">{page.width} × {page.height} px</span>}
          <Button
            id="cards-copy" variant="ghost" disabled={!canSave} onClick={copy}
            title="复制本页为 PNG 图片" aria-label="复制本页"
          >
            <Copy size={15} aria-hidden="true" />
            <span>复制本页</span>
          </Button>
          <select
            id="cards-format" aria-label="图片格式" disabled={saving} value={format}
            onChange={event => {
              setFormat(event.target.value as CardFormat);
              setNotice(null);
            }}
          >
            <option value="png">PNG</option>
            <option value="jpeg">JPEG</option>
          </select>
          <Button
            id="cards-save" variant={count > 1 ? 'outline' : 'default'}
            disabled={!canSave} onClick={() => save(current)}
          >
            {count > 1 ? '保存本页' : '保存图片'}
          </Button>
          {count > 1 && (
            <Button
              id="cards-save-all" disabled={!canSave} onClick={() => save(null)}
              title={desktop.isTauri ? '选择目录保存全部图片' : '下载全部图片的 ZIP 压缩包'}
            >
              {desktop.isTauri ? '导出全部' : '导出 ZIP'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openCardsDialog(host: ModalHost, input: CardsInput): Promise<void> {
  return new Promise((resolve, reject) => {
    host.present(api => <CardsDialog api={api} input={input} />, {
      onDismiss: () => {
        host.close();
        resolve();
      },
      onRuntimeError: reject,
    });
  });
}
