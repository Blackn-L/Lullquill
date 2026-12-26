import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { transformWithOxc, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const themeInitPath = fileURLToPath(new URL('./src/theme-init.ts', import.meta.url));

/**
 * Compile src/theme-init.ts to the classic /theme-init.js bootstrap that is
 * loaded synchronously from index.html before the app bundle. Dev serves it
 * from a tiny middleware and reloads when the source changes; build emits the
 * unhashed file next to index.html. Runtime stays same-origin plain JS, so the
 * Tauri CSP (`script-src 'self'`) needs no inline script or relaxing.
 */
function themeInitScript(): Plugin {
  let cachedMtime = -1;
  let cachedCode = '';
  const compile = async (): Promise<string> => {
    const mtime = statSync(themeInitPath).mtimeMs;
    if (mtime === cachedMtime && cachedCode) {
      return cachedCode;
    }
    const source = readFileSync(themeInitPath, 'utf8');
    const result = await transformWithOxc(source, themeInitPath, { sourcemap: false });
    cachedCode = `${result.code.trimEnd()}\n`;
    cachedMtime = mtime;
    return cachedCode;
  };

  return {
    name: 'lullquill-theme-init',
    transformIndexHtml(html) {
      return html.replace(
        '<!-- theme-init placeholder: vite.config.ts compiles src/theme-init.ts to /theme-init.js -->',
        '<script src="./theme-init.js"></script>',
      );
    },
    configureServer(server) {
      server.watcher.add(themeInitPath);
      server.watcher.on('change', file => {
        if (path.resolve(file) === path.resolve(themeInitPath)) {
          cachedMtime = -1;
          server.ws.send({ type: 'full-reload' });
        }
      });
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? '').split('?')[0] !== '/theme-init.js') {
          next();
          return;
        }
        void compile()
          .then(code => {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(code);
          })
          .catch(next);
      });
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'theme-init.js', source: await compile() });
    },
  };
}

// Lullquill is loaded from a custom protocol (tauri://localhost) in the desktop
// shell, so every built asset must be addressed relatively.
export default defineConfig({
  base: './',
  clearScreen: false,
  plugins: [react(), tailwindcss(), themeInitScript()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    // Cache the bundled code grammars independently of changes to the editor.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'highlight', test: /node_modules[\\/]highlight\.js[\\/]/, includeDependenciesRecursively: false }],
        },
      },
    },
    chunkSizeWarningLimit: 950,
  },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts'],
    globals: false,
  },
});
