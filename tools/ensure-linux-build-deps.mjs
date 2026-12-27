import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/**
 * Purpose: Read installed package version and containing node_modules directory from a workspace.
 * Inputs: Workspace directory path and package name string.
 * Outputs: Object with version and nodeModulesDir, or null if package is not installed.
 * Side Effects: Reads package.json from disk.
 */
function readInstalledPackageLocation(workspaceDir, packageName) {
  try {
    const req = createRequire(path.join(workspaceDir, 'package.json'));
    const pkgPath = req.resolve(`${packageName}/package.json`);
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (typeof parsed.version !== 'string') return null;
    const pkgDir = path.dirname(pkgPath);
    const depthUp = packageName.startsWith('@') ? '../..' : '..';
    return {
      version: parsed.version,
      nodeModulesDir: path.resolve(pkgDir, depthUp),
    };
  } catch {
    return null;
  }
}

/**
 * Purpose: Verify whether a package can already be resolved from a given workspace directory.
 * Inputs: Workspace directory path and package name string.
 * Outputs: True if resolvable, otherwise false.
 * Side Effects: None.
 */
function canResolveFrom(workspaceDir, packageName) {
  try {
    const req = createRequire(path.join(workspaceDir, 'package.json'));
    req.resolve(`${packageName}/package.json`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Purpose: Ensure platform-matched Rollup and Esbuild Linux native packages exist when building on Linux from a Windows-generated lockfile.
 * Inputs: Process platform, architecture, glibc runtime header, and apps/web workspace directory.
 * Outputs: None.
 * Side Effects: On Linux CI/Render when native binaries are absent, installs exact matching optional packages into a temp directory and copies them beside rollup/esbuild.
 */
function ensureLinuxWebNativeDeps() {
  if (process.platform !== 'linux') return;

  const webDir = path.resolve(process.cwd(), 'apps', 'web');
  if (!fs.existsSync(path.join(webDir, 'package.json'))) return;

  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const report = typeof process.report?.getReport === 'function' ? process.report.getReport() : null;
  const hasGlibc = Boolean(report && typeof report === 'object' && report.header && 'glibcVersionRuntime' in report.header && report.header.glibcVersionRuntime);
  const libc = hasGlibc ? 'gnu' : 'musl';

  const targets = [
    { parent: 'rollup', nativePkg: `@rollup/rollup-linux-${arch}-${libc}` },
    { parent: 'esbuild', nativePkg: `@esbuild/linux-${arch}` },
  ];

  const toFetch = [];
  for (const target of targets) {
    if (canResolveFrom(webDir, target.nativePkg)) continue;
    const info = readInstalledPackageLocation(webDir, target.parent);
    if (!info) continue;
    toFetch.push({
      name: target.nativePkg,
      spec: `${target.nativePkg}@${info.version}`,
      destModulesDir: info.nodeModulesDir,
    });
  }

  if (!toFetch.length) return;

  console.log(`[build] Installing missing Linux native packages: ${toFetch.map((p) => p.spec).join(', ')}`);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-native-deps-'));
  try {
    execFileSync(
      'npm',
      ['install', '--prefix', tmpDir, '--no-save', '--no-package-lock', '--no-audit', '--no-fund', ...toFetch.map((p) => p.spec)],
      { stdio: 'inherit' },
    );

    for (const pkg of toFetch) {
      const srcDir = path.join(tmpDir, 'node_modules', ...pkg.name.split('/'));
      const destDir = path.join(pkg.destModulesDir, ...pkg.name.split('/'));
      if (!fs.existsSync(srcDir)) continue;
      fs.mkdirSync(path.dirname(destDir), { recursive: true });
      fs.cpSync(srcDir, destDir, { recursive: true, force: true });
      const esbuildBin = path.join(destDir, 'bin', 'esbuild');
      if (fs.existsSync(esbuildBin)) {
        fs.chmodSync(esbuildBin, 0o755);
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

ensureLinuxWebNativeDeps();
