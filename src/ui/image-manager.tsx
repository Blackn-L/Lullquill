import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { Editor } from '@tiptap/core';
import { open } from '@tauri-apps/plugin-dialog';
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
import {
  ASSETS_DIRECTORY,
  IMAGE_EXTENSIONS,
  classifyImageAssets,
  defaultReferenceCaseInsensitive,
  fileNameOfPath,
  formatBytes,
  forEachRenderedImage,
  normalizeAssetReference,
  normalizeRenamedImageFileName,
  planImageReferenceRewrite,
  renameRichImageReferences,
  type ImageReferenceMatchOptions,
  type ImageReferenceRewritePlan,
  type MissingImageReference,
} from '@/images/image-assets';
import {
  createNativeImageGateway,
  imageErrorMessage,
  type ImageAsset,
  type ImageGateway,
  type ImageToastKind,
  type TrashedImage,
} from '@/images/image-bridge';
import type { ModalApi, ModalHost } from './modal';
import '@/styles/images.css';

/**
 * Host adapter awaited after a rename has succeeded on disk. It receives the
 * old/new document-relative paths plus the platform case-matching options and
 * must rewrite the document and update the host's live Markdown snapshot
 * before the returned promise resolves. The returned count is informational.
 * If it throws (or the live snapshot still contains old references), the
 * manager attempts to roll the disk rename back; see the fallback guidance.
 * When omitted the manager falls back to updating the rich editor itself
 * (wysiwyg mode with a live editor only).
 */
export type ImageReferenceUpdater = (
  oldRelativePath: string,
  newRelativePath: string,
  options?: ImageReferenceMatchOptions,
) => number | void | Promise<number | void>;

export interface ImageManagerOptions {
  documentPath: string | null;
  getMarkdown: () => string;
  isCurrentDocument?: () => boolean;
  mode: 'wysiwyg' | 'source';
  editor: Editor | null;
  onToast: (message: string, kind: ImageToastKind) => void;
  onChanged?: () => void;
  gateway?: ImageGateway;
  onRenameReference?: ImageReferenceUpdater;
  /** Alias for `onRenameReference`. */
  renameReference?: ImageReferenceUpdater;
}

type LoadState = 'loading' | 'ready' | 'error';

interface RenameDraft {
  relativePath: string;
  value: string;
  error: string | null;
}

type Operation = { kind: 'trash' | 'restore' | 'repair' } | { kind: 'rename'; relativePath: string };

// Restoring the same path doesn't dispatch an editor transaction. Retry only
// matching rendered images, keeping the original Markdown and undo history.
function reloadImage(editor: Editor, path: string, caseInsensitive: boolean) {
  forEachRenderedImage(editor, (image, raw) => {
    const src = normalizeAssetReference(raw);
    if (src !== path && !(caseInsensitive && src?.toLowerCase() === path.toLowerCase())) return;
    const url = image.getAttribute('src');
    if (url) image.setAttribute('src', url);
  });
}

function batchTime(batch: string) {
  const date = new Date(Number(batch));
  return Number.isNaN(date.getTime()) ? batch : date.toLocaleString('zh-CN', { hour12: false });
}

function modalStyle(width: number): CSSProperties {
  return { '--lq-modal-width': `${width}px` } as CSSProperties;
}

