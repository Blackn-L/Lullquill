export type IconName =
  | 'filePlus'
  | 'folderOpen'
  | 'save'
  | 'saveAs'
  | 'exportFile'
  | 'print'
  | 'quit'
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'heading4'
  | 'heading5'
  | 'heading6'
  | 'quote'
  | 'codeBlock'
  | 'orderedList'
  | 'bulletList'
  | 'taskList'
  | 'table'
  | 'minus'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'inlineCode'
  | 'link'
  | 'image'
  | 'clearFormat'
  | 'outline'
  | 'focus'
  | 'source'
  | 'shortcuts'
  | 'updates'
  | 'about'
  | 'minimize'
  | 'maximize'
  | 'restore'
  | 'close'
  | 'check'
  | 'info'
  | 'error'
  | 'rowAdd'
  | 'columnAdd'
  | 'rowDelete'
  | 'columnDelete'
  | 'trash'
  | 'chevronRight'
  | 'heading';

const paths: Record<IconName, string> = {
  filePlus: '<path d="M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5L13.5 3Z"/><path d="M13.5 3v5.5H19"/><path d="M12 12v5M9.5 14.5h5"/>',
  folderOpen: '<path d="M3.5 7.5V6a1.5 1.5 0 0 1 1.5-1.5h4l2 2h6A1.5 1.5 0 0 1 18.5 8v1"/><path d="M3.5 8.5h16.2a1 1 0 0 1 1 1.2l-1.5 7.2a2 2 0 0 1-2 1.6H5a1.5 1.5 0 0 1-1.5-1.5V8.5Z"/>',
  save: '<path d="M5 3.5h11l3.5 3.5v11.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 6 3.5Z"/><path d="M7.5 3.5v5h7v-5"/><rect x="7" y="13" width="10" height="7" rx="1"/>',
  saveAs: '<path d="M11 4.5H5.5A1.5 1.5 0 0 0 4 6v12.5A1.5 1.5 0 0 0 5.5 20H18a1.5 1.5 0 0 0 1.5-1.5V13"/><path d="M8 4.5v4.5h6V6.2"/><path d="m14.6 14.6 1.8 1.8 5-5-1.8-1.8-5 5Z"/><path d="m14.6 14.6-.4 2.2 2.2-.4"/>',
  exportFile: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-8"/><path d="M11 12l9-9m-5 0h5v5"/>',
  print: '<path d="M6 8V3h12v5M6 17H3V8h18v9h-3M17 11h1"/><path d="M6 14h12v7H6z"/>',
  quit: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4"/><path d="M15 8l4 4-4 4"/><path d="M19 12H9"/>',
  undo: '<path d="M8.5 5.5 4 10l4.5 4.5"/><path d="M4 10h9.5a5.5 5.5 0 0 1 0 11H9"/>',
  redo: '<path d="M15.5 5.5 20 10l-4.5 4.5"/><path d="M20 10h-9.5a5.5 5.5 0 0 0 0 11H15"/>',
  cut: '<circle cx="6.5" cy="6.5" r="2.7"/><circle cx="6.5" cy="17.5" r="2.7"/><path d="M8.7 8.3 20 19M8.7 15.7 20 5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  paste: '<path d="M9 4.5H7.5A1.5 1.5 0 0 0 6 6v13a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 18 19V6a1.5 1.5 0 0 0-1.5-1.5H15"/><rect x="8.5" y="2.8" width="7" height="3.4" rx="1"/><path d="M9 11h6M9 14.5h6"/>',
  selectAll: '<path d="M8 3.5H5.5a2 2 0 0 0-2 2V8M16 3.5h2.5a2 2 0 0 1 2 2V8M8 20.5H5.5a2 2 0 0 1-2-2V16M16 20.5h2.5a2 2 0 0 0 2-2V16"/><rect x="8" y="8" width="8" height="8" rx="1.5"/>',
  paragraph: '<path d="M13 4v16M17 4v16M19.5 4H9a4.5 4.5 0 0 0 0 9h4"/>',
  heading1: '<path d="M4 6v12M12 6v12M4 12h8"/><path d="M15.5 10.5 18 8v10"/>',
  heading2: '<path d="M4 6v12M11 6v12M4 12h7"/><path d="M14.5 10a2.4 2.4 0 1 1 4.2 1.6L14.5 18h4.8"/>',
  heading3: '<path d="M4 6v12M11 6v12M4 12h7"/><path d="M14.8 9a2.4 2.4 0 1 1 2 3.8 2.5 2.5 0 1 1-2.2 4"/>',
  heading4: '<path d="M3.5 6v12M10 6v12M3.5 12H10"/><path d="M18.2 8v5.5M18.2 8 14 13.5h5.8"/>',
  heading5: '<path d="M4 6v12M11 6v12M4 12h7"/><path d="M18.2 8h-3.4l-.4 3.3a2.7 2.7 0 1 1-1.8 4.7"/>',
  heading6: '<path d="M3.5 6v12M10 6v12M3.5 12H10"/><path d="M18.2 8.4a3 3 0 0 0-4.7 2.4 2.4 2.4 0 0 0 2.4 2.4 2.3 2.3 0 0 0 2.3-2.4 2.3 2.3 0 0 0-2.3-2.4"/>',
  quote: '<path d="M5 5v14" stroke-width="2.2"/><path d="M10 7.5h9M10 12h7.5M10 16.5h9"/>',
  codeBlock: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m9.5 9-3 3 3 3M14.5 9l3 3-3 3"/>',
  orderedList: '<path d="M10 6.5h10M10 12h10M10 17.5h10"/><path d="M4 5l1.5-1v4M3.8 8h3.2M3.8 11.2c.3-.8 2.6-1 2.6.3 0 1-2.6 2-2.6 2.5h3M4 15.7c2-.6 2.8 1.5.5 1.9 2.5.3 2 2.4-.6 2"/>',
  bulletList: '<path d="M9.5 6.5h10.5M9.5 12h10.5M9.5 17.5h10.5"/><circle cx="4.5" cy="6.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="17.5" r="1.2" fill="currentColor" stroke="none"/>',
  taskList: '<rect x="3" y="4.2" width="5.2" height="5.2" rx="1.3"/><path d="m4.4 6.8 1 1 1.5-1.8"/><rect x="3" y="14.6" width="5.2" height="5.2" rx="1.3"/><path d="M11.5 6.8H21M11.5 17.2H21"/>',
  table: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 9.5h18M3 14.5h18M9 4.5v15M15 4.5v15"/>',
  minus: '<path d="M4 12h16"/>',
  bold: '<path d="M7 4.5h6a3.75 3.75 0 0 1 0 7.5H7V4.5ZM7 12h6.8a3.75 3.75 0 0 1 0 7.5H7V12Z" stroke-width="2"/>',
  italic: '<path d="M10 4.5h8M6 19.5h8M14.5 4.5l-5 15"/>',
  strike: '<path d="M5 12h14"/><path d="M15.5 7.2C15 5.7 13.7 4.8 12 4.8c-2.2 0-3.6 1.2-3.6 2.8 0 1.2.6 2 2 2.6M8.5 16.5c.5 1.7 1.8 2.7 3.7 2.7 2.3 0 3.8-1.2 3.8-3 0-.8-.3-1.5-.8-2.1"/>',
  inlineCode: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.8 4.8l-3.6 14.4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.4 1.4"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.4-1.4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m3.5 17 5-5 4 4 2.5-2.5 5.5 5"/>',
  clearFormat: '<path d="M4 20 15 4M8 8l5 5M14 4h6M17 4l-2 4"/><path d="M13 20h7"/>',
  outline: '<path d="M4 5.5h6M7 5.5v13M4 18.5h6"/><path d="M12 6.5h8M12 12h8M12 17.5h8"/>',
  focus: '<path d="M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4"/><circle cx="12" cy="12" r="3"/>',
  source: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.8 4.8l-3.6 14.4"/>',
  shortcuts: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M6 9.5h.01M9.5 9.5h.01M13 9.5h.01M16.5 9.5h.01M6 13h.01M18 13h.01M9 14.2h6"/>',
  updates: '<path d="M20 10a8 8 0 0 0-14-3l-2 3m0-5v5h5m-5 4a8 8 0 0 0 14 3l2-3m0 5v-5h-5"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.6" r="1" fill="currentColor" stroke="none"/>',
  minimize: '<path d="M5 12h14"/>',
  maximize: '<rect x="5" y="5" width="14" height="14" rx="1"/>',
  restore: '<rect x="4.5" y="8" width="11.5" height="11.5" rx="1"/><path d="M8 8V5.5a1 1 0 0 1 1-1h9.5a1 1 0 0 1 1 1V15a1 1 0 0 1-1 1H16"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.6" r="1" fill="currentColor" stroke="none"/>',
  error: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><circle cx="12" cy="16.4" r="1" fill="currentColor" stroke="none"/>',
  rowAdd: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M3.5 10h17M3.5 15.5h17M12 16.7v3.4M10.3 18.4h3.4" stroke-width="1.3"/>',
  columnAdd: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M12 4v16M3.5 9.5h17M3.5 15h17" stroke-width="1.3"/>',
  rowDelete: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M3.5 10h17M3.5 15.5h17M10.5 18.2h3" stroke-width="1.3"/>',
  columnDelete: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M12 4v16M3.5 9.5h17M3.5 15h17" stroke-width="1.3"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M10 11v5.5M14 11v5.5"/>',
  chevronRight: '<path d="m9 5.5 6.5 6.5L9 18.5"/>',
  heading: '<path d="M5 5.5v13M13 5.5v13M5 12h8M17 9l2-2v11"/>',
};

