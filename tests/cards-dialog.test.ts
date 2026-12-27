import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutCards } from '../src/export/cards/layout';
import { saveCards } from '../src/export/cards/save';
import type { CardContent, CardsInput } from '../src/export/cards/types';
import { openCardsDialog } from '../src/ui/cards-dialog';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';

vi.mock('../src/export/cards/layout', () => ({ layoutCards: vi.fn() }));
vi.mock('../src/export/cards/save', () => ({ saveCards: vi.fn() }));

const container = document.createElement('div');
const trigger = document.createElement('button');
const content: CardContent = {
  blocks: [{ kind: 'paragraph', runs: [{ text: '正文' }] }],
  title: '文稿',
  warnings: ['图片已跳过'],
};
const input: CardsInput = { name: '文稿', path: null, hasSelection: false, load: async () => content };
const pages = ['第一页', '第二页'].map(text => ({ text, width: 1080, height: 1440 }));
const book = { pages, draw: vi.fn() };
let host: ModalHost;

beforeAll(async () => {
  await preloadModalRuntime();
  document.body.append(trigger, container);
  host = new ModalHost(container);
});

beforeEach(() => {
  vi.mocked(layoutCards).mockReturnValue(book);
  trigger.focus();
});

afterEach(() => {
  host.cancel(false);
  vi.resetAllMocks();
});

afterAll(() => {
  container.remove();
  trigger.remove();
});

function control<T extends HTMLElement = HTMLElement>(selector: string) {
  const element = document.querySelector<T>(`.modal--cards ${selector}`);
  if (!element) throw new Error(`Missing cards control: ${selector}`);
  return element;
}

