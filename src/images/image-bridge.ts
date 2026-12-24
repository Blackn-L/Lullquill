import { invoke } from '@tauri-apps/api/core';

/** A raster image stored next to the document in its `assets/` directory. */
export interface ImageAsset {
  /** Document-relative path, always `assets/<file>`. */
  relativePath: string;
  fileName: string;
  bytes: number;
  mime: string;
}

export type ImageToastKind = 'success' | 'info' | 'error';

/**
 * Commands the image controller and resource manager need from the desktop
 * shell. Everything is expressed with plain arguments so tests (and future
 * transports) can inject a fake gateway without a Tauri runtime.
 */
export interface NativeImageGateway {
  saveImageAsset(
    documentPath: string,
    dataBase64: string,
    suggestedName?: string | null,
  ): Promise<ImageAsset>;
  importImageAssetFile(documentPath: string, sourcePath: string): Promise<ImageAsset>;
  listImageAssets(documentPath: string): Promise<ImageAsset[]>;
  renameImageAsset(
    documentPath: string,
    relativePath: string,
    newFileName: string,
  ): Promise<string>;
  trashImageAssets(documentPath: string, relativePaths: string[]): Promise<string[]>;
}

/** Plain name used by the controller / manager options. */
export type ImageGateway = NativeImageGateway;

/** True when running inside the Tauri webview (same probe as `desktop.isTauri`). */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Turn an unknown rejection from the image commands into readable text. */
export function imageErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error.trim() || '未知错误';
  }
  if (error instanceof Error) {
    return error.message || '未知错误';
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message;
    }
  }
  try {
    const serialized = JSON.stringify(error);
    if (serialized && serialized !== '{}') {
      return serialized;
    }
  } catch {
    // fall through
  }
  return '未知错误';
}

/**
 * Desktop gateway. It lives in its own module so the image feature never has
 * to touch the shared `bridge.ts` facade while that file is being changed.
 */
export function createNativeImageGateway(): NativeImageGateway {
  return {
    saveImageAsset(documentPath, dataBase64, suggestedName) {
      return invoke<ImageAsset>('save_image_asset', {
        documentPath,
        dataBase64,
        suggestedName: suggestedName ?? null,
      });
    },

    importImageAssetFile(documentPath, sourcePath) {
      return invoke<ImageAsset>('import_image_asset_file', { documentPath, sourcePath });
    },

    async listImageAssets(documentPath) {
      const result = await invoke<ImageAsset[]>('list_image_assets', { documentPath });
      return Array.isArray(result) ? result : [];
    },

    async renameImageAsset(documentPath, relativePath, newFileName) {
      return invoke<string>('rename_image_asset', { documentPath, relativePath, newFileName });
    },

    async trashImageAssets(documentPath, relativePaths) {
      const result = await invoke<string[]>('trash_image_assets', { documentPath, relativePaths });
      return Array.isArray(result) ? result : [];
    },
  };
}
