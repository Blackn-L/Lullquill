import { canMoveOutline, outlineMoveTarget, type OutlineEntry } from '../editor/outline-move';

type Side = 'before' | 'after';

export interface OutlineSortSession {
  headings: readonly OutlineEntry[];
  move(from: number, to: number, side: Side): number | null;
}

function hitTest(
  list: HTMLElement,
  headings: OutlineSortSession['headings'],
  from: number,
  x: number,
  y: number,
) {
  const target = document.elementFromPoint(x, y);
  if (!target || !list.parentElement?.contains(target)) return null;
  let row = target.closest<HTMLElement>('.outline__item');
  if (!row) {
    // The whitespace below a short outline is also a drop zone for its end.
    const bounds = list.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.bottom) return null;
    row = list.lastElementChild as HTMLElement | null;
    while (row?.hidden) row = row.previousElementSibling as HTMLElement | null;
    if (!row) return null;
  }
  const level = headings[from].level;
  const hit = Number(row.querySelector<HTMLElement>('[data-outline-index]')?.dataset.outlineIndex);
  if (!headings[hit]) return null;
  let to = hit;
  // Hitting a descendant means dropping after its entire enclosing section.
  while (to >= 0 && (headings[to].nested || headings[to].level > level)) to--;
  if (to < 0 || headings[to].level !== level || to === from) return null;
  const rect = row.getBoundingClientRect();
  const side = hit === to && y < rect.top + rect.height / 2 ? 'before' : 'after';
  if (!canMoveOutline(headings, from, to, side)) return null;
  let marker = to;
  if (side === 'after') {
    while (marker + 1 < headings.length && (headings[marker + 1].nested || headings[marker + 1].level > level)) {
      marker++;
    }
    while (marker > to && list.children[marker].hasAttribute('hidden')) marker--;
  }
  return { to, side, marker: list.children[marker] } as const;
}

export function installOutlineSort(
  list: HTMLUListElement,
  nav: HTMLElement,
  begin: () => OutlineSortSession | null,
): () => void {
  let drag: {
    button: HTMLButtonElement;
    id: number;
    x: number;
    y: number;
    from: number;
    session: OutlineSortSession;
  } | null = null;
  let drop: ReturnType<typeof hitTest> = null;
  let frame = 0;
  let suppressClick = false;

  function cancel() {
    if (!drag) return;
    cancelAnimationFrame(frame);
    frame = 0;
    drop?.marker.removeAttribute('data-drop');
    drop = null;
    drag.button.classList.remove('is-moving');
    list.classList.remove('is-sorting');
    drag = null;
  }

  function point(x: number, y: number) {
    if (!drag) return;
    if (!list.contains(drag.button)) return cancel();
    const { session, from } = drag;
    const next = hitTest(list, session.headings, from, x, y);
    if (next?.marker !== drop?.marker || next?.side !== drop?.side) {
      drop?.marker.removeAttribute('data-drop');
      next?.marker.setAttribute('data-drop', next.side);
    }
    drop = next;
  }

  function scroll() {
    frame = 0;
    if (!drag) return;
    const { x, y } = drag;
    const bounds = nav.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return;
    const distance = y - bounds.top < 32 ? y - bounds.top - 32 : Math.max(0, y - bounds.bottom + 32);
    if (!distance) return;
    const previous = nav.scrollTop;
    nav.scrollTop += distance / 3;
    if (nav.scrollTop !== previous) {
      point(x, y);
      frame = requestAnimationFrame(scroll);
    }
  }

  function down(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    const button = event.target;
    if (!(button instanceof HTMLButtonElement) || !button.hasAttribute('aria-keyshortcuts') ||
      event.pointerType === 'touch') return;
    const from = Number(button.dataset.outlineIndex);
    const session = begin();
    if (!session?.headings[from] || !list.contains(button)) return;
    drag = { button, id: event.pointerId, x: event.clientX, y: event.clientY, from, session };
    button.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    const { clientX: x, clientY: y } = event;
    if (!suppressClick) {
      if (Math.hypot(x - drag.x, y - drag.y) < 5) return;
      suppressClick = true;
      list.classList.add('is-sorting');
      drag.button.classList.add('is-moving');
    }
    drag.x = x;
    drag.y = y;
    point(x, y);
    if (!frame) frame = requestAnimationFrame(scroll);
  }

  function up(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    if (suppressClick) point(event.clientX, event.clientY);
    const target = drop;
    const active = drag;
    cancel();
    if (active && target) active.session.move(active.from, target.to, target.side);
  }

  function click(event: MouseEvent) {
    if (suppressClick && event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
    }
    suppressClick = false;
  }

  function key(event: KeyboardEvent) {
    if (drag && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressClick = true;
      cancel();
      return;
    }
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const button = event.target;
    if (!(button instanceof HTMLButtonElement) || !button.hasAttribute('data-outline-index') || !list.contains(button)) return;
    event.preventDefault();
    cancel();
    const from = Number(button.dataset.outlineIndex);
    const session = begin();
    if (!session || !list.contains(button)) return;
    const up = event.key === 'ArrowUp';
    const to = outlineMoveTarget(session.headings, from, up ? -1 : 1);
    if (to === null) return;
    const moved = session.move(from, to, up ? 'before' : 'after');
    if (moved !== null) {
      list.children[moved]?.querySelector('button')?.focus({ preventScroll: true });
    }
  }

  const events = new AbortController();
  const { signal } = events;
  list.addEventListener('pointerdown', down, { signal });
  list.addEventListener('pointermove', move, { signal });
  list.addEventListener('pointerup', up, { signal });
  document.addEventListener('lostpointercapture', event => {
    if (drag?.id === event.pointerId) cancel();
  }, { signal });
  list.addEventListener('pointercancel', cancel, { signal });
  list.addEventListener('click', click, { signal, capture: true });
  window.addEventListener('keydown', key, { signal, capture: true });
  window.addEventListener('blur', cancel, { signal });
  return () => {
    cancel();
    events.abort();
  };
}
