import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { versionDiff } from '../src/lib/version-diff';
import { confirmFileConflict } from '../src/ui/dialogs';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';
import { openVersionsDialog } from '../src/ui/versions';

describe('version comparison', () => {
  it('aligns repeated lines, insertions and edits across normalized line endings', () => {
    const diff = versionDiff('甲\r\n旧\r\n甲\r\n乙', '甲\n新\n甲\n丙\n乙');
    expect(diff.rows.map(row => [row.kind, row.text])).toEqual([
      ['same', '甲'], ['before', '旧'], ['current', '新'], ['same', '甲'], ['current', '丙'], ['same', '乙'],
    ]);
    expect(versionDiff('', '新增').rows.map(row => row.kind)).toEqual(['current']);
    expect(versionDiff('删除', '').rows.map(row => row.kind)).toEqual(['before']);
    expect(versionDiff('x\n', 'x').rows.at(-1)).toMatchObject({ kind: 'before', text: '' });
    expect(versionDiff('x\r\n', 'x\n').notice).toContain('相同');
    expect(versionDiff('', '').rows).toEqual([]);
  });

  it('finds distant edits, bounds work on large rewrites and labels truncation', () => {
    const middle = '未变化\n'.repeat(100);
    const diff = versionDiff('a\n' + middle + 'b', 'c\n' + middle + 'd');
    expect(diff.rows.filter(r => r.kind === 'current').map(r => r.text)).toEqual(['c', 'd']);
    expect(diff.rows.some(r => r.kind === 'gap')).toBe(true);
    const large = versionDiff('a\n'.repeat(5000), 'b\n'.repeat(5000));
    expect(large.rows.length).toBeLessThan(500);
    expect(large.rows[0].kind).toBe('before');
    expect(large.rows.at(-1)?.kind).toBe('current');
    expect(large.notice).toContain('部分');
    expect(versionDiff('x'.repeat(5000), 'y').notice).toContain('部分');
    expect(versionDiff('\n'.repeat(100_000), 'x').notice).toContain('过长');
  });
});

const container = document.createElement('div');
const trigger = document.createElement('button');
type Invoke = (cmd: string, args: { path: string | null; id?: string }) => Promise<unknown>;
const internals = window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } };
const invoke = vi.fn<Invoke>();
let host: ModalHost;
const path = '/notes/a.md';
const options = { path, current: '新稿', restore: vi.fn() };
const entries = [
  { id: 'recent', savedMs: 1_700_000_000_000, size: 8 },
  { id: 'older', savedMs: 1_690_000_000_000, size: 0 },
];
const conflict = { ...options, title: 'a.md', exists: true, fingerprint: 'disk', size: 10 };

beforeAll(async () => {
  await preloadModalRuntime();
  document.body.append(trigger, container);
  host = new ModalHost(container);
  internals.__TAURI_INTERNALS__ = { invoke: (cmd, args) => invoke(cmd, args) };
});

afterEach(() => {
  host.cancel(false);
  options.restore.mockReset();
  invoke.mockReset();
  vi.restoreAllMocks();
});

afterAll(() => {
  delete internals.__TAURI_INTERNALS__;
  container.remove();
  trigger.remove();
});

function control(selector: string) {
  const element = document.querySelector<HTMLElement>(`[role="dialog"] ${selector}`);
  if (!element) throw new Error('Missing ' + selector);
  return element;
}

function button(label: string) {
  const result = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
    .find(item => item.textContent === label);
  if (!result) throw new Error('Missing ' + label);
  return result;
}

function escape() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

