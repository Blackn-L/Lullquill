import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { CardAnchor, CardBook, CardContent } from '../export/cards/types';
import { installTabWheelScroll } from '../lib/tab-wheel';

export function PageThumbnails({ book, current, disabled, go }: {
  book: CardBook;
  current: number;
  disabled: boolean;
  go: (index: number) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    strip.current?.children[current]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [current, book]);

  useEffect(() => {
    const root = strip.current;
    if (!root) return;
    const removeWheel = installTabWheelScroll(root);
    // Even a 500-page export only draws a viewport of reduced-resolution images.
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !(entry.target instanceof HTMLCanvasElement)) continue;
        observer.unobserve(entry.target);
        try {
          book.draw(entry.target, Number(entry.target.dataset.page), 0.1);
        } catch {
          // Page numbers remain usable if a thumbnail bitmap cannot be allocated.
          entry.target.width = 0;
        }
      }
    }, { root, rootMargin: '0px 120px' });
    const thumbnails = root.querySelectorAll('canvas');
    thumbnails.forEach(canvas => observer.observe(canvas));
    return () => {
      removeWheel();
      observer.takeRecords();
      observer.disconnect();
      thumbnails.forEach(canvas => { canvas.width = canvas.height = 0; });
    };
  }, [book]);

  return (
    <div ref={strip} className="cards-thumbnails" role="group" aria-label="页面缩略图">
      {book.pages.map((page, index) => (
        <button
          key={index} type="button" aria-current={current === index ? 'page' : undefined}
          disabled={disabled} aria-label={`第 ${index + 1} 页`} onClick={() => go(index)}
          tabIndex={current === index ? 0 : -1}
        >
          <canvas aria-hidden="true" data-page={index} width={0} height={0}
            style={{ aspectRatio: `${page.width}/${page.height}` }} />
          {index + 1}
        </button>
      ))}
    </div>
  );
}

export function PageBreaks({ canvas, content, page, disabled, change }: {
  canvas: RefObject<HTMLCanvasElement | null>;
  content: CardContent;
  page: CardBook['pages'][number];
  disabled: boolean;
  change: (anchor: CardAnchor) => void;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sheet = canvas.current;
    const layer = overlay.current;
    if (!sheet?.parentElement || !layer) return;
    const resize = () => {
      layer.style.left = sheet.offsetLeft + 'px';
      layer.style.top = sheet.offsetTop + 'px';
      layer.style.width = sheet.clientWidth + 'px';
      layer.style.height = sheet.clientHeight + 'px';
    };
    const observer = new ResizeObserver(resize);
    observer.observe(sheet);
    observer.observe(sheet.parentElement);
    resize();
    return () => observer.disconnect();
  }, [canvas]);

  return (
    <div className="cards-breaks" ref={overlay}>
      {page.anchors?.map((anchor, i, anchors) => {
        const { blockIndex, y, breakBefore, pageStart } = anchor;
        if (pageStart && !breakBefore) return null;
        const block = content.blocks[blockIndex];
        const text = 'runs' in block ? block.runs[0]?.text.trim().slice(0, 22) : '图片';
        const action = breakBefore ? '取消段前分页' : '在段前分页';
        const end = anchors[i + 1]?.y ?? page.contentBottom ?? page.height;
        return (
          <button
            key={blockIndex} type="button" disabled={disabled}
            aria-label={text ? action + '，' + text : action} title={action}
            data-block={blockIndex} data-break={breakBefore}
            style={{ top: y / page.height * 100 + '%', height: (end - y) / page.height * 100 + '%' }}
            onClick={() => change(anchor)}
          >
            {breakBefore ? <Minus size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}