export function icon(name: IconName, size = 16, extraClass = ''): string {
  const cls = extraClass ? ` class="${extraClass}"` : '';
  return `<svg${cls} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name]}</svg>`;
}

/**
 * The Lullquill mark: a deep navy rounded tile holding a pale blue crescent moon,
 * a white quill feather and a few quiet star points. Geometry mirrors
 * `assets/icon.svg`; every gradient and mask id is namespaced by `idPrefix` so the
 * titlebar mark and the About dialog mark can live in the same document.
 */
export function logoSvg(size = 22, idPrefix = 'lq-logo'): string {
  const bg = `${idPrefix}-bg`;
  const feather = `${idPrefix}-feather`;
  const moon = `${idPrefix}-moon`;
  const moonMask = `${idPrefix}-moon-mask`;
  const featherMask = `${idPrefix}-feather-mask`;
  return `<svg width="${size}" height="${size}" viewBox="0 0 512 512" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="${bg}" x1="72" y1="40" x2="448" y2="480" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#2b3d55"/><stop offset="0.52" stop-color="#182333"/><stop offset="1" stop-color="#0d1420"/>
      </linearGradient>
      <linearGradient id="${feather}" x1="170" y1="360" x2="390" y2="130" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#dbeafe"/><stop offset="0.5" stop-color="#ffffff"/><stop offset="1" stop-color="#f0f7ff"/>
      </linearGradient>
      <linearGradient id="${moon}" x1="108" y1="112" x2="198" y2="208" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#a5d6ff"/><stop offset="1" stop-color="#58a6ff"/>
      </linearGradient>
      <mask id="${moonMask}" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
        <rect width="512" height="512" fill="#000000"/>
        <circle cx="146" cy="152" r="60" fill="#ffffff"/>
        <circle cx="171" cy="131" r="55" fill="#000000"/>
      </mask>
      <mask id="${featherMask}" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
        <rect width="512" height="512" fill="#000000"/>
        <path d="M 122 402 C 148 338 178 262 242 204 C 292 158 350 128 414 114 C 406 176 382 238 338 292 C 292 346 220 380 122 402 Z" fill="#ffffff"/>
        <path d="M 132 394 C 208 326 292 230 392 130" fill="none" stroke="#000000" stroke-width="12" stroke-linecap="round"/>
        <path d="M 314 244 L 398 204 L 382 264 Z" fill="#000000"/>
        <path d="M 262 306 L 350 286 L 314 336 Z" fill="#000000"/>
      </mask>
    </defs>
    <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#${bg})"/>
    <rect x="18" y="18" width="476" height="476" rx="110" fill="none" stroke="#ffffff" stroke-opacity="0.10" stroke-width="4"/>
    <rect x="72" y="76" width="150" height="150" fill="url(#${moon})" mask="url(#${moonMask})"/>
    <circle cx="242" cy="104" r="6" fill="#a5d6ff" opacity="0.9"/>
    <circle cx="94" cy="248" r="4.5" fill="#79c0ff" opacity="0.75"/>
    <circle cx="438" cy="356" r="5" fill="#79c0ff" opacity="0.6"/>
    <rect x="72" y="76" width="368" height="368" fill="url(#${feather})" mask="url(#${featherMask})"/>
  </svg>`;
}
