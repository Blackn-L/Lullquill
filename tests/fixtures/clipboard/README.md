# LibreOffice clipboard fixtures

Recorded with LibreOffice 26.8.4 for macOS (arm64). A headless instance
copied synthetic selections with UNO `.uno:Copy` to its in-process
`VCLGenericClipboard`. These files retain the HTML, plain text and PNG
flavours exposed by the web paste handler. The HTML generator is normalized
and the trailing NUL removed. PNG bytes are stored as base64.

| Application | Selection | Expected result |
| --- | --- | --- |
| Writer | Two paragraphs | Editable text in two paragraphs |
| Calc | A1:B2, with a line break and a quote in B2 | Two rows, with a break inside B2. The plain text has a space where the HTML has `<br>`. |
| Impress | Text selected inside a frame | Editable text |
| Impress | The whole frame | An image when no text flavour is present |

The replay uses `tests/images.test.ts` and the `clipboard-paste-routing` section
in `scripts/e2e/formatting.ts`. It tests application data independently of the
OS clipboard bridge.

For a native check, paste the same selections into a new unsaved document in
both editor modes. Check for a single insertion and a single undo. Text with
a preview image should paste without a save prompt. A standalone picture
should retain the image import flow. Record the OS, source application,
version and available data types alongside any new sample. Use only test data.
