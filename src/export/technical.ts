import { renderMath } from '../editor/math-render';
import { renderMermaid } from '../editor/mermaid-render';

/** Enhance a sanitized, detached snapshot. A failure affects only that expression or diagram. */
export async function prepareTechnicalOutput(article: HTMLElement): Promise<void> {
  for (const node of article.querySelectorAll<HTMLElement>('[data-math][data-latex]')) {
    const block = node.dataset.math === 'block';
    try {
      const math = await renderMath(node.dataset.latex!, block, true);
      node.replaceChildren(math);
      if (block) node.style.textAlign = 'center';
    } catch {
      if (!node.textContent) node.textContent = node.dataset.latex!;
    }
  }

  // Process one canvas at a time to bound peak memory in long documents.
  for (const code of article.querySelectorAll('pre code.language-mermaid')) {
    const pre = code.closest('pre');
    if (!pre) continue;
    try {
      const canvas = await renderMermaid(code.textContent ?? '');
      const image = article.ownerDocument.createElement('img');
      const png = canvas.toDataURL('image/png');
      if (!png.startsWith('data:image/png;base64,')) continue;
      image.src = png;
      image.alt = 'Mermaid 图表';
      image.style.cssText = 'display:block;max-width:100%;height:auto;margin:1em auto;background:white';
      image.style.width = canvas.style.width;
      pre.replaceWith(image);
    } catch {
      // Keep the syntax-highlighted code as the printable fallback.
    }
  }
}
