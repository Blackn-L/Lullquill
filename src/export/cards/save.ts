import { desktop } from '../../bridge';
import { encodeBase64, MAX_IMAGE_BYTES } from '../../images/image-assets';
import { MAX_CARDS, type CardBook, type CardFormat } from './types';

// Keep in sync with card_export.rs. IPC and ZIP both need a second copy of the batch.
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;

interface SaveOptions {
  name: string;
  path: string | null;
  format: CardFormat;
  index: number | null;
  onProgress: (done: number, total: number) => void;
}

function pageBlob(canvas: HTMLCanvasElement, format: CardFormat): Promise<Blob> {
  const mime = `image/${format}`;
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob?.size || blob.type !== mime) reject(new Error('无法生成图片，请尝试缩短页面或切换格式。'));
      else resolve(blob);
    }, mime, 0.92);
  });
}

/** The preview already has the original pixels. WebKit needs write() in the click task. */
export async function copyCardImage(canvas: HTMLCanvasElement): Promise<void> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    throw new Error('当前环境无法复制图片，请保存图片。');
  }
  const png = pageBlob(canvas, 'png');
  try {
    const image = new ClipboardItem({ 'image/png': png });
    await Promise.all([png, navigator.clipboard.write([image])]);
  } catch {
    await png;
    throw new Error('复制失败，请检查剪贴板权限或保存图片。');
  }
}

async function encodePage(book: CardBook, canvas: HTMLCanvasElement, index: number, format: CardFormat): Promise<Blob> {
  try {
    book.draw(canvas, index);
    return await pageBlob(canvas, format);
  } finally {
    // Release WebKit's full-size backing store before allocating the encoded payload.
    canvas.width = canvas.height = 0;
  }
}

function download(blob: Blob, filename: string): void {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // WebKit may still be reading the URL after click returns.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export async function saveCards(book: CardBook, options: SaveOptions): Promise<boolean> {
  const { index, format, path, onProgress } = options;
  const count = book.pages.length;
  const first = index ?? 0;
  const total = index === null ? count : 1;
  if (!Number.isInteger(first) || first < 0 || first >= count) throw new Error('没有可导出的页面。');
  if (total > MAX_CARDS) throw new Error(`一次最多导出 ${MAX_CARDS} 张图片，请改用「保存本页」。`);
  if (format !== 'png' && format !== 'jpeg') throw new Error('请选择 PNG 或 JPEG 格式。');

  const native = desktop.isTauri;
  const extension = format === 'jpeg' ? 'jpg' : 'png';
  const digits = Math.max(2, String(count).length);
  const pageNumber = (i: number) => String(i + 1).padStart(digits, '0');
  const title = Array.from(options.name.trim() || '未命名').slice(0, 54).join('');
  const name = total === 1 ? `${title}-${pageNumber(first)}` : title;
  const images: string[] = [];
  const files: Record<string, Uint8Array> = {};
  let single: Blob | undefined;
  let bytes = 0;
  const canvas = document.createElement('canvas');
  try {
    for (let done = 0; done < total; done++) {
      const i = first + done;
      const blob = await encodePage(book, canvas, i, format);
      bytes += blob.size;
      if (blob.size > MAX_IMAGE_BYTES) throw new Error('单张图片不能超过 20 MiB，请尝试分页或使用 JPEG 格式。');
      if (bytes > MAX_TOTAL_BYTES) throw new Error('图片总大小不能超过 64 MiB，请改用「保存本页」。');
      if (native) images.push(encodeBase64(await blob.arrayBuffer()));
      else if (total === 1) single = blob;
      else files[`${pageNumber(i)}.${extension}`] = new Uint8Array(await blob.arrayBuffer());
      onProgress(done + 1, total);
    }

    if (native) {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<boolean>('export_card_images', { name, documentPath: path, format, images });
    }
    if (single) {
      download(single, `${name}.${extension}`);
    } else {
      const { zipSync } = await import('fflate');
      const zip = zipSync(files, { level: 0 });
      download(new Blob([zip], { type: 'application/zip' }), `${name}.zip`);
    }
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(/[\u4e00-\u9fff]/.test(detail) ? detail : '图片导出失败，请重试。');
  }
}
