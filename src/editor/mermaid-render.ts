import type { RenderResult } from 'mermaid';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SHAPES = new Set([
  'svg', 'g', 'title', 'desc', 'text', 'tspan', 'path', 'rect', 'circle', 'ellipse',
  'line', 'polygon', 'polyline', 'defs', 'marker', 'clipPath', 'linearGradient', 'stop',
]);

// Mermaid 13 renders without mounting. Keep its XML detached, reject active
// elements and strip CSS and external references before decoding as an image.
function staticDrawing(svg: string, width: number, height: number): string {
  if (/<[!?]/.test(svg)) throw new Error('图表包含不支持的标记');
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg') throw new Error('无法解析图表');
  for (const element of doc.querySelectorAll('*')) {
    if (element.namespaceURI !== SVG_NS || !SHAPES.has(element.localName)) {
      throw new Error('图表包含不支持的元素');
    }
    for (const attr of Array.from(element.attributes)) {
      if (attr.name === 'xmlns' && attr.value === SVG_NS) continue;
      if (attr.namespaceURI || /^(?:on|href|style|src)/i.test(attr.name)
        || /[\\@]|\/\*|url\s*\(/i.test(attr.value.replace(/url\(#[\w.-]+\)/g, ''))) {
        element.removeAttributeNode(attr);
      }
    }
  }
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  return new XMLSerializer().serializeToString(root);
}

async function rasterize(
  { svg, width, height }: RenderResult,
  background: 'transparent' | 'white',
): Promise<HTMLCanvasElement> {
  if (!(width > 0 && height > 0 && width <= 16384 && height <= 16384)) {
    throw new Error('图表尺寸过大');
  }
  const canvas = document.createElement('canvas');
  const scale = Math.min(2, 4096 / width, 4096 / height, Math.sqrt(8_000_000 / (width * height)));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法绘制图表');
  const drawing = staticDrawing(svg, canvas.width, canvas.height);
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(drawing);
  await image.decode();
  // Print engines and card canvases consume the PNG pixels, not the CSS
  // behind the preview. Flatten exported diagrams before encoding them.
  if (background === 'white') {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0);
  canvas.style.width = width + 'px';
  return canvas;
}

export async function renderMermaid(
  source: string,
  background: 'transparent' | 'white' = 'transparent',
): Promise<HTMLCanvasElement> {
  const { render } = await import('mermaid');
  const diagram = await render('lq-diagram', source, {
    config: {
      securityLevel: 'stricter',
      startOnLoad: false,
      imageLabels: false,
      linkSchemes: [],
      deterministic: true,
      output: { cssVariables: false, dataAst: false },
      limits: { maxNodes: 500, maxEdges: 500, maxSourceLength: 50_000, maxOutputLength: 2_000_000 },
    },
  });
  return rasterize(diagram, background);
}
