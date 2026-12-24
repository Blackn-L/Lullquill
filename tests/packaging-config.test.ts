import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface WindowConfig {
  label: string;
  title: string;
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  center: boolean;
  decorations: boolean;
  resizable: boolean;
  backgroundColor: string;
  titleBarStyle?: string;
  hiddenTitle?: boolean;
  trafficLightPosition?: { x: number; y: number };
}

interface MacBundleConfig {
  minimumSystemVersion?: string;
  signingIdentity?: string;
  hardenedRuntime?: boolean;
}

interface TauriConfig {
  productName?: string;
  version?: string;
  app: { windows: WindowConfig[] };
  bundle: {
    targets: string[];
    category?: string;
    icon?: string[];
    macOS?: MacBundleConfig;
  };
}

function loadConfig(fileName: string): TauriConfig {
  const file = path.join(process.cwd(), 'src-tauri', fileName);
  return JSON.parse(readFileSync(file, 'utf8')) as TauriConfig;
}

const base = loadConfig('tauri.conf.json');
const macos = loadConfig('tauri.macos.conf.json');
const linux = loadConfig('tauri.linux.conf.json');
const baseWindow = base.app.windows[0];

describe('desktop packaging configs', () => {
  it('keeps the Windows base on NSIS with the existing borderless window', () => {
    expect(base.productName).toBe('Lullquill');
    expect(base.bundle.targets).toEqual(['nsis']);
    expect(base.app.windows).toHaveLength(1);
    expect(baseWindow).toMatchObject({
      label: 'main',
      title: 'Lullquill',
      width: 1180,
      height: 800,
      minWidth: 760,
      minHeight: 520,
      center: true,
      decorations: false,
      resizable: true,
      backgroundColor: '#ffffff',
    });
    expect(baseWindow.titleBarStyle).toBeUndefined();
    expect(baseWindow.hiddenTitle).toBeUndefined();
    expect(base.bundle.icon).toEqual(
      expect.arrayContaining(['icons/32x32.png', 'icons/128x128.png', 'icons/128x128@2x.png', 'icons/icon.icns', 'icons/icon.ico']),
    );
  });

  it('gives macOS a native decorated window with overlaid traffic lights and ad-hoc app + DMG bundles', () => {
    expect(macos.app.windows).toHaveLength(1);
    expect(macos.app.windows[0]).toMatchObject({
      label: baseWindow.label,
      title: baseWindow.title,
      width: baseWindow.width,
      height: baseWindow.height,
      minWidth: baseWindow.minWidth,
      minHeight: baseWindow.minHeight,
      center: true,
      decorations: true,
      resizable: true,
      backgroundColor: baseWindow.backgroundColor,
      titleBarStyle: 'Overlay',
      hiddenTitle: true,
      trafficLightPosition: { x: 12, y: 13 },
    });
    expect(macos.bundle.targets).toEqual(['app', 'dmg']);
    expect(macos.bundle.macOS).toEqual({
      minimumSystemVersion: '10.15',
      signingIdentity: '-',
      hardenedRuntime: false,
    });
  });

  it('gives Linux a native decorated window with deb + AppImage bundles', () => {
    expect(linux.app.windows).toHaveLength(1);
    expect(linux.app.windows[0]).toMatchObject({
      label: baseWindow.label,
      title: baseWindow.title,
      width: baseWindow.width,
      height: baseWindow.height,
      minWidth: baseWindow.minWidth,
      minHeight: baseWindow.minHeight,
      center: true,
      decorations: true,
      resizable: true,
      backgroundColor: baseWindow.backgroundColor,
    });
    // Overlay / traffic lights are macOS-only window options.
    expect(linux.app.windows[0].titleBarStyle).toBeUndefined();
    expect(linux.app.windows[0].hiddenTitle).toBeUndefined();
    expect(linux.app.windows[0].trafficLightPosition).toBeUndefined();
    expect(linux.bundle.targets).toEqual(['deb', 'appimage']);
    expect(linux.bundle.macOS).toBeUndefined();
    expect(base.bundle.category).toBe('Productivity');
  });

  it('keeps the portable Windows guide versioned and current with shipped features', () => {
    const guide = readFileSync(path.join(process.cwd(), 'packaging', 'windows', '使用说明.txt'), 'utf8');
    expect(guide).toContain('Lullquill v__VERSION__ 便携版');
    expect(guide).toContain('Lullquill___VERSION___windows-x64-portable.zip');
    for (const feature of ['查找替换', '恢复草稿', '冲突保护', '图片资源', '多标签', '最近文件']) {
      expect(guide, `portable guide should describe ${feature}`).toContain(feature);
    }
    // Stale scope statements previously shipped inside the archive even after
    // the app gained these features; keep them from returning silently.
    expect(guide).not.toContain('当前不包含：PDF/HTML/Word 导出、打印、查找替换');
    expect(guide).not.toContain('自动保存或崩溃恢复');
    expect(guide).not.toContain('多标签页。');
  });
});
