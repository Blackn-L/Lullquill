import { existsSync, readFileSync } from 'node:fs';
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
  browserAcceleratorKeys?: boolean;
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

interface NsisConfig {
  installMode?: 'currentUser' | 'perMachine' | 'both';
  languages?: string[];
  displayLanguageSelector?: boolean;
  template?: string;
  installerHooks?: string;
}

// Mirrors the `FileAssociation` definition in @tauri-apps/cli's config schema.
type BundleTypeRole = 'Editor' | 'Viewer' | 'Shell' | 'QLGenerator' | 'None';

interface FileAssociation {
  ext: string[];
  name?: string;
  description?: string;
  role?: BundleTypeRole;
  mimeType?: string;
}

interface TauriConfig {
  productName?: string;
  version?: string;
  app: { windows: WindowConfig[] };
  bundle: {
    active?: boolean;
    targets: string[];
    publisher?: string;
    shortDescription?: string;
    category?: string;
    fileAssociations?: FileAssociation[];
    icon?: string[];
    windows?: { nsis?: NsisConfig };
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

interface RegistryWrite {
  root: string;
  key: string;
  valueName: string;
  data: string;
}

interface RegistryValueDelete {
  root: string;
  key: string;
  valueName: string;
}

interface RegistryKeyDelete {
  root: string;
  key: string;
  ifEmpty: boolean;
}

// Read the flat instruction list of one Tauri installer hook macro, dropping
// blank lines and semicolon comments.
function hookInstructions(source: string, macroName: string): string[] {
  const block = new RegExp(`^!macro\\s+${macroName}\\s*\\r?\\n([\\s\\S]*?)^!macroend\\s*$`, 'm').exec(source);
  if (!block) {
    throw new Error(`file-associations.nsh is missing !macro ${macroName}`);
  }
  return block[1]
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith(';'));
}

function registryWrites(instructions: string[]): RegistryWrite[] {
  return instructions.flatMap((line) => {
    // The open command embeds NSIS-escaped quotes ($\"), so capture the data
    // up to the closing delimiter and unescape it before comparing.
    const match = /^WriteRegStr\s+(\S+)\s+"([^"]+)"\s+"([^"]*)"\s+"(.*)"$/.exec(line);
    return match ? [{ root: match[1], key: match[2], valueName: match[3], data: match[4].replaceAll('$\\"', '"') }] : [];
  });
}

function registryValueDeletes(instructions: string[]): RegistryValueDelete[] {
  return instructions.flatMap((line) => {
    const match = /^DeleteRegValue\s+(\S+)\s+"([^"]+)"\s+"([^"]+)"$/.exec(line);
    return match ? [{ root: match[1], key: match[2], valueName: match[3] }] : [];
  });
}

function registryKeyDeletes(instructions: string[]): RegistryKeyDelete[] {
  return instructions.flatMap((line) => {
    const match = /^DeleteRegKey\s+(?:\/ifempty\s+)?(\S+)\s+"([^"]+)"$/.exec(line);
    return match ? [{ root: match[1], key: match[2], ifEmpty: line.startsWith('DeleteRegKey /ifempty') }] : [];
  });
}

function hookSource(): string {
  const hooks = base.bundle.windows?.nsis?.installerHooks;
  if (!hooks) {
    throw new Error('bundle.windows.nsis.installerHooks is not configured');
  }
  return readFileSync(path.join(process.cwd(), 'src-tauri', hooks), 'utf8');
}

