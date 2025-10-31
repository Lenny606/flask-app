#!/usr/bin/env node

/*
 * create-flask-app
 * NPX CLI to download https://github.com/lenny606/flask-app into the current directory
 * and run Python virtualenv setup + install requirements.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import https from 'https';
import { spawnSync } from 'child_process';
import AdmZip from 'adm-zip';

const REPO = 'lenny606/flask-app';
const BRANCHES = ['main', 'master'];

function log(msg) {
  console.log(`[create-flask-app] ${msg}`);
}

function logError(msg) {
  console.error(`\x1b[31m[create-flask-app] ERROR: ${msg}\x1b[0m`);
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        // Handle redirect
        res.resume();
        return download(res.headers.location, dest).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode} when downloading ${url}`));
      }
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve(dest)));
    }).on('error', (err) => {
      fs.unlink(dest, () => reject(err));
    });
  });
}

function extractZip(zipPath, outDir) {
  const zip = new AdmZip(zipPath);
  zip.extractAllTo(outDir, true);
}

function listDirs(dir) {
  return fs.readdirSync(dir).map((name) => path.join(dir, name)).filter((p) => fs.statSync(p).isDirectory());
}

function copyRecursive(src, dest) {
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    // Skip VCS and node stuff
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(s, d);
    } else {
      // Do not accidentally overwrite the CLI itself if running from a dev checkout
      if (['cli.js', 'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'].includes(entry.name)) {
        // But only skip if those names come from source repo (Python template likely doesn't include them)
        // We'll still skip to be safe
        continue;
      }
      fs.copyFileSync(s, d);
    }
  }
}

function tryPythonCommands() {
  const isWindows = process.platform === 'win32';
  const candidates = isWindows ? ['py', 'python', 'python3'] : ['python3', 'python'];
  for (const cmd of candidates) {
    const res = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
    if (res.status === 0) return cmd;
  }
  return null;
}

function run(cmd, args, options = {}) {
  log(`$ ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', ...options });
  if (res.status !== 0) {
    throw new Error(`Command failed: ${cmd} ${args.join(' ')}`);
  }
}

async function main() {
  const cwd = process.cwd();
  log('Starting…');

  // 1) Download ZIP from GitHub (try main, then master)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'create-flask-app-'));
  const zipPath = path.join(tmpDir, 'repo.zip');

  let downloaded = false;
  let lastErr = null;
  for (const branch of BRANCHES) {
    const url = `https://codeload.github.com/${REPO}/zip/refs/heads/${branch}`;
    log(`Downloading ${url} …`);
    try {
      await download(url, zipPath);
      downloaded = true;
      break;
    } catch (e) {
      lastErr = e;
      log(`Failed to download branch ${branch}: ${e.message}`);
    }
  }
  if (!downloaded) {
    throw new Error(`Unable to download repository ZIP. Last error: ${lastErr?.message || 'unknown'}`);
  }

  // 2) Extract
  log('Extracting ZIP …');
  extractZip(zipPath, tmpDir);
  const subdirs = listDirs(tmpDir).filter((d) => path.basename(d).startsWith('flask-app-'));
  if (subdirs.length === 0) {
    throw new Error('Unexpected ZIP structure — extracted root folder not found.');
  }
  const repoRoot = subdirs[0];

  // 3) Copy template into current directory
  log('Copying files into current directory …');
  copyRecursive(repoRoot, cwd);

  // 4) Python setup (venv + requirements)
  log('Setting up Python virtual environment (.venv) …');
  const py = tryPythonCommands();
  if (!py) {
    logError('Python not found. Skipping environment setup. Install Python 3.8+ and run setup manually.');
  } else {
    try {
      run(py, ['-m', 'venv', '.venv']);
      // Use the venv python to install requirements
      const venvPython = process.platform === 'win32'
        ? path.join(cwd, '.venv', 'Scripts', 'python.exe')
        : path.join(cwd, '.venv', 'bin', 'python');
      if (!fs.existsSync(venvPython)) {
        logError('Virtualenv Python not found. Skipping requirements installation.');
      } else {
        const reqFile = path.join(cwd, 'requirements.txt');
        if (fs.existsSync(reqFile)) {
          log('Installing requirements …');
          run(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip']);
          run(venvPython, ['-m', 'pip', 'install', '-r', 'requirements.txt']);
        } else {
          log('No requirements.txt found — skipping dependency installation.');
        }
      }
    } catch (e) {
      logError(e.message);
      log('You can complete setup manually with:\n  python -m venv .venv\n  .venv/bin/pip install -r requirements.txt (Unix)\n  .venv\\Scripts\\pip install -r requirements.txt (Windows)');
    }
  }

  log('Done!');
  console.log('\nNext steps:');
  console.log('  1) Activate the virtual environment');
  if (process.platform === 'win32') {
    console.log('     .venv\\Scripts\\activate');
  } else {
    console.log('     source .venv/bin/activate');
  }
  console.log('  2) Run the app:');
  console.log('     python app.py');
}

main().catch((err) => {
  logError(err.message || String(err));
  process.exit(1);
});
