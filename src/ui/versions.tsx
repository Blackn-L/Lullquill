import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toErrorMessage } from '@/bridge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { ModalApi, ModalHost } from './modal';
import { VersionPreview } from './version-preview';
import '@/styles/versions.css';

interface Version {
  id: string;
  savedMs: number;
  size: number;
}

interface VersionsOptions {
  path: string;
  current: string;
  restore(markdown: string): void;
}

const timestamp = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function VersionsDialog({ api, options }: { api: ModalApi; options: VersionsOptions }) {
  const { path, current } = options;
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [selected, setSelected] = useState('');
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const request = useRef(0);

  async function select(id: string) {
    const token = ++request.current;
    setSelected(id);
    setContent(null);
    setError('');
    try {
      const text = await invoke<string>('read_version', { path, id });
      if (token === request.current) setContent(text);
    } catch (reason) {
      if (token === request.current) setError(toErrorMessage(reason));
    }
  }

  async function refresh() {
    const token = ++request.current;
    setVersions(null);
    setContent(null);
    setError('');
    setSelected('');
    try {
      const entries = await invoke<Version[]>('list_versions', { path });
      if (token !== request.current) return;
      setVersions(entries);
      if (entries.length) void select(entries[0].id);
    } catch (reason) {
      if (token === request.current) setError(toErrorMessage(reason));
    }
  }

  useEffect(() => {
    void refresh();
    return () => { request.current++; };
  }, [path]);

  function toggleConfirmation(open: boolean) {
    setAll(!versions?.length);
    setConfirm(open);
    requestAnimationFrame(() => (open ? cancel : clearButton).current?.focus());
  }

  async function clear() {
    const token = ++request.current;
    setBusy(true);
    setError('');
    setContent(null);
    try {
      await invoke('clear_versions', { path: all ? null : path });
      if (token !== request.current) return;
      setSelected('');
      setVersions([]);
    } catch (reason) {
      if (token !== request.current) return;
      setVersions(null);
      setError(toErrorMessage(reason));
    }
    setBusy(false);
    toggleConfirmation(false);
  }

  async function restore() {
    if (content === null || busy) return;
    const token = ++request.current;
    setBusy(true);
    try {
      // Other windows may have cleared or evicted this entry since it was previewed.
      const text = await invoke<string>('read_version', { path, id: selected });
      if (text !== content) throw new Error('此版本已变化，请刷新列表。');
    } catch (reason) {
      if (token !== request.current) return;
      setContent(null);
      setError(toErrorMessage(reason));
      setBusy(false);
      return;
    }
    if (token !== request.current) return;
    api.close(false);
    options.restore(content);
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) api.dismiss(); }}>
      <DialogContent
        className="modal--versions"
        onOpenAutoFocus={event => {
          event.preventDefault();
          cancel.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onEscapeKeyDown={event => {
          if (confirm && !busy) {
            event.preventDefault();
            toggleConfirmation(false);
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{confirm ? '清空版本历史？' : '本地版本历史'}</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <DialogDescription className="versions-path" title={path}>{path}</DialogDescription>
          {confirm ? (
            <>
              <label className="versions-scope">
                <input
                  type="checkbox"
                  checked={all}
                  disabled={!versions?.length || busy}
                  onChange={event => setAll(event.target.checked)}
                />
                清空所有文档的版本历史
              </label>
              <p role="status">
                将永久删除{all ? '所有文档' : '此文档'}在本机保存的历史版本。此操作无法撤销。
              </p>
            </>
          ) : (
            <>
              <p className="version-hint">
                覆盖前的内容以纯文本保存在本机，最长 30 天，每份文档最多 20 版。超过 2 MiB 的版本会跳过。
              </p>
              <div className="versions-picker">
                {versions && versions.length > 0 && (
                  <select
                    aria-label="选择版本"
                    value={selected}
                    disabled={busy}
                    onChange={event => void select(event.target.value)}
                  >
                    {versions.map(({ id, savedMs, size }, index) => (
                      <option key={id} value={id}>
                        {versions.length - index} · {timestamp.format(savedMs)} · {size < 1024 ? size + ' B' : (size / 1024).toFixed(1) + ' KiB'}
                      </option>
                    ))}
                  </select>
                )}
                {!error && content === null && (
                  <span role="status">{versions?.length === 0 ? '此文档暂无历史版本。' : '正在读取…'}</span>
                )}
                <Button variant="ghost" size="sm" disabled={busy} onClick={refresh}>刷新</Button>
              </div>
              {error && <p className="versions-error" role="alert">{error}</p>}
              {content !== null && <VersionPreview key={selected} before={content} current={current} label="历史版本" />}
            </>
          )}
        </div>
        <DialogFooter>
          {!confirm && (
            <>
              <Button
                ref={clearButton}
                variant="destructive"
                disabled={busy || versions === null}
                onClick={() => toggleConfirmation(true)}
              >
                {versions?.length === 0 ? '清空全部历史…' : '清空历史…'}
              </Button>
              <span className="modal-footer__spacer" />
            </>
          )}
          <Button
            ref={cancel}
            variant="outline"
            onClick={() => confirm ? toggleConfirmation(false) : api.dismiss()}
            disabled={confirm && busy}
          >
            {confirm ? '取消' : '关闭'}
          </Button>
          {confirm ? (
            <Button variant="destructive" disabled={busy} onClick={clear}>
              {all ? '清空全部历史' : '清空此文档历史'}
            </Button>
          ) : (
            <Button disabled={content === null || busy} onClick={restore}>恢复为新草稿</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openVersionsDialog(host: ModalHost, options: VersionsOptions): void {
  host.present(api => <VersionsDialog api={api} options={options} />);
}
