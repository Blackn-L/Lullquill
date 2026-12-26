/** Render into a scratch node so a failed expression keeps its readable source. */
export async function renderMath(latex: string, block: boolean, mathml = false): Promise<Element> {
  if (!latex.trim() || latex.length > 16_384) throw new Error('无法显示公式');
  const [{ default: katex }] = await Promise.all([
    import('katex'),
    mathml ? undefined : import('katex/dist/katex.min.css'),
  ]);
  const target = document.createElement('span');
  katex.render(latex, target, {
    displayMode: block,
    output: mathml ? 'mathml' : 'htmlAndMathml',
    trust: false,
    strict: code => code === 'unicodeTextInMathMode' ? 'ignore' : 'error',
    throwOnError: true,
    maxExpand: 500,
    maxSize: 20,
  });
  const element = mathml ? target.querySelector('math') : target.firstElementChild;
  if (!element) throw new Error('无法显示公式');
  return element;
}
