import { afterEach, describe, expect, it } from 'vitest';
import {
  desktop,
  MARKDOWN_EXTENSIONS,
  type CheckedWriteResult,
  type FileStamp,
  type FolderListing,
  type FolderMarkdownFile,
  type RecoverySnapshot,
  type WrittenFileResult,
} from '../src/bridge';

interface InvokeCall {
  cmd: string;
  args: Record<string, unknown>;
}

type Internals = { invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown> };
const target = window as unknown as { __TAURI_INTERNALS__?: Internals };

function installInvoke(responder: (call: InvokeCall) => unknown): InvokeCall[] {
  const calls: InvokeCall[] = [];
  target.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      const call = { cmd, args };
      calls.push(call);
      return responder(call);
    },
  };
  return calls;
}

afterEach(() => {
  delete target.__TAURI_INTERNALS__;
});

describe('desktop bridge contract', () => {
  it('detects the Tauri runtime dynamically from window internals', () => {
    expect(desktop.isTauri).toBe(false);
    installInvoke(() => null);
    expect(desktop.isTauri).toBe(true);
  });

  it('sends recovery snapshot commands with the exact contract names and arguments', async () => {
    const snapshot: RecoverySnapshot = {
      id: 'tab-1',
      path: 'C:\\Notes\\A.md',
      title: 'A.md',
      content: '# Draft\n',
      updatedAt: 1700000000000,
    };
    const calls = installInvoke(call => {
      if (call.cmd === 'list_recovery_snapshots') {
        return [snapshot];
      }
      return null;
    });
    await desktop.saveRecoverySnapshot(snapshot);
    expect(await desktop.listRecoverySnapshots()).toEqual([snapshot]);
    await desktop.deleteRecoverySnapshot('tab-1');
    expect(calls).toEqual([
      { cmd: 'save_recovery_snapshot', args: { snapshot } },
      { cmd: 'list_recovery_snapshots', args: {} },
      { cmd: 'delete_recovery_snapshot', args: { id: 'tab-1' } },
    ]);
    // No camelCase/snake_case drift or second argument is sent for the no-arg list command.
    expect(calls[1].args).toEqual({});
  });

  it('returns an empty list when a malformed list response is not an array', async () => {
    installInvoke(() => null);
    expect(await desktop.listRecoverySnapshots()).toEqual([]);
  });

  it('reads file stamps through file_stamp with a path argument', async () => {
    const stamp: FileStamp = {
      path: 'C:\\Notes\\A.md',
      exists: true,
      fingerprint: 'abc123',
      size: 12,
      modifiedMs: 99,
    };
    const calls = installInvoke(() => stamp);
    expect(await desktop.fileStamp('C:\\Notes\\A.md')).toEqual(stamp);
    expect(calls).toEqual([{ cmd: 'file_stamp', args: { path: 'C:\\Notes\\A.md' } }]);
  });

  it('sends checked writes positionally with expectedFingerprint and overwrite intact', async () => {
    const written: WrittenFileResult = { status: 'written', path: 'C:\\Notes\\A.md', fingerprint: 'new-fp' };
    const calls = installInvoke(() => written);
    const result = await desktop.writeMarkdownFileChecked('C:\\Notes\\A.md', '# Body\n', 'old-fp', false);
    expect(result).toEqual(written);
    expect(calls).toEqual([
      {
        cmd: 'write_markdown_file_checked',
        args: { path: 'C:\\Notes\\A.md', content: '# Body\n', expectedFingerprint: 'old-fp', overwrite: false },
      },
    ]);
  });

  it('supports the argument-object form and preserves null expectedFingerprint for new targets', async () => {
    const conflict: CheckedWriteResult = {
      status: 'conflict',
      current: { path: 'C:\\New.md', exists: false, fingerprint: null, size: null, modifiedMs: null },
    };
    const calls = installInvoke(() => conflict);
    const result = await desktop.writeMarkdownFileChecked({
      path: 'C:\\New.md',
      content: '# New\n',
      expectedFingerprint: null,
      overwrite: true,
    });
    expect(result).toEqual(conflict);
    expect(calls[0]).toEqual({
      cmd: 'write_markdown_file_checked',
      args: { path: 'C:\\New.md', content: '# New\n', expectedFingerprint: null, overwrite: true },
    });
  });

  it('returns the read fingerprint and timestamp alongside decoded Markdown', async () => {
    const file = { path: 'C:\\A.md', name: 'A.md', content: 'text', fingerprint: 'read-fp', modifiedMs: 1000 };
    const calls = installInvoke(call => {
      if (call.cmd === 'read_markdown_file') return file;
      return 'C:\\A.md';
    });
    expect(await desktop.readMarkdownFile('C:\\A.md')).toEqual(file);
    expect(await desktop.writeMarkdownFile('C:\\A.md', 'text')).toBe('C:\\A.md');
    expect(calls.map(call => call.cmd)).toEqual(['read_markdown_file', 'write_markdown_file']);
  });

  it('lists sibling markdown files through list_folder_markdown_files with documentPath intact', async () => {
    const listing: FolderListing = {
      directory: 'C:\\Notes\\Sub',
      directoryName: 'Sub',
      files: [
        { path: 'C:\\Notes\\Sub\\A.md', name: 'A.md' },
        { path: 'C:\\Notes\\Sub\\B.txt', name: 'B.txt' },
      ],
    };
    const calls = installInvoke(call => (call.cmd === 'list_folder_markdown_files' ? listing : null));
    expect(await desktop.listFolderMarkdownFiles('C:\\Notes\\Sub\\A.md')).toEqual(listing);
    expect(calls).toEqual([
      { cmd: 'list_folder_markdown_files', args: { documentPath: 'C:\\Notes\\Sub\\A.md' } },
    ]);
  });

  it('propagates the native rejection message when the folder cannot be read', async () => {
    const message = '无法读取文件夹“C:\\Gone”：文件夹不存在，可能已被移动或删除。';
    installInvoke(() => {
      throw message;
    });
    await expect(desktop.listFolderMarkdownFiles('C:\\Gone\\A.md')).rejects.toBe(message);
  });

  it('keeps the Markdown extension list available from the bridge façade', () => {
    expect(MARKDOWN_EXTENSIONS).toEqual(['md', 'markdown', 'mdown', 'mkd', 'txt']);
  });

  it('opens a document location through open_document_location with documentPath intact', async () => {
    const calls = installInvoke(() => undefined);
    await expect(desktop.openDocumentLocation('C:\\Notes\\Sub\\周报 2026.md')).resolves.toBeUndefined();
    expect(calls).toEqual([
      { cmd: 'open_document_location', args: { documentPath: 'C:\\Notes\\Sub\\周报 2026.md' } },
    ]);
  });

  it('propagates the native rejection when the document location cannot be opened', async () => {
    const message = '无法打开文件夹“C:\\Gone”：文件夹不存在，可能已被移动或删除。';
    installInvoke(() => {
      throw message;
    });
    await expect(desktop.openDocumentLocation('C:\\Gone\\A.md')).rejects.toBe(message);
  });

  it('renames through rename_markdown_file with exact camelCase arguments and returns the native result', async () => {
    const renamed: FolderMarkdownFile = { path: 'C:\\Notes\\Sub\\年度总结.md', name: '年度总结.md' };
    const calls = installInvoke(call => (call.cmd === 'rename_markdown_file' ? renamed : null));
    const result = await desktop.renameMarkdownFile('C:\\Notes\\Sub\\周报.md', '年度总结.md');
    expect(result).toBe(renamed);
    expect(result).toEqual({ path: 'C:\\Notes\\Sub\\年度总结.md', name: '年度总结.md' });
    expect(calls).toEqual([
      {
        cmd: 'rename_markdown_file',
        args: { path: 'C:\\Notes\\Sub\\周报.md', newFileName: '年度总结.md' },
      },
    ]);
    // The Rust command receives `new_file_name`; Tauri maps the camelCase key.
    expect(calls[0].args).not.toHaveProperty('new_file_name');
    expect(calls[0].args).not.toHaveProperty('newName');
  });

  it('propagates the native rename rejection message for inline display', async () => {
    const message = '无法重命名：目标文件名“已存在.md”已存在。';
    installInvoke(() => {
      throw message;
    });
    await expect(desktop.renameMarkdownFile('C:\\Notes\\A.md', '已存在.md')).rejects.toBe(message);
  });

  it('rejects malformed rename results instead of handing callers an invalid path or name', async () => {
    const malformed: unknown[] = [
      null,
      undefined,
      'C:\\Notes\\B.md',
      42,
      [],
      {},
      { path: 'C:\\Notes\\B.md' },
      { name: 'B.md' },
      { path: 7, name: 'B.md' },
      { path: 'C:\\Notes\\B.md', name: null },
      { path: 'C:\\Notes\\B.md', name: 123 },
      { path: null, name: 'B.md' },
    ];
    for (const response of malformed) {
      installInvoke(() => response);
      await expect(desktop.renameMarkdownFile('C:\\Notes\\A.md', 'B.md')).rejects.toThrow(/[\u3400-\u9fff]/);
    }
  });
});
