// Resolve the release version from the release tag and make sure every version
// field in the repository agrees with it before any package is built.
// Invoked by .github/workflows/release.yml with RELEASE_TAG set.
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tag = (process.env.RELEASE_TAG ?? '').trim();
const match = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/.exec(tag);

if (!match) {
  console.error(`::error::RELEASE_TAG must be a version tag such as v0.1.0; received ${JSON.stringify(tag)}.`);
  process.exit(1);
}

const version = match[1];
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

const packageVersion = JSON.parse(read('package.json')).version;
const tauriVersion = JSON.parse(read('src-tauri/tauri.conf.json')).version;
const cargoVersion = /^version\s*=\s*"([^"]+)"/m.exec(read('src-tauri/Cargo.toml'))?.[1];

const mismatches = [];
if (packageVersion !== version) mismatches.push(`package.json is ${packageVersion}`);
if (tauriVersion !== version) mismatches.push(`src-tauri/tauri.conf.json is ${tauriVersion}`);
if (cargoVersion !== version) mismatches.push(`src-tauri/Cargo.toml is ${cargoVersion ?? 'missing'}`);

if (mismatches.length > 0) {
  console.error(
    `::error::Tag ${tag} does not match the checked-in versions (${mismatches.join(', ')}). Bump every version before releasing.`,
  );
  process.exit(1);
}

console.log(`Release tag ${tag} -> version ${version} (package.json, tauri.conf.json and Cargo.toml agree).`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
} else {
  console.log(`version=${version}`);
}
