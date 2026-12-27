// Called once on the publish runner, after all four builds have finished.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const version: string = config.version;
if (process.env.RELEASE_TAG !== `v${version}` || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error('Updater packages require a matching stable release tag.');
}
if (!process.env.TAURI_SIGNING_PRIVATE_KEY) throw new Error('Missing Tauri signing key.');
const key = Buffer.from(config.plugins.updater.pubkey, 'base64').toString('utf8').trim().split(/\r?\n/)[1];
const directory = path.resolve('release-assets');
const targets = {
  'windows-x86_64': 'x64-setup.exe',
  'windows-x86_64-portable': 'windows-x64-portable.zip',
  'darwin-aarch64': 'macos-aarch64.app.tar.gz',
  'darwin-x86_64': 'macos-x64.app.tar.gz',
  'linux-x86_64-appimage': 'linux-x86_64.AppImage',
  'linux-x86_64-deb': 'linux-x86_64.deb',
};
const platforms: Record<string, { url: string; signature: string }> = {};
for (const [target, suffix] of Object.entries(targets)) {
  const name = `Lullquill_${version}_${suffix}`;
  const file = path.join(directory, name);
  const size = statSync(file).size;
  if (!size || size > 256 * 1024 * 1024) throw new Error(`Invalid package size for ${name}`);
  execFileSync('node_modules/.bin/tauri', ['signer', 'sign', '--app-version', version, file], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const signature = readFileSync(file + '.sig', 'utf8').trim();
  const decoded = Buffer.from(signature, 'base64').toString('utf8');
  const comment = decoded.split(/\r?\n/)[2].split('\t');
  if (!comment.includes(`version:${version}`) || !comment.includes(`file:${name}`)) {
    throw new Error(`Signature is missing the version or filename for ${name}`);
  }
  // Check against the key embedded in the app before advertising a new release.
  writeFileSync(file + '.sig', decoded);
  execFileSync('minisign', ['-V', '-m', file, '-P', key, '-x', file + '.sig'], {
    env: { PATH: process.env.PATH }, stdio: 'inherit',
  });
  unlinkSync(file + '.sig');
  platforms[target] = {
    url: `https://github.com/Blackn-L/Lullquill/releases/download/v${version}/${name}`,
    signature,
  };
}

const manifest = { version, pub_date: new Date().toISOString(), platforms };
writeFileSync(path.join(directory, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
