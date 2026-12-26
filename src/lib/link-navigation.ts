import { headingIndex } from './heading-links';
import { parseDocumentLink } from './url';
import { normalizePathKey, pathsEqual, type TabSelection, type WorkspaceTab } from './workspace';

interface NavigationActions {
  active(): WorkspaceTab | null | undefined;
  find(id: string): WorkspaceTab | null | undefined;
  /** Persist the current live selection and scroll position onto the active tab. */
  capture(): void;
  open(path: string, shouldCommit: () => boolean): Promise<boolean>;
  activate(id: string): Promise<boolean>;
  titles(): string[];
  jump(index: number): void;
  restore(tab: WorkspaceTab): void;
  error(message: string): void;
}

interface ReadingPosition {
  id: string;
  generation: number;
  selection: TabSelection | null;
  scrollTop: number;
}

/** Resolve relative to the containing directory, keeping drive/UNC roots and filename case. */
function resolvePath(document: string, relative: string): string {
  const windows = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(document);
  const file = windows ? document.replace(/\\/g, '/') : document;
  const root = windows ? /^(?:[a-z]:|\/\/[^/]+\/[^/]+)/i.exec(file)?.[0] ?? '' : '';
  const directory = file.slice(root.length, file.lastIndexOf('/') + 1);
  // The POSIX normalizer folds dot segments without lowercasing display paths.
  const path = root + normalizePathKey(directory + relative, 'linux');
  return windows ? path.replace(/\//g, '\\') : path;
}

export class LinkNavigation {
  private readonly history: ReadingPosition[] = [];
  private request = 0;

  constructor(private readonly actions: NavigationActions) {}

  private previous(): ReadingPosition | undefined {
    while (this.history.length) {
      const entry = this.history[this.history.length - 1];
      if (this.actions.find(entry.id)?.generation === entry.generation) return entry;
      this.history.pop();
    }
  }

  get canGoBack(): boolean {
    return Boolean(this.previous());
  }

  async follow(href: string): Promise<void> {
    const target = parseDocumentLink(href);
    const origin = this.actions.active();
    if (!target || !origin) return;
    const request = ++this.request;
    const { id, generation, path, editRevision } = origin;
    if (target.path && !path) {
      this.actions.error('请先保存当前文档，再打开相对链接。');
      return;
    }

    this.actions.capture();
    const position = {
      id, generation, scrollTop: origin.scrollTop,
      selection: origin.selection && { ...origin.selection },
    };
    const destination = target.path && path ? resolvePath(path, target.path) : path;
    const switching = destination !== null && !pathsEqual(destination, path);
    if (switching) {
      const shouldCommit = () => request === this.request && this.actions.active() === origin &&
        origin.path === path && origin.generation === generation && origin.editRevision === editRevision;
      if (!await this.actions.open(destination, shouldCommit)) return;
      // Opening an existing tab can still be awaiting recovery after mounting it.
      if (request !== this.request || !pathsEqual(this.actions.active()?.path, destination)) return;
    }

    const index = target.fragment ? headingIndex(this.actions.titles(), target.fragment) : -1;
    // A cross-file jump still changed documents if its heading no longer exists.
    if (switching || index >= 0) {
      this.history.push(position);
      if (this.history.length > 100) this.history.shift();
    }
    if (index >= 0) this.actions.jump(index);
    else if (target.fragment) this.actions.error('未找到链接指向的标题。');
  }

  async back(): Promise<void> {
    const position = this.previous();
    if (!position) return;
    const request = ++this.request;
    if (this.actions.active()?.id !== position.id && !await this.actions.activate(position.id)) return;
    const tab = this.actions.active();
    if (request !== this.request || tab?.id !== position.id || tab.generation !== position.generation) return;
    this.history.pop();
    tab.selection = position.selection;
    tab.scrollTop = position.scrollTop;
    this.actions.restore(tab);
  }
}
