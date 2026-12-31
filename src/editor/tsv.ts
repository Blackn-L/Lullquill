/**
 * Excel/Calc quote cells that contain newlines, tabs or quotes. Only accept
 * complete rectangular ranges. Leave malformed clipboard text to the caller.
 */
export function parseClipboardTsv(text: string, inTable = false): string[][] | null {
  if (!text.includes('\t')) return null;
  const input = text.replace(/\r\n?/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cells = 0;
  let i = 0;
  while (i <= input.length) {
    if (++cells > 100_000) return null;
    let value = '';
    if (input[i] === '"') {
      i++;
      for (;;) {
        const end = input.indexOf('"', i);
        if (end < 0) return null;
        value += input.slice(i, end);
        i = end + 1;
        if (input[i] !== '"') break;
        value += '"';
        i++;
      }
      if (i < input.length && input[i] !== '\t' && input[i] !== '\n') return null;
    } else {
      const start = i;
      while (i < input.length && input[i] !== '\t' && input[i] !== '\n') i++;
      value = input.slice(start, i);
    }
    row.push(value);
    const separator = input[i++];
    if (separator === '\t') continue;
    if (row.length < 2 || (rows.length && row.length !== rows[0].length)) return null;
    rows.push(row);
    if (i >= input.length) break;
    row = [];
  }
  // Leading tabs may be indentation. Inside a table empty fields clear cells.
  if (!inTable && rows.every(fields => fields.slice(0, -1).every(field => !field.trim()))) return null;
  return rows;
}