describe('desktop packaging configs', () => {
  it('routes Ctrl+P to the editor before WebView2 can print the application window', () => {
    expect(baseWindow.browserAcceleratorKeys).toBe(false);
  });

  it('uses the same Node.js requirement in the manifest and lockfile', () => {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
    expect(lock.packages[''].engines.node).toBe(manifest.engines.node);
  });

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

  it('keeps the existing NSIS installer and bundle metadata alongside the file association', () => {
    expect(base.bundle.active).toBe(true);
    expect(base.bundle.targets).toEqual(['nsis']);
    expect(base.bundle.publisher).toBe('Lullquill Contributors');
    expect(base.bundle.shortDescription).toBe('Lullquill：轻量、所见即所得的 Markdown 编辑器');
    expect(base.bundle.category).toBe('Productivity');
    expect(base.bundle.windows).toEqual({
      nsis: {
        installMode: 'currentUser',
        languages: ['SimpChinese', 'English'],
        displayLanguageSelector: false,
        template: 'nsis/installer.nsi',
        installerHooks: 'nsis/file-associations.nsh',
      },
    });
    // Platform configs are layered over the base config; neither may replace or
    // duplicate the Markdown registration that the base declares.
    expect(macos.bundle.fileAssociations).toBeUndefined();
    expect(linux.bundle.fileAssociations).toBeUndefined();
  });

  it('leaves Windows Markdown registration to the additive hook instead of bundle.fileAssociations', () => {
    // Tauri's APP_ASSOCIATE also overwrites Software\Classes\.<ext> defaults
    // and its reinstall backup can dangle after uninstall. The hook owns a
    // private ProgID and only adds Open-with candidates, never a default.
    expect(base.bundle.fileAssociations).toBeUndefined();
    expect(macos.bundle.fileAssociations).toBeUndefined();
    expect(linux.bundle.fileAssociations).toBeUndefined();
    expect(base.bundle.targets).toEqual(['nsis']);
  });

  it('claims only Markdown document extensions in the hook, never plain text', () => {
    const rawLines = hookInstructions(hookSource(), 'NSIS_HOOK_POSTINSTALL').filter((line) => line.startsWith('WriteRegStr '));
    const extensions = new Set<string>();
    for (const line of rawLines) {
      const match = /^WriteRegStr\s+\S+\s+"Software\\Classes\\(\.\w+)\\OpenWithProgids"\s+"Lullquill\.Markdown"\s+""$/.exec(line);
      if (match) extensions.add(match[1].slice(1));
    }
    // Registering .txt would put Lullquill in "Open with" for every plain-text
    // file, far beyond Markdown documents.
    expect([...extensions].sort()).toEqual(['markdown', 'md', 'mdown', 'mkd']);
    expect(extensions.has('txt')).toBe(false);
    expect(hookSource()).not.toContain('.txt');
  });

  it('wires the per-user Open-with hook through bundle.windows.nsis.installerHooks', () => {
    const hooks = base.bundle.windows?.nsis?.installerHooks;
    expect(hooks).toBe('nsis/file-associations.nsh');
    expect(typeof hooks === 'string' && path.isAbsolute(hooks)).toBe(false);
    // Tauri CLI 2.13.1 sets the working directory to src-tauri before the
    // bundler canonicalizes installerHooks, so the path is config-relative.
    const hookPath = path.resolve(process.cwd(), 'src-tauri', hooks ?? '');
    expect(existsSync(hookPath), `expected the NSIS installer hook at ${hookPath}`).toBe(true);
  });

  it('owns a private Markdown ProgID and registers additive per-user Open-with candidates only', () => {
    const instructions = hookInstructions(hookSource(), 'NSIS_HOOK_POSTINSTALL');
    const extensions = ['md', 'markdown', 'mdown', 'mkd'];
    const progId = 'Lullquill.Markdown';
    // The installed binary is lullquill.exe (Tauri defines MAINBINARYNAME per
    // build); reference that macro so registry names and the command path
    // always match the real executable rather than relying on case folding.
    const exeName = '${MAINBINARYNAME}.exe';
    const exe = `"$INSTDIR\\${exeName}"`;
    const progIdKey = `Software\\Classes\\${progId}`;
    const applicationKey = `Software\\Classes\\Applications\\${exeName}`;
    const capabilitiesKey = 'Software\\Lullquill\\Capabilities';

    const expectedWrites: RegistryWrite[] = [
      // Complete self-owned ProgID: description, icon, verb and open command.
      { root: 'SHCTX', key: progIdKey, valueName: '', data: 'Lullquill Markdown 文档' },
      { root: 'SHCTX', key: `${progIdKey}\\DefaultIcon`, valueName: '', data: `${exe},0` },
      { root: 'SHCTX', key: `${progIdKey}\\shell`, valueName: '', data: 'open' },
      { root: 'SHCTX', key: `${progIdKey}\\shell\\open`, valueName: '', data: 'Open with Lullquill' },
      { root: 'SHCTX', key: `${progIdKey}\\shell\\open\\command`, valueName: '', data: `${exe} "%1"` },
      // Additive OpenWithProgids candidates: value name = ProgID, empty data.
      ...extensions.map((ext) => ({
        root: 'SHCTX',
        key: `Software\\Classes\\.${ext}\\OpenWithProgids`,
        valueName: progId,
        data: '',
      })),
      // Per-user application handler used by the "Open with" dialog.
      { root: 'SHCTX', key: applicationKey, valueName: 'FriendlyAppName', data: 'Lullquill' },
      { root: 'SHCTX', key: `${applicationKey}\\shell\\open\\command`, valueName: '', data: `${exe} "%1"` },
      ...extensions.map((ext) => ({
        root: 'SHCTX',
        key: `${applicationKey}\\SupportedTypes`,
        valueName: `.${ext}`,
        data: '',
      })),
      // Windows Settings > Default apps discovers the handler via RegisteredApplications.
      { root: 'SHCTX', key: capabilitiesKey, valueName: 'ApplicationName', data: 'Lullquill' },
      { root: 'SHCTX', key: capabilitiesKey, valueName: 'ApplicationDescription', data: 'Lullquill Markdown editor' },
      ...extensions.map((ext) => ({
        root: 'SHCTX',
        key: `${capabilitiesKey}\\FileAssociations`,
        valueName: `.${ext}`,
        data: progId,
      })),
      { root: 'SHCTX', key: capabilitiesKey, valueName: 'ApplicationIcon', data: `${exe},0` },
      {
        root: 'SHCTX',
        key: 'Software\\RegisteredApplications',
        valueName: 'Lullquill',
        data: 'Software\\Lullquill\\Capabilities',
      },
    ];

    expect(registryWrites(instructions)).toEqual(expectedWrites);
    expect(instructions).toContain('!insertmacro UPDATEFILEASSOC');
    // Every registry write targets the current-user shell context and there are
    // no other instructions that could register a broader file type.
    expect(registryWrites(instructions).every((write) => write.root === 'SHCTX')).toBe(true);
    expect(instructions.filter((line) => !line.startsWith('WriteRegStr ') && line !== '!insertmacro UPDATEFILEASSOC')).toEqual([]);

    // Never write or back up an extension's default handler / UserChoice: the
    // only keys under .<ext> are our additive OpenWithProgids values.
    for (const ext of extensions) {
      const extensionWrites = registryWrites(instructions).filter((write) => write.key.startsWith(`Software\\Classes\\.${ext}\\`));
      expect(extensionWrites.every((write) => write.key === `Software\\Classes\\.${ext}\\OpenWithProgids`)).toBe(true);
    }
    expect(hookSource()).not.toContain('_backup');
    expect(hookSource()).not.toMatch(/UserChoice"\s+"/);
  });

  it('removes only the hook-owned registrations in NSIS_HOOK_POSTUNINSTALL', () => {
    const instructions = hookInstructions(hookSource(), 'NSIS_HOOK_POSTUNINSTALL');
    const extensions = ['md', 'markdown', 'mdown', 'mkd'];
    const progId = 'Lullquill.Markdown';
    const exeName = '${MAINBINARYNAME}.exe';

    // DeleteRegValue may only name Lullquill's own ProgID value per extension,
    // plus our own RegisteredApplications value. Other apps' candidates stay.
    expect(registryValueDeletes(instructions)).toEqual([
      ...extensions.map((ext) => ({
        root: 'SHCTX',
        key: `Software\\Classes\\.${ext}\\OpenWithProgids`,
        valueName: progId,
      })),
      { root: 'SHCTX', key: 'Software\\RegisteredApplications', valueName: 'Lullquill' },
    ]);

    // Shared containers are removed only with /ifempty; the ProgID, Applications
    // tree and capability subtree are exclusively ours.
    expect(registryKeyDeletes(instructions)).toEqual([
      ...extensions.map((ext) => ({
        root: 'SHCTX',
        key: `Software\\Classes\\.${ext}\\OpenWithProgids`,
        ifEmpty: true,
      })),
      { root: 'SHCTX', key: `Software\\Classes\\${progId}`, ifEmpty: false },
      { root: 'SHCTX', key: `Software\\Classes\\Applications\\${exeName}`, ifEmpty: false },
      { root: 'SHCTX', key: 'Software\\Lullquill\\Capabilities', ifEmpty: false },
      { root: 'SHCTX', key: 'Software\\Lullquill', ifEmpty: true },
    ]);

    // Uninstall must not touch extension defaults or another handler's keys.
    const deletedKeys = registryKeyDeletes(instructions).map((entry) => entry.key);
    for (const ext of extensions) {
      expect(deletedKeys).not.toContain(`Software\\Classes\\.${ext}`);
      expect(deletedKeys).not.toContain(`Software\\Classes\\.${ext}\\OpenWithList`);
    }
    expect(deletedKeys).not.toContain('Software\\Classes\\Applications');
    expect(deletedKeys.some((key) => key.includes('_backup'))).toBe(false);
    expect(registryValueDeletes(instructions).every((entry) => entry.root === 'SHCTX')).toBe(true);
    expect(registryKeyDeletes(instructions).every((entry) => entry.root === 'SHCTX')).toBe(true);
    expect(instructions).toContain('!insertmacro UPDATEFILEASSOC');
    expect(
      instructions.filter(
        (line) =>
          !line.startsWith('DeleteRegValue ') && !line.startsWith('DeleteRegKey ') && line !== '!insertmacro UPDATEFILEASSOC',
      ),
    ).toEqual([]);
  });

  it('uses a vendored Tauri NSIS template without the reinstall / do-not-uninstall choice page', () => {
    const nsis = base.bundle.windows?.nsis;
    expect(nsis?.template).toBe('nsis/installer.nsi');
    const templatePath = path.resolve(process.cwd(), 'src-tauri', nsis?.template ?? '');
    expect(existsSync(templatePath), `expected the NSIS template at ${templatePath}`).toBe(true);
    const template = readFileSync(templatePath, 'utf8').replaceAll('\r\n', '\n');

    // Keep it a real Handlebars template (not a rendered, machine-specific script).
    expect(template.startsWith('; Lullquill custom Tauri NSIS template.')).toBe(true);
    expect(template).toContain('Target {{installer_target}}');
    const active = template
      .split('\n')
      .filter((line) => !line.trimStart().startsWith(';'))
      .join('\n');

    // Upstream helper functions stay available, but the page that offered
    // "安装前卸载 / 请勿卸载" is never registered.
    expect(active).toContain('!include "pages\\reinstall.nsh"');
    expect(active).not.toMatch(/^\s*Page custom PageReinstall\b/m);
    expect(active).not.toMatch(/PageLeaveReinstall/);

    // The replacement routine is compiled and runs before new files are
    // written or the destination directory is created.
    expect(active).toContain('!include "${TAURIDIR}\\nsis\\auto-upgrade.nsh"');
    const installStart = active.indexOf('\nSection Install\n');
    const installEnd = active.indexOf('\nSectionEnd', installStart);
    expect(installStart).toBeGreaterThan(-1);
    const installSection = active.slice(installStart, installEnd);
    const upgradeCall = installSection.indexOf('\n  Call LullquillUpgrade\n');
    const outPath = installSection.indexOf('\n  SetOutPath $INSTDIR\n');
    expect(upgradeCall).toBeGreaterThan(-1);
    expect(outPath).toBeGreaterThan(upgradeCall);
    expect(active.indexOf('!include "${TAURIDIR}\\nsis\\auto-upgrade.nsh"')).toBeLessThan(installStart);
  });

  it('replaces any registered previous version in place, silently, before installing', () => {
    const upgrade = readFileSync(path.join(process.cwd(), 'src-tauri', 'nsis', 'auto-upgrade.nsh'), 'utf8').replaceAll('\r\n', '\n');
    const active = upgrade
      .split('\n')
      .filter((line) => !line.trimStart().startsWith(';'))
      .join('\n');

    // Fresh installs return. A stale registry entry with no old binary also
    // returns; an old binary without its uninstaller aborts instead of
    // creating a second copy.
    expect(active).toContain('Call GetPreviousInstallLocation');
    expect(active).toContain('${If} $LullquillUpgradeDir == ""');
    expect(active).toContain('${IfNot} ${FileExists} "$LullquillUpgradeDir\\uninstall.exe"');
    expect(active).toContain('${If} ${FileExists} "$LullquillUpgradeDir\\${MAINBINARYNAME}.exe"');
    expect(active).toContain('StrCpy $LullquillUpgradeError "$(LullquillUpgradeMissingUninstaller)"');

    const missing = /LullquillUpgradeMissingUninstaller\)"\s+Goto (\w+)/.exec(active);
    expect(missing).toBeTruthy();
    const handler = active.slice(active.indexOf(missing?.[1] + ':'));
    expect(handler).toMatch(/^\w+:\s+IfSilent lullquill_upgrade_fail_silent\s+Abort \$LullquillUpgradeError/);

    // Interactive upgrades reuse Tauri's Restart Manager prompt before touching
    // a running editor; silent installs still close it automatically.
    const runningCheck = active.indexOf('!insertmacro CheckIfAppIsRunning "$LullquillUpgradeDir\\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"');
    expect(runningCheck).toBeGreaterThan(-1);

    // The previous uninstaller runs in place, silent, with update semantics so
    // shortcuts/AppUserModelId/autostart registrations survive the replacement.
    const exec = /ExecWait '([^']+)' \$LullquillUpgradeExitCode/.exec(active);
    expect(exec?.[1]).toBe('"$LullquillUpgradeDir\\uninstall.exe" /S /UPDATE _?=$LullquillUpgradeDir');
    expect(runningCheck).toBeLessThan(active.indexOf("ExecWait '"));

    // Any launch error, non-zero old-uninstaller exit or leftover old binary
    // aborts the install rather than continuing with two versions.
    expect(active).toContain('IfErrors lullquill_upgrade_exec_failed');
    expect(active).toContain('${If} $LullquillUpgradeExitCode != 0');
    expect(active).toContain('${If} ${FileExists} "$LullquillUpgradeDir\\${MAINBINARYNAME}.exe"');
    expect(active).toContain('Goto lullquill_upgrade_fail');
    expect(active).toContain('Abort $LullquillUpgradeError');
    expect(active).toContain('!insertmacro WriteErrorToConsole "$LullquillUpgradeError$\\n"');

    // In-place uninstall leaves the old uninstaller/directory for us to clean.
    expect(active).toContain('Delete "$LullquillUpgradeDir\\uninstall.exe"');
    expect(active).toContain('RMDir "$LullquillUpgradeDir"');

    // Only the old binaries/registration are removed; documents, recovery
    // drafts and app settings stay untouched (the old uninstaller is not
    // asked to delete app data and UpdateMode skips user-data cleanup).
    expect(active).not.toMatch(/DELETEAPPDATA|RmDir\s+\/r|\$APPDATA|\$LOCALAPPDATA|\$DOCUMENTS/i);
    expect(active).not.toMatch(/请勿卸载|Do not uninstall|dontUninstall/i);
    for (const name of ['LullquillUpgradeRemoving', 'LullquillUpgradeFailed', 'LullquillUpgradeMissingUninstaller']) {
      expect(active).toContain(`LangString ${name} \${LANG_SIMPCHINESE}`);
      expect(active).toContain(`LangString ${name} \${LANG_ENGLISH}`);
    }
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