function select(selector: string, value: string) {
  const element = control<HTMLSelectElement>(selector);
  element.value = value;
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('cards preview dialog', () => {
  it('discards a late selection result after switching to the document', async () => {
    let finish!: (value: CardContent) => void;
    const pending = new Promise<CardContent>(resolve => { finish = resolve; });
    const load = vi.fn<CardsInput['load']>().mockReturnValueOnce(pending).mockResolvedValue(content);
    const result = openCardsDialog(host, { ...input, hasSelection: true, load });
    expect(load).toHaveBeenCalledWith('selection');
    expect(control<HTMLButtonElement>('#cards-save').disabled).toBe(true);
    select('#cards-scope', 'document');
    await vi.waitFor(() => expect(book.draw).toHaveBeenCalledWith(control('canvas'), 0));
    expect(load).toHaveBeenLastCalledWith('document');
    finish({ ...content, blocks: [], warnings: [] });
    await pending;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(control('canvas').hidden).toBe(false);
    expect(control('.cards-warnings').textContent).toContain('图片已跳过');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await expect(result).resolves.toBeUndefined();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps scope usable on error and treats empty content as a normal state', async () => {
    const load = vi.fn<CardsInput['load']>()
      .mockRejectedValueOnce(new Error('读取中断'))
      .mockResolvedValueOnce({ ...content, blocks: [] })
      .mockResolvedValue(content);
    void openCardsDialog(host, { ...input, hasSelection: true, load });
    await vi.waitFor(() => expect(control('[role="alert"]').textContent).toContain('读取中断'));
    control('[role="alert"] button').click();
    await vi.waitFor(() => expect(control('.cards-stage').textContent).toContain('没有可导出'));
    expect(document.querySelector('.cards-stage [role="alert"]')).toBeNull();
    expect(control('canvas').hidden).toBe(true);
    expect(layoutCards).not.toHaveBeenCalled();
    select('#cards-scope', 'document');
    await vi.waitFor(() => expect(control<HTMLButtonElement>('#cards-save').disabled).toBe(false));
  });

  it('hides stale pixels and blocks saving until the preview can be drawn again', async () => {
    void openCardsDialog(host, input);
    await vi.waitFor(() => expect(book.draw).toHaveBeenCalled());
    vi.mocked(layoutCards).mockImplementationOnce(() => { throw new Error('长图过高'); });
    select('#cards-ratio', 'long');
    expect(control('[role="alert"]').textContent).toContain('长图过高');
    expect(control('canvas').hidden).toBe(true);
    book.draw.mockImplementationOnce(() => { throw new Error('画布不可用'); });
    select('#cards-ratio', '1:1');
    expect(control('[role="alert"]').textContent).toContain('画布不可用');
    expect(control<HTMLButtonElement>('#cards-save').disabled).toBe(true);
    control('#cards-next').click();
    await vi.waitFor(() => expect(control('canvas').hidden).toBe(false));
    expect(control<HTMLButtonElement>('#cards-save').disabled).toBe(false);
  });

  it('keeps previous breaks and the current page if a new split exceeds the page limit', async () => {
    const chapters = { ...content, blocks: Array(3).fill(content.blocks[0]) };
    vi.mocked(layoutCards).mockImplementation((_, options) => {
      if (options.breaks?.get(2)) throw new Error('超过 500 页');
      const split = options.breaks?.get(1) === true;
      const anchors = [
        { blockIndex: 1, y: 200, breakBefore: split },
        { blockIndex: 2, y: 400, breakBefore: false },
      ];
      const page = { ...pages[0], anchors };
      return { ...book, pages: split ? [pages[0], page] : [page] };
    });
    void openCardsDialog(host, { ...input, load: async () => chapters });
    await vi.waitFor(() => expect(book.draw).toHaveBeenCalled());
    control('#cards-adjust').click();
    await vi.waitFor(() => expect(control('[data-block="1"]').dataset.break).toBe('false'));
    control('[data-block="1"]').click();
    await vi.waitFor(() => expect(control('.cards-paging span').textContent).toBe('2 / 2'));
    control('[data-block="2"]').click();
    await vi.waitFor(() => expect(control('.cards-notice').textContent).toContain('超过 500 页'));
    expect(control('.cards-paging span').textContent).toBe('2 / 2');
    expect(control('[data-block="1"]').dataset.break).toBe('true');
    expect(control<HTMLButtonElement>('#cards-save').disabled).toBe(false);
  });

  it('saves the displayed book and page, allows retry, and reports batch progress', async () => {
    void openCardsDialog(host, input);
    await vi.waitFor(() => expect(book.draw).toHaveBeenCalled());
    control('.cards-stage').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await vi.waitFor(() => expect(book.draw).toHaveBeenLastCalledWith(control('canvas'), 1));
    select('#cards-format', 'jpeg');
    vi.mocked(saveCards).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('磁盘已满'));
    control('#cards-save').click();
    await vi.waitFor(() => expect(control('.cards-notice').textContent).toContain('已取消'));
    expect(saveCards).toHaveBeenCalledWith(book, expect.objectContaining({ index: 1, format: 'jpeg', name: input.name }));
    control('#cards-save').click();
    await vi.waitFor(() => expect(control('[role="alert"]').textContent).toContain('磁盘已满'));
    let finish!: (saved: boolean) => void;
    vi.mocked(saveCards).mockImplementationOnce((_, options) => {
      options.onProgress(1, 2);
      return new Promise(resolve => { finish = resolve; });
    });
    control('#cards-save-all').click();
    await vi.waitFor(() => expect(control('.cards-notice').textContent).toContain('1 / 2'));
    expect(saveCards).toHaveBeenLastCalledWith(book, expect.objectContaining({ index: null, format: 'jpeg' }));
    expect(control<HTMLButtonElement>('#cards-save').disabled).toBe(true);
    finish(true);
    await vi.waitFor(() => expect(control('.cards-notice').textContent).toContain('已导出 2 张'));
    expect(layoutCards).toHaveBeenCalledTimes(1);
  });

  it('hides unavailable settings and discards cover choices on replacement', async () => {
    vi.mocked(layoutCards).mockReturnValue({ ...book, pages: pages.slice(0, 1) });
    const first = openCardsDialog(host, input);
    await vi.waitFor(() => expect(book.draw).toHaveBeenCalled());
    expect(control('#cards-options').hidden).toBe(true);
    control('#cards-settings').click();
    control('#cards-cover').click();
    expect(control('#cards-break-hint').textContent).toContain('<!-- page -->');
    expect(document.querySelector('#cards-scope, #cards-cover-image, #cards-page-numbers')).toBeNull();
    select('#cards-ratio', 'long');
    expect(control<HTMLInputElement>('#cards-by-heading').disabled).toBe(true);
    void openCardsDialog(host, input);
    await expect(first).resolves.toBeUndefined();
    expect(control<HTMLInputElement>('#cards-cover').checked).toBe(false);
    expect(host.isOpen).toBe(true);
  });
});