describe('local versions dialog', () => {
  it('loads only the selected version, renders inert text and restores focus on Escape', async () => {
    trigger.focus();
    invoke.mockResolvedValueOnce(entries).mockResolvedValueOnce('<img src="remote">');
    openVersionsDialog(host, options);
    await vi.waitFor(() => expect(control('.version-text').textContent).toContain('新稿'));
    expect(invoke.mock.calls).toEqual([
      ['list_versions', { path }], ['read_version', { path, id: 'recent' }],
    ]);
    expect(document.querySelector('.version-text img')).toBeNull();
    button('查看原文').click();
    await vi.waitFor(() => expect((control('textarea') as HTMLTextAreaElement).value).toBe('<img src="remote">'));
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    button('复制原文').click();
    expect(copy).toHaveBeenCalledWith('<img src="remote">');
    escape();
    expect(host.isOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(options.restore).not.toHaveBeenCalled();
  });

  it('ignores out-of-order reads and opens an empty historical document as a new draft', async () => {
    let resolveOld!: (value: string) => void;
    invoke.mockResolvedValueOnce(entries)
      .mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
      .mockResolvedValue('');
    openVersionsDialog(host, options);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    const picker = control('select') as HTMLSelectElement;
    picker.value = 'older';
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(button('恢复为新草稿').disabled).toBe(false));
    resolveOld('过期请求');
    await Promise.resolve();
    button('恢复为新草稿').click();
    await vi.waitFor(() => expect(options.restore).toHaveBeenCalledWith(''));
    expect(host.isOpen).toBe(false);
    expect(invoke).toHaveBeenLastCalledWith('read_version', { path, id: 'older' });
  });

  it('rechecks before restore and refreshes an expired version without using stale content', async () => {
    invoke.mockResolvedValueOnce(entries).mockResolvedValueOnce('旧版')
      .mockRejectedValueOnce('此版本已失效').mockResolvedValueOnce([]);
    openVersionsDialog(host, options);
    await vi.waitFor(() => expect(button('恢复为新草稿').disabled).toBe(false));
    button('恢复为新草稿').click();
    await vi.waitFor(() => expect(control('[role="alert"]').textContent).toContain('失效'));
    expect(options.restore).not.toHaveBeenCalled();
    expect(button('恢复为新草稿').disabled).toBe(true);
    button('刷新').click();
    await vi.waitFor(() => expect(control('.modal-body').textContent).toContain('暂无'));
  });

  it('never creates a draft in response to an obsolete dialog', async () => {
    let finish!: (value: string) => void;
    invoke.mockResolvedValueOnce(entries).mockResolvedValueOnce('旧版')
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    openVersionsDialog(host, options);
    await vi.waitFor(() => expect(button('恢复为新草稿').disabled).toBe(false));
    button('恢复为新草稿').click();
    host.cancel();
    finish('旧版');
    await Promise.resolve();
    expect(options.restore).not.toHaveBeenCalled();
  });

  it.each([false, true])('requires explicit confirmation before clearing (all = %s)', async all => {
    invoke.mockResolvedValueOnce(entries).mockResolvedValueOnce('旧版').mockResolvedValueOnce(null);
    openVersionsDialog(host, options);
    await vi.waitFor(() => expect(button('恢复为新草稿').disabled).toBe(false));
    button('清空历史…').click();
    await vi.waitFor(() => expect(button('取消')).toBeDefined());
    escape();
    await vi.waitFor(() => expect(button('清空历史…')).toBeDefined());
    expect(invoke).toHaveBeenCalledTimes(2);
    button('清空历史…').click();
    await vi.waitFor(() => expect(button('清空此文档历史')).toBeDefined());
    if (all) control('input[type="checkbox"]').click();
    const label = all ? '清空全部历史' : '清空此文档历史';
    await vi.waitFor(() => expect(button(label)).toBeDefined());
    button(label).click();
    await vi.waitFor(() => expect(control('.modal-body').textContent).toContain('暂无'));
    expect(invoke).toHaveBeenLastCalledWith('clear_versions', { path: all ? null : path });
    expect(button('恢复为新草稿').disabled).toBe(true);
  });
});

describe('external conflict preview', () => {
  it('skips oversized files and leaves the conflict choices available after a read failure', async () => {
    const large = confirmFileConflict(host, { ...conflict, size: 3_000_000 });
    button('查看差异').click();
    await vi.waitFor(() => expect(control('[role="alert"]').textContent).toContain('2 MiB'));
    expect(invoke).not.toHaveBeenCalled();
    host.cancel();
    await expect(large).resolves.toBe('cancel');

    invoke.mockRejectedValueOnce('permission denied');
    const unreadable = confirmFileConflict(host, conflict);
    button('查看差异').click();
    await vi.waitFor(() => expect(control('[role="alert"]').textContent).toContain('无法读取'));
    button('另存为…').click();
    await expect(unreadable).resolves.toBe('saveAs');
  });

  it('loads disk content only on request and keeps the existing choice contract', async () => {
    invoke.mockResolvedValueOnce({ content: '外部版本', fingerprint: 'disk' });
    const choice = confirmFileConflict(host, conflict);
    expect(invoke).not.toHaveBeenCalled();
    button('查看差异').click();
    await vi.waitFor(() => expect(control('.version-text').textContent).toContain('外部版本'));
    expect(control('.version-text').textContent).toContain('新稿');
    expect(invoke).toHaveBeenCalledWith('read_markdown_file', { path });
    control('[data-action="saveAs"]').click();
    await expect(choice).resolves.toBe('saveAs');
  });

  it('rejects a changed fingerprint and omits the action for missing files', async () => {
    invoke.mockResolvedValueOnce({ content: '再次修改', fingerprint: 'changed' });
    const choice = confirmFileConflict(host, conflict);
    button('查看差异').click();
    await vi.waitFor(() => expect(control('[role="alert"]').textContent).toContain('再次发生变化'));
    expect(document.querySelector('.version-text')).toBeNull();
    escape();
    await expect(choice).resolves.toBe('cancel');
    const missing = confirmFileConflict(host, { ...conflict, exists: false });
    expect(document.querySelector('[data-action="compare"]')).toBeNull();
    control('[data-action="recreate"]').click();
    await expect(missing).resolves.toBe('recreate');
  });
});
