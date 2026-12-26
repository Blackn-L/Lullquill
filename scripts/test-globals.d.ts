// Load the app's own optional __lullquill declaration, including its editor
// and workspace snapshot types. The production bundle never loads the tests.
import type {} from '../src/app.ts';
import type { Event as TauriEvent } from '@tauri-apps/api/event';
import type { CommandArgs, NativeResponse } from './e2e/native-desktop.ts';

type DevApi = NonNullable<Window['__lullquill']>;

declare global {
  interface Window {
    __lqTest: {
      readonly api: DevApi;
      readonly editor: NonNullable<DevApi['editor']>;
      readonly active: HTMLElement;
      readonly source: HTMLTextAreaElement;
      element(selector: string, root?: ParentNode): HTMLElement;
      rect(target: string | Element, precision?: number): { l: number; r: number; t: number; b: number; w: number; h: number };
    };

    __lqNativeInvoke<K extends keyof CommandArgs>(cmd: K, args: CommandArgs[K]): Promise<NativeResponse>;
    __lqFireTauriEvent(handler: number, event: string, payload: unknown): boolean;
    __TAURI_INTERNALS__: {
      invoke: Window['__lqNativeInvoke'];
      transformCallback(callback: (event: TauriEvent<unknown>) => void, once?: boolean): number;
      unregisterCallback(id: number): void;
      convertFileSrc(value: string): string;
      metadata: { currentWindow: { label: string }; currentWebview: { label: string } };
    };

    __oldEditorDom?: Element | null;
    __lqD5WheelLog: Array<Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'> & { prevented: boolean }>;
    __lqMiddleLog: Array<{ type: string; button: number; prevented: boolean; target: string }>;
    __lqWelcomeFlash?: { beforeRelease: boolean; ever: boolean; releaseAt: number };
    __lqWelcomeObserver?: MutationObserver;
  }
}
