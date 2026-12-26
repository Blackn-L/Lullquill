import { useRef, type CSSProperties } from 'react';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import type { ModalApi, ModalHost } from './modal';

type Choice = 'copy' | 'plain' | 'cancel';

interface Options {
  api: ModalApi;
  count: number;
  finish(choice: Choice): void;
}

function SaveWithImages({ api, count, finish }: Options) {
  const primary = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={open => { if (!open) api.dismiss(); }}>
      <DialogContent
        className="modal--confirm"
        style={{ '--lq-modal-width': '440px' } as CSSProperties}
        closeLabel="取消另存"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          primary.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>同时复制本地图片吗？</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <DialogDescription>
            文稿引用了 {count} 张本地图片。连同图片另存会将它们复制到新目录的 assets 文件夹，并更新副本中的路径。仅另存文稿可能导致图片无法显示。
          </DialogDescription>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="btn" onClick={api.dismiss}>取消</Button>
          <Button type="button" variant="outline" className="btn" onClick={() => finish('plain')}>仅另存文稿</Button>
          <Button type="button" className="btn btn--primary" ref={primary} onClick={() => finish('copy')}>
            连同图片另存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function confirmSaveWithImages(host: ModalHost, count: number): Promise<Choice> {
  if (host.isOpen) return Promise.resolve('cancel');
  return new Promise((resolve, reject) => {
    const finish = (choice: Choice) => {
      host.close();
      resolve(choice);
    };
    host.present(api => <SaveWithImages api={api} count={count} finish={finish} />, {
      onDismiss: () => finish('cancel'),
      onRuntimeError: reject,
    });
  });
}
