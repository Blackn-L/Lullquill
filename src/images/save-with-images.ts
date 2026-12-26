import type { Editor } from '@tiptap/core';
import { Transform } from '@tiptap/pm/transform';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { CheckedWriteResult } from '../bridge';
import { joinNativePath, setAssetBaseDir } from '../editor/extensions';
import { dirNameFromPath, isRelativeImageSrc } from '../lib/url';
import { pathsEqual } from '../lib/workspace';
import {
  forEachRenderedImage,
  localImageDestinations,
  localRasterPath,
  updateImageAttributes,
  type LocalImageDestination,
} from './image-assets';

export type ImagePaths = Readonly<Record<string, string>>;

interface ImageSaveResult {
  outcome: CheckedWriteResult;
  paths: ImagePaths;
}

export function writeWithImages(
  sourcePath: string,
  path: string,
  content: string,
  expectedFingerprint: string | null,
  references: LocalImageDestination[],
): Promise<ImageSaveResult> {
  return invoke('write_markdown_with_images_checked', {
    sourcePath, path, content, expectedFingerprint, references,
  });
}

function directory(path: string): string {
  return dirNameFromPath(path) || (path.startsWith('/') ? '/' : '');
}

export function changesDirectory(source: string | null, target: string): boolean {
  return !source || !pathsEqual(directory(source), directory(target));
}

/** Map offsets against the original text, including when one output name is another input name. */
export function rewriteImagePaths(markdown: string, paths: ImagePaths, selection?: { from: number; to: number }): string {
  const pieces: string[] = [];
  let cursor = 0;
  let delta = 0;
  const from = selection?.from ?? 0;
  const to = selection?.to ?? 0;
  for (const { start, end, relativePath } of localImageDestinations(markdown)) {
    const replacement = paths[relativePath];
    if (!replacement) continue;
    pieces.push(markdown.slice(cursor, start), replacement);
    cursor = end;
    const difference = replacement.length - (end - start);
    if (selection) {
      const map = (pos: number) => pos >= end
        ? pos + delta + difference
        : start + delta + Math.min(pos - start, replacement.length);
      if (from >= start) selection.from = map(from);
      if (to >= start) selection.to = map(to);
    }
    delta += difference;
  }
  return cursor ? pieces.join('') + markdown.slice(cursor) : markdown;
}

export function rewriteImageSnapshot(doc: ProseMirrorNode, paths: ImagePaths): ProseMirrorNode {
  const transaction = new Transform(doc);
  updateImageAttributes(transaction, key => paths[key]);
  return transaction.doc;
}

/** Refresh even unchanged src attributes: ProseMirror keeps their existing DOM on a path change. */
export function refreshImageDirectory(editor: Editor, path: string, paths?: ImagePaths): void {
  const base = directory(path);
  setAssetBaseDir(base);
  if (paths) {
    const transaction = editor.state.tr;
    updateImageAttributes(transaction, key => paths[key]);
    if (transaction.docChanged) {
      editor.view.dispatch(transaction.setMeta('addToHistory', false).setMeta('preventUpdate', true));
    }
  }
  forEachRenderedImage(editor, (image, src) => {
    if (!isRelativeImageSrc(src)) return;
    try {
      const url = convertFileSrc(joinNativePath(base, localRasterPath(src) ?? src));
      if (image.getAttribute('src') !== url) image.src = url;
    } catch {
      image.src = src;
    }
  });
}