function ImageManagerDialog({
  api,
  options,
}: {
  api: ModalApi;
  options: ImageManagerOptions;
}) {
  const documentPath =
    typeof options.documentPath === 'string' && options.documentPath.trim()
      ? options.documentPath
      : null;
  const gateway = useMemo<ImageGateway>(
    () => options.gateway ?? createNativeImageGateway(),
    [options.gateway],
  );

  const [assets, setAssets] = useState<ImageAsset[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashed, setTrashed] = useState<TrashedImage[] | null>(null);
  const [trashError, setTrashError] = useState<string | null>(null);
  const [status, setStatus] = useState<LoadState>(() => (documentPath ? 'loading' : 'ready'));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [rename, setRename] = useState<RenameDraft | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const aliveRef = useRef(true);
  const requestIdRef = useRef(0);
  const selectAllRef = useRef<HTMLInputElement>(null);
  /** Synchronous mirror of `operation`: close guards must not wait for a re-render. */
  const operationRef = useRef<Operation | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  const beginOperation = useCallback((next: Operation) => {
    // Set the ref first so any close attempt in the same task is already blocked.
    operationRef.current = next;
    if (aliveRef.current) {
      setOperation(next);
    }
  }, []);

  const endOperation = useCallback(() => {
    operationRef.current = null;
    if (aliveRef.current) {
      setOperation(null);
    }
  }, []);

  const requestClose = useCallback(() => {
    if (operationRef.current !== null) {
      return;
    }
    api.dismiss();
  }, [api]);

  const readMarkdownSnapshot = useCallback((): string | null => {
    try {
      return options.getMarkdown() || '';
    } catch (error) {
      console.warn('[Lullquill] Image manager could not read Markdown snapshot', error);
      return null;
    }
  }, [options.getMarkdown]);

  const toast = useCallback(
    (message: string, kind: ImageToastKind) => {
      try {
        options.onToast(message, kind);
      } catch (error) {
        console.warn('[Lullquill] Image manager toast handler failed', error);
      }
    },
    [options.onToast],
  );

  const notifyChanged = useCallback(() => {
    try {
      options.onChanged?.();
    } catch (error) {
      console.warn('[Lullquill] Image manager onChanged handler failed', error);
    }
  }, [options.onChanged]);

  const loadAssets = useCallback(async (): Promise<void> => {
    if (!documentPath) {
      setStatus('ready');
      return;
    }
    const requestId = (requestIdRef.current += 1);
    setStatus('loading');
    setLoadError(null);
    try {
      const listed = await gateway.listImageAssets(documentPath);
      if (!aliveRef.current || requestId !== requestIdRef.current) {
        return;
      }
      setAssets(Array.isArray(listed) ? listed : []);
      setSelected(new Set());
      setStatus('ready');
    } catch (error) {
      if (!aliveRef.current || requestId !== requestIdRef.current) {
        return;
      }
      setLoadError(imageErrorMessage(error));
      setStatus('error');
    }
  }, [documentPath, gateway]);

  useEffect(() => {
    setRename(null);
    setActionError(null);
    void loadAssets();
  }, [loadAssets]);

  // A long-lived document can have many batches. Scan them only on demand.
  useEffect(() => {
    if (!trashOpen || !documentPath || status !== 'ready' || !gateway.listTrashedImages) return;
    let cancelled = false;
    setTrashed(null);
    setTrashError(null);
    void gateway.listTrashedImages(documentPath).then(
      entries => {
        if (!cancelled) setTrashed(entries);
      },
      error => {
        if (!cancelled) setTrashError(imageErrorMessage(error));
      },
    );
    return () => { cancelled = true; };
  }, [assets, documentPath, gateway, status, trashOpen]);

  const caseInsensitive = useMemo(() => defaultReferenceCaseInsensitive(), []);
  const matchOptions: ImageReferenceMatchOptions = useMemo(() => ({
    caseInsensitive,
    existingAssetPaths: assets.map(item => item.relativePath),
  }), [assets, caseInsensitive]);
  const updater = options.onRenameReference ?? options.renameReference;
  const richEditor = options.mode === 'wysiwyg' && options.editor && !options.editor.isDestroyed
    ? options.editor
    : null;
  let markdown = '';
  if (documentPath) {
    markdown = readMarkdownSnapshot() ?? '';
  }
  const classification = useMemo(
    () => classifyImageAssets(assets, markdown, { caseInsensitive }),
    [assets, markdown, caseInsensitive],
  );
  const unusedPaths = useMemo(
    () => classification.unused.map(asset => asset.relativePath),
    [classification],
  );
  const unusedPathSet = useMemo(() => new Set(unusedPaths), [unusedPaths]);
  const selectedPaths = useMemo(
    () => unusedPaths.filter(path => selected.has(path)),
    [unusedPaths, selected],
  );
  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const allUnusedSelected = unusedPaths.length > 0 && selectedPaths.length === unusedPaths.length;
  const someUnusedSelected = selectedPaths.length > 0 && !allUnusedSelected;
  const busy = status === 'loading' || operation !== null;

  useEffect(() => {
    const checkbox = selectAllRef.current;
    if (checkbox) {
      checkbox.indeterminate = someUnusedSelected;
    }
  }, [someUnusedSelected, allUnusedSelected, status, unusedPaths.length]);

  const handleRefresh = () => {
    if (busy || operationRef.current !== null || !documentPath) {
      return;
    }
    setRename(null);
    setActionError(null);
    void loadAssets();
  };

  const toggleSelected = (relativePath: string) => {
    if (busy || operationRef.current !== null || !unusedPathSet.has(relativePath)) {
      return;
    }
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(relativePath)) {
        next.delete(relativePath);
      } else {
        next.add(relativePath);
      }
      return next;
    });
  };

  const handleToggleAll = () => {
    if (busy || operationRef.current !== null) {
      return;
    }
    setSelected(previous => {
      const next = new Set(previous);
      if (allUnusedSelected) {
        for (const path of unusedPaths) {
          next.delete(path);
        }
      } else {
        for (const path of unusedPaths) {
          next.add(path);
        }
      }
      return next;
    });
  };

  const startRename = (asset: ImageAsset) => {
    if (busy || operationRef.current !== null) {
      return;
    }
    setActionError(null);
    setRename({
      relativePath: asset.relativePath,
      value: asset.fileName || fileNameOfPath(asset.relativePath),
      error: null,
    });
  };

  const cancelRename = () => {
    if (operationRef.current !== null) {
      return;
    }
    setRename(null);
  };

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (operationRef.current === null) {
      setRename(null);
    }
  };

  const updateReferences = async (
    oldRel: string,
    newRel: string,
    plan: ImageReferenceRewritePlan | null,
    action: 'rename' | 'repair',
  ) => {
    let referenceError: string | null = null;
    if (newRel !== oldRel) {
      try {
        if (updater) {
          await updater(oldRel, newRel, matchOptions);
        } else if (richEditor) {
          const updatedCount = renameRichImageReferences(richEditor, oldRel, newRel, matchOptions);
          if (plan && plan.replacementCount > 0 && updatedCount < plan.replacementCount) {
            throw new Error(`编辑器仅更新了 ${updatedCount}/${plan.replacementCount} 处图片引用`);
          }
          if (updatedCount === 0 && plan && plan.renderedReferenceCount > 0) {
            throw new Error('未能定位富文本编辑器中的图片引用');
          }
        } else if (action === 'repair') {
          throw new Error('没有可用的文档引用更新方式');
        }

        // Independently verify through the host's live snapshot that no old
        // live reference remains (a silent no-op callback is caught here).
        const afterMarkdown = readMarkdownSnapshot();
        if (action === 'repair') {
          const verified = afterMarkdown !== null
            && planImageReferenceRewrite(afterMarkdown, newRel, newRel, matchOptions).renderedReferenceCount > 0;
          if (!verified) throw new Error('未能确认新的图片引用');
        }
        if (afterMarkdown !== null) {
          const remaining = planImageReferenceRewrite(afterMarkdown, oldRel, newRel, matchOptions);
          if (
            remaining.replacementCount > 0
            || remaining.renderedReferenceCount > 0
            || remaining.unresolved.length > 0
          ) {
            throw new Error('文档中仍存在未更新的图片引用');
          }
        }
      } catch (error) {
        referenceError = imageErrorMessage(error);
      }
    }

    // An updater can throw after it already changed the document (or leave it
    // partially updated). Inspect the live snapshot before deciding whether a
    // disk rollback is safe: rolling back a fully updated document would
    // itself break every rewritten reference.
    let skipRollback = false;
    let callbackErrorNotice: string | null = null;
    if (referenceError && newRel !== oldRel) {
      const failureSnapshot = readMarkdownSnapshot();
      if (action === 'repair' && failureSnapshot === null) skipRollback = true;
      if (failureSnapshot !== null) {
        const oldRemaining = planImageReferenceRewrite(failureSnapshot, oldRel, newRel, matchOptions);
        const newRemaining = planImageReferenceRewrite(failureSnapshot, newRel, newRel, matchOptions);
        const oldPresent = oldRemaining.replacementCount > 0
          || oldRemaining.renderedReferenceCount > 0
          || oldRemaining.unresolved.length > 0;
        const newPresent = newRemaining.replacementCount > 0
          || newRemaining.renderedReferenceCount > 0
          || newRemaining.unresolved.length > 0;
        if (!oldPresent && newPresent) {
          // The document is already fully migrated; keep disk and doc at newRel.
          callbackErrorNotice = referenceError;
          referenceError = null;
        } else if (oldPresent && newPresent) {
          // Partial update: rolling back would break the refs already moved.
          skipRollback = true;
        }
      }
    }

    return { referenceError, skipRollback, callbackErrorNotice };
  };

  const submitRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!documentPath || !rename || operationRef.current !== null) {
      return;
    }
    const asset = assets.find(item => item.relativePath === rename.relativePath);
    if (!asset) {
      setRename(null);
      return;
    }
    const oldRel = asset.relativePath;
    const oldFileName = asset.fileName || fileNameOfPath(oldRel);
    const validated = normalizeRenamedImageFileName(rename.value, oldFileName);
    if (!validated.ok) {
      setRename(current =>
        current && current.relativePath === oldRel ? { ...current, error: validated.error } : current,
      );
      return;
    }
    if (validated.fileName === asset.fileName) {
      setRename(null);
      return;
    }

    const expectedNewRel = `${ASSETS_DIRECTORY}/${validated.fileName}`;
    // Preflight against the live Markdown before touching the disk. Anything
    // that looks like a live image/link reference but was not covered by the
    // rewrite is refused explicitly instead of renaming into a broken link.
    const snapshot = readMarkdownSnapshot();
    const plan =
      snapshot === null
        ? null
        : planImageReferenceRewrite(snapshot, oldRel, expectedNewRel, matchOptions);
    if (plan && plan.unresolved.length > 0) {
      setRename(current =>
        current && current.relativePath === oldRel
          ? {
              ...current,
              error: '无法安全地自动更新文档中的全部图片引用，已取消重命名（未修改文件）。请先手动调整相关引用后再试。',
            }
          : current,
      );
      return;
    }
    const wasReferenced = classification.rows.some(
      row => row.relativePath === oldRel && row.status === 'referenced',
    );
    const needsDocumentUpdate = plan
      ? plan.replacementCount > 0
        || plan.renderedReferenceCount > 0
        || plan.unresolved.length > 0
      : wasReferenced;
    if (!updater && !richEditor && needsDocumentUpdate) {
      const message = options.mode === 'source'
        ? '当前为源码模式且未接入引用更新适配器，无法自动更新文档中的图片引用，已取消重命名（未修改文件）。'
        : '富文本编辑器不可用，无法自动更新文档中的图片引用，已取消重命名（未修改文件）。';
      setRename(current =>
        current && current.relativePath === oldRel ? { ...current, error: message } : current,
      );
      return;
    }

    beginOperation({ kind: 'rename', relativePath: oldRel });
    setRename(current => (current ? { ...current, error: null } : current));
    setActionError(null);

    let returnedPath: string;
    try {
      returnedPath = await gateway.renameImageAsset(documentPath, oldRel, validated.fileName);
    } catch (error) {
      const message = imageErrorMessage(error);
      if (aliveRef.current) {
        // Keep the inline editor open with the backend's collision/validation error.
        setRename(current =>
          current && current.relativePath === oldRel ? { ...current, error: message } : current,
        );
        toast(`重命名失败：${message}`, 'error');
      }
      endOperation();
      return;
    }

    const newRel =
      typeof returnedPath === 'string' && returnedPath.trim()
        ? returnedPath.trim()
        : expectedNewRel;
    const updatedAsset: ImageAsset = {
      ...asset,
      relativePath: newRel,
      fileName: fileNameOfPath(newRel) || validated.fileName,
    };

    // The disk rename has succeeded. From here on the document update MUST run
    // even if the component was force-unmounted: closing the dialog through
    // normal routes is blocked while the operation is active, and an external
    // unmount must still not leave disk and document inconsistent.
    const { referenceError, skipRollback, callbackErrorNotice } =
      await updateReferences(oldRel, newRel, plan, 'rename');

    if (referenceError) {
      // Best-effort rollback so disk and document stay consistent. The old
      // document still points at oldRel, so restoring the old file name makes
      // both sides agree again.
      let rolledBack = false;
      let rollbackError: string | null = null;
      if (newRel !== oldRel && !skipRollback) {
        try {
          const restored = await gateway.renameImageAsset(documentPath, newRel, oldFileName);
          rolledBack = typeof restored === 'string' && restored.trim().length > 0;
          if (!rolledBack) {
            rollbackError = '恢复操作未返回有效路径';
          }
        } catch (error) {
          rollbackError = imageErrorMessage(error);
        }
      }
      if (rolledBack) {
        if (aliveRef.current) {
          setRename(current =>
            current && current.relativePath === oldRel
              ? {
                  ...current,
                  error: `图片重命名失败，已恢复原文件名：${referenceError}。请检查文档引用是否完整。`,
                }
              : current,
          );
        }
        toast(
          `图片重命名失败，已恢复原文件名：${referenceError}。请检查文档引用是否完整。`,
          'error',
        );
        endOperation();
        return;
      }

      // Rollback unavailable, skipped or failed: the disk file is now at
      // newRel (or in an uncertain state), so update the list to match reality
      // and give the user explicit manual repair instructions.
      const recoveryNote = skipRollback
        ? '文档中已出现部分新引用，已跳过自动回滚，'
        : `自动恢复原文件名失败${rollbackError ? `（${rollbackError}）` : ''}，`;
      const guidance =
        `图片已重命名为 ${newRel}，但更新文档引用失败：${referenceError}。`
        + `${recoveryNote}请手动将文档中的 ${oldRel} 替换为 ${newRel}。`;
      if (aliveRef.current) {
        setAssets(previous =>
          previous.map(item => (item.relativePath === oldRel ? updatedAsset : item)),
        );
        setSelected(previous => {
          const next = new Set(previous);
          next.delete(oldRel);
          return next;
        });
        setRename(null);
        setActionError(guidance);
      }
      toast(guidance, 'error');
      notifyChanged();
      endOperation();
      return;
    }

    if (aliveRef.current) {
      setAssets(previous =>
        previous.map(item => (item.relativePath === oldRel ? updatedAsset : item)),
      );
      setSelected(previous => {
        if (!previous.has(oldRel)) {
          return previous;
        }
        const next = new Set(previous);
        next.delete(oldRel);
        return next;
      });
      setRename(null);
    }
    notifyChanged();
    if (callbackErrorNotice) {
      toast(`文档引用已更新，但宿主回调报告错误：${callbackErrorNotice}`, 'error');
    }
    endOperation();
  };

  const handleTrash = async () => {
    if (!documentPath || operationRef.current !== null || selectedPaths.length === 0) {
      return;
    }
    const paths = [...selectedPaths];
    beginOperation({ kind: 'trash' });
    setActionError(null);
    try {
      const moved = await gateway.trashImageAssets(documentPath, paths);
      const movedPaths = Array.isArray(moved)
        ? moved.filter((path): path is string => typeof path === 'string')
        : [];
      if (movedPaths.length === 0) {
        if (aliveRef.current) {
          setActionError('没有图片被移动，请刷新后重试。');
        }
        return;
      }
      const movedSet = new Set(movedPaths);
      if (aliveRef.current) {
        setAssets(previous => previous.filter(item => !movedSet.has(item.relativePath)));
        setSelected(previous => {
          const next = new Set(previous);
          for (const path of movedSet) {
            next.delete(path);
          }
          return next;
        });
        setRename(current => (current && movedSet.has(current.relativePath) ? null : current));
      }
      toast(`已移动 ${movedPaths.length} 个未引用图片到回收目录`, 'success');
      notifyChanged();
    } catch (error) {
      const message = imageErrorMessage(error);
      if (aliveRef.current) {
        setActionError(`移动图片失败：${message}`);
      }
      toast(`移动图片失败：${message}`, 'error');
    } finally {
      endOperation();
    }
  };

  const recover = async (
    kind: 'restore' | 'repair',
    action: (documentPath: string) => Promise<string | null>,
  ) => {
    if (!documentPath || busy || operationRef.current !== null) return;
    beginOperation({ kind });
    setRename(null);
    setActionError(null);
    try {
      const restored = await action(documentPath);
      if (!restored) return; // The picker was cancelled.
      if (richEditor && !richEditor.isDestroyed && options.isCurrentDocument?.() !== false) {
        reloadImage(richEditor, restored, caseInsensitive);
      }
      const verb = kind === 'restore' ? '已还原' : '已重新定位';
      toast(`${verb}：${restored}`, 'success');
      notifyChanged();
    } catch (error) {
      const message = imageErrorMessage(error);
      if (aliveRef.current) setActionError(message);
      toast(message, 'error');
    } finally {
      endOperation();
    }
    if (aliveRef.current) await loadAssets();
  };

  const restore = (item: TrashedImage) => {
    const restoreImage = gateway.restoreTrashedImage;
    if (!restoreImage) return;
    void recover('restore', path => restoreImage(path, item.batch, item.fileName));
  };

  const repair = (missing: MissingImageReference) => {
    const repairImage = gateway.repairMissingImage;
    if (!repairImage) return;
    void recover('repair', async path => {
      const snapshot = readMarkdownSnapshot();
      if (snapshot === null) throw new Error('无法读取当前文档，请重新打开图片资源。');
      const source = await open({
        title: `重新定位 ${missing.fileName}`,
        multiple: false,
        directory: false,
        filters: [{ name: '图片', extensions: [...IMAGE_EXTENSIONS] }],
      });
      if (typeof source !== 'string' || !source) return null;
      const isCurrent = () => aliveRef.current && options.isCurrentDocument?.() !== false
        && readMarkdownSnapshot() === snapshot;
      if (!isCurrent()) throw new Error('文档已变化，请重新打开图片资源。');

      const oldRel = missing.relativePath;
      const direct = oldRel === `${ASSETS_DIRECTORY}/${missing.fileName}`;
      const asset = await repairImage(path, direct ? oldRel : null, source);
      const newRel = asset.relativePath;
      if (newRel === oldRel) return newRel;

      // A format change, occupied target or nested reference needs a fresh
      // asset. Reuse rename verification, but only undo the newly made copy.
      const plan = planImageReferenceRewrite(snapshot, oldRel, newRel, matchOptions);
      let error: string;
      if (!isCurrent()) {
        error = '文档已变化，请重新打开图片资源。';
      } else if (plan.unresolved.length || !plan.replacementCount) {
        error = '无法安全地自动更新全部图片引用。';
      } else {
        const result = await updateReferences(oldRel, newRel, plan, 'repair');
        if (!result.referenceError) {
          if (result.callbackErrorNotice) toast(result.callbackErrorNotice, 'error');
          return newRel;
        }
        if (result.skipRollback) {
          throw new Error(`${result.referenceError}，已保留 ${newRel}，请检查文档引用。`);
        }
        error = result.referenceError;
      }
      try {
        const moved = await gateway.trashImageAssets(path, [newRel]);
        if (!moved.includes(newRel)) throw new Error('未能移入回收站');
      } catch (rollbackError) {
        throw new Error(`${error} 副本 ${newRel} 回收失败：${imageErrorMessage(rollbackError)}`);
      }
      throw new Error(`${error} 新副本已移到回收站。`);
    });
  };

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          requestClose();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--images image-manager-dialog"
        style={modalStyle(680)}
        closeLabel="关闭图片资源"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        data-busy={operation !== null ? 'true' : undefined}
        onEscapeKeyDown={event => {
          if (operationRef.current !== null) {
            event.preventDefault();
          }
        }}
        onPointerDownOutside={event => {
          if (operationRef.current !== null) {
            event.preventDefault();
          }
        }}
        onInteractOutside={event => {
          if (operationRef.current !== null) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>图片资源</DialogTitle>
        </DialogHeader>
        <div
          className="modal-body image-manager"
          data-slot="image-manager"
          aria-busy={operation !== null ? true : undefined}
        >
          <DialogDescription className="image-manager__intro">
            本地图片保存在文档同级的 assets 目录。未引用的图片可移到回收站。
          </DialogDescription>

          {!documentPath ? (
            <div className="image-manager__empty" role="status">
              <p className="image-manager__empty-title">请先保存文档后管理图片资源</p>
              <p className="image-manager__empty-hint">
                保存文档后，粘贴或拖入的图片会存放在文档同级的 assets 目录中。
              </p>
            </div>
          ) : status === 'loading' ? (
            <div className="image-manager__empty" role="status" aria-busy="true" aria-live="polite">
              <p className="image-manager__empty-title">正在读取图片资源…</p>
            </div>
          ) : status === 'error' ? (
            <div className="image-manager__error-panel" role="alert">
              <p className="image-manager__error-text">读取图片资源失败：{loadError ?? '未知错误'}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="btn"
                onClick={() => {
                  setActionError(null);
                  void loadAssets();
                }}
              >
                重试
              </Button>
            </div>
          ) : (
            <>
              {actionError && (
                <p className="image-manager__alert" role="alert">
                  {actionError}
                </p>
              )}

              {assets.length === 0 && classification.missing.length === 0 ? (
                <div className="image-manager__empty" role="status">
                  <p className="image-manager__empty-title">还没有本地图片</p>
                  <p className="image-manager__empty-hint">
                    在编辑器中粘贴或拖入图片后，会保存在文档同级的 assets 目录中。
                  </p>
                </div>
              ) : (
                <>
                  <div className="image-manager__summary" role="status" aria-live="polite">
                    <span>共 {assets.length} 张</span>
                    <span className="image-manager__dot" aria-hidden="true">·</span>
                    <span>已引用 {classification.referenced.length}</span>
                    <span className="image-manager__dot" aria-hidden="true">·</span>
                    <span>未引用 {classification.unused.length}</span>
                    {classification.missing.length > 0 && (
                      <>
                        <span className="image-manager__dot" aria-hidden="true">·</span>
                        <span className="image-manager__summary-missing">
                          缺失引用 {classification.missing.length}
                        </span>
                      </>
                    )}
                  </div>

                  {classification.unused.length > 0 && (
                    <div className="image-manager__list-header">
                      <label className="image-manager__select-all">
                        <input
                          ref={selectAllRef}
                          type="checkbox"
                          checked={allUnusedSelected}
                          onChange={handleToggleAll}
                          disabled={busy}
                          aria-label="全选未引用"
                        />
                        <span>全选未引用</span>
                      </label>
                      <span className="image-manager__selected-count">
                        已选 {selectedPaths.length} / {unusedPaths.length}
                      </span>
                    </div>
                  )}

                  {assets.length > 0 && (
                    <ul className="image-manager__list" aria-label="本地图片资源">
                      {classification.rows.map(asset => {
                        const isEditing = rename?.relativePath === asset.relativePath;
                        const isUnused = asset.status === 'unused';
                        return (
                          <li
                            key={asset.relativePath}
                            className={`image-manager__row image-manager__row--${asset.status}`}
                            data-asset-path={asset.relativePath}
                            data-asset-status={asset.status}
                          >
                            <div className="image-manager__check">
                              {isUnused ? (
                                <input
                                  type="checkbox"
                                  data-role="asset-select"
                                  aria-label={`选择 ${asset.fileName}`}
                                  checked={selectedSet.has(asset.relativePath)}
                                  onChange={() => toggleSelected(asset.relativePath)}
                                  disabled={busy || isEditing}
                                />
                              ) : (
                                <span className="image-manager__check-placeholder" aria-hidden="true" />
                              )}
                            </div>

                            {isEditing && rename ? (
                              <form className="image-manager__rename-form" onSubmit={submitRename}>
                                <Input
                                  autoFocus
                                  data-role="rename-input"
                                  className="image-manager__rename-input"
                                  aria-label={`重命名 ${asset.fileName}`}
                                  aria-invalid={rename.error ? true : undefined}
                                  autoComplete="off"
                                  spellCheck={false}
                                  value={rename.value}
                                  disabled={operation !== null}
                                  onChange={event => {
                                    const value = event.target.value;
                                    setRename(current =>
                                      current && current.relativePath === asset.relativePath
                                        ? { ...current, value, error: null }
                                        : current,
                                    );
                                  }}
                                  onKeyDown={handleRenameKeyDown}
                                />
                                <Button
                                  type="submit"
                                  variant="default"
                                  size="sm"
                                  className="image-manager__rename-save"
                                  disabled={operation !== null}
                                >
                                  保存
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={cancelRename}
                                  disabled={operation !== null}
                                >
                                  取消
                                </Button>
                              </form>
                            ) : (
                              <>
                                <div className="image-manager__file">
                                  <span className="image-manager__name" title={asset.fileName}>
                                    {asset.fileName}
                                  </span>
                                  <span className="image-manager__path" title={asset.relativePath}>
                                    {asset.relativePath}
                                  </span>
                                </div>
                                <span className="image-manager__size">{formatBytes(asset.bytes)}</span>
                                <span
                                  className={`image-manager__badge image-manager__badge--${asset.status}`}
                                  title={
                                    isUnused
                                      ? '文档中没有引用此图片，可移到回收目录'
                                      : `文档中引用此图片 ${asset.referenceCount} 处`
                                  }
                                >
                                  {isUnused
                                    ? '未引用'
                                    : `已引用${asset.referenceCount > 1 ? ` ${asset.referenceCount} 处` : ''}`}
                                </span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="image-manager__rename-button"
                                  aria-label={`重命名 ${asset.fileName}`}
                                  onClick={() => startRename(asset)}
                                  disabled={busy}
                                >
                                  重命名
                                </Button>
                              </>
                            )}

                            {isEditing && rename?.error && (
                              <p className="image-manager__row-error" role="alert">
                                {rename.error}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {classification.missing.length > 0 && (
                    <section className="image-manager__missing" aria-label="缺失引用">
                      <h3 className="image-manager__section-title">
                        缺失引用 ({classification.missing.length})
                      </h3>
                      <p className="image-manager__section-hint">
                        选择本地图片补回缺失文件。格式不同或原名已被占用时，将另存副本并更新引用。
                      </p>
                      <ul className="image-manager__list image-manager__list--missing">
                        {classification.missing.map(reference => (
                          <li
                            key={reference.relativePath}
                            className="image-manager__row image-manager__row--missing"
                            data-missing-ref={reference.relativePath}
                          >
                            <div className="image-manager__check">
                              <span className="image-manager__check-placeholder" aria-hidden="true" />
                            </div>
                            <div className="image-manager__file">
                              <span className="image-manager__name" title={reference.fileName}>
                                {reference.fileName}
                              </span>
                              <span className="image-manager__path" title={reference.relativePath}>
                                {reference.relativePath}
                              </span>
                            </div>
                            <span className="image-manager__size">—</span>
                            <span className="image-manager__badge image-manager__badge--missing">
                              引用缺失
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              data-action="repair-image"
                              aria-label={`重新定位 ${reference.fileName}`}
                              onClick={() => repair(reference)}
                              disabled={busy || !gateway.repairMissingImage}
                            >
                              重新定位…
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              )}
              {gateway.listTrashedImages && gateway.restoreTrashedImage && (
                <section className="image-manager__recycle" aria-label="图片回收站">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-action="toggle-image-trash"
                    aria-expanded={trashOpen}
                    disabled={busy}
                    onClick={() => setTrashOpen(value => !value)}
                  >
                    <span className="image-manager__chevron" aria-hidden="true" />
                    回收站
                  </Button>
                  {trashOpen && (
                    trashError ? (
                      <p className="image-manager__alert" role="alert">{trashError}</p>
                    ) : !trashed?.length ? (
                      <p className="image-manager__section-hint" role="status">
                        {trashed ? '回收站为空' : '正在读取回收站…'}
                      </p>
                    ) : (
                      <>
                        <p className="image-manager__section-hint">
                          还原到 assets 目录。遇到同名文件时保留两份，现有引用不变。
                        </p>
                        <ul className="image-manager__list image-manager__list--recycle">
                          {trashed.map(item => (
                            <li
                              key={`${item.batch}/${item.fileName}`}
                              className="image-manager__row image-manager__row--recycle"
                            >
                              <div className="image-manager__file">
                                <span className="image-manager__name" title={item.fileName}>
                                  {item.fileName}
                                </span>
                                <span className="image-manager__path" title={item.batch}>
                                  {batchTime(item.batch)} 移入
                                </span>
                              </div>
                              <span className="image-manager__size">{formatBytes(item.bytes)}</span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                data-action="restore-image"
                                aria-label={`还原 ${item.fileName}（${batchTime(item.batch)} 移入）`}
                                disabled={busy}
                                onClick={() => restore(item)}
                              >
                                还原
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </>
                    )
                  )}
                </section>
              )}
            </>
          )}
        </div>
        <DialogFooter className="image-manager__footer">
          <Button
            type="button"
            variant="destructive"
            className="btn image-manager__trash"
            data-action="trash-unreferenced"
            onClick={() => void handleTrash()}
            disabled={!documentPath || busy || selectedPaths.length === 0}
          >
            移到回收目录 ({selectedPaths.length})
          </Button>
          <span className="modal-footer__spacer" aria-hidden="true" />
          <Button
            type="button"
            variant="outline"
            className="btn"
            data-action="refresh-assets"
            onClick={handleRefresh}
            disabled={!documentPath || busy}
          >
            刷新
          </Button>
          <Button
            type="button"
            variant="default"
            className="btn btn--primary"
            data-action="close"
            onClick={requestClose}
            disabled={operation !== null}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Open the local image resource manager in the shared modal host. Resolves
 * once the dialog has closed. Only existing assets in `assets/` are listed;
 * unreferenced ones can be selected and moved reversibly to the recycle
 * directory, while referenced assets stay protected from cleanup.
 */
export function openImageManager(host: ModalHost, options: ImageManagerOptions): Promise<void> {
  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      host.close();
      resolve();
    };
    host.present(api => <ImageManagerDialog api={api} options={options} />, {
      onDismiss: finish,
      // Direct openers (the menu action) do not wait on loadDialogs(), so its
      // rejection toast never applies here. Surface load/mount failures once
      // through the same toast channel; ModalHost then settles `finish`.
      onRuntimeError: error => {
        try {
          options.onToast(`无法打开图片资源：${imageErrorMessage(error)}`, 'error');
        } catch (toastError) {
          console.warn('[Lullquill] Image manager error toast handler failed', toastError);
        }
      },
    });
  });
}
