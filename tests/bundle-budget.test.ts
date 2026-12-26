import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * P3 #14 guard: the native controller's entry graph must stay free of React
 * and the React-only islands. This walks the source graph from src/main.ts
 * (static imports only; `import('./x')` and `import type` are not followed /
 * ignored) instead of asserting on hashed build filenames, so it is stable
 * across builds and catches a regression before the bundle grows again.
 */
const root = process.cwd();
const SRC = path.join(root, 'src');

interface StaticImport {
  specifier: string;
  typeOnly: boolean;
}

function staticImports(source: string): StaticImport[] {
  const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const found: StaticImport[] = [];
  // Declarations start a line; dynamic import(...) and import.meta never match.
  const pattern = /^[ \t]*(import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]/gm;
  for (const match of withoutBlockComments.matchAll(pattern)) {
    const statement = match[0].trim();
    const typeOnly = /^(?:import|export)\s+type\b/.test(statement);
    found.push({ specifier: match[2], typeOnly });
  }
  return found;
}

function resolveModule(fromFile: string, specifier: string): string | null {
  if (/\.(?:css|svg|png|jpe?g|webp|gif|json|md)(?:\?.*)?$/i.test(specifier)) {
    return null;
  }
  let base: string;
  if (specifier.startsWith('@/')) {
    base = path.join(SRC, specifier.slice(2));
  } else if (specifier.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), specifier);
  } else {
    return null;
  }
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  throw new Error(`Cannot resolve static import "${specifier}" from ${path.relative(root, fromFile)}`);
}

function externalPackage(specifier: string): string | null {
  if (specifier.startsWith('.') || specifier.startsWith('@/') || specifier.startsWith('node:')) {
    return null;
  }
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function entryGraph(): { modules: string[]; packages: Set<string> } {
  const entry = path.join(SRC, 'main.ts');
  const seen = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) {
      return;
    }
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const { specifier, typeOnly } of staticImports(source)) {
      if (typeOnly) {
        continue;
      }
      const pkg = externalPackage(specifier);
      if (pkg) {
        packages.add(pkg);
        continue;
      }
      const resolved = resolveModule(file, specifier);
      if (resolved) {
        visit(resolved);
      }
    }
  };
  visit(entry);
  return {
    modules: [...seen].map(file => path.relative(root, file).replace(/\\/g, '/')).sort(),
    packages,
  };
}

describe('entry bundle budget guard (P3 #14)', () => {
  const graph = entryGraph();

  it('loads the optional image export and ZIP encoder only on demand', () => {
    expect(graph.modules.filter(path => path.startsWith('src/export/cards/'))).toEqual([]);
    expect(graph.modules).not.toContain('src/ui/cards-dialog.tsx');
    expect(graph.packages.has('fflate')).toBe(false);
  });

  it('keeps the entry static graph free of React, React DOM and React-only remount stacks', () => {
    expect(graph.modules).toContain('src/main.ts');
    expect(graph.modules).toContain('src/app.ts');
    expect(graph.modules).toContain('src/lib/theme-store.ts');
    expect(graph.modules).toContain('src/ui/modal.tsx');
    expect(graph.modules).toContain('src/ui/toaster.tsx');
    for (const forbidden of ['react', 'react-dom', 'scheduler', 'lucide-react', 'radix-ui', 'sonner']) {
      expect(graph.packages.has(forbidden), `${forbidden} must not be statically reachable from src/main.ts`).toBe(false);
    }
  });

  it('loads React-backed islands through dynamic imports only', () => {
    for (const lazyModule of [
      'src/lib/use-theme.ts',
      'src/ui/theme-menu.tsx',
      'src/ui/folder-menu.tsx',
      'src/ui/toaster-runtime.tsx',
      'src/ui/modal-runtime.ts',
      'src/ui/dialogs.tsx',
      'src/ui/image-manager.tsx',
      'src/lib/themes.ts',
    ]) {
      expect(graph.modules, `${lazyModule} should stay out of the eager entry closure`).not.toContain(lazyModule);
    }
  });

  it('keeps the framework-free theme store and modal facade free of runtime React imports', () => {
    for (const file of ['src/lib/theme-store.ts', 'src/lib/use-theme.ts', 'src/ui/modal.tsx', 'src/ui/modal-runtime.ts', 'src/ui/theme-menu.tsx', 'src/ui/folder-menu.tsx', 'src/ui/toaster-runtime.tsx']) {
      const imports = staticImports(readFileSync(path.join(root, file), 'utf8'));
      const runtimeReact = imports.filter(
        entry => !entry.typeOnly && (entry.specifier === 'react' || entry.specifier.startsWith('react-dom') || entry.specifier.startsWith('react/')),
      );
      if (file === 'src/lib/theme-store.ts' || file === 'src/ui/modal.tsx') {
        expect(runtimeReact, `${file} is part of the entry closure`).toEqual([]);
      } else {
        expect(runtimeReact.length, `${file} is the lazy React side of the boundary`).toBeGreaterThan(0);
      }
    }
  });
});
