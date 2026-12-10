// Starts a real, throw-away PostgreSQL for the test run, unless
// TEST_DATABASE_URL points at an existing server.
//
// Uses the binaries shipped by the embedded-postgres devDependency, driven
// directly with initdb / pg_ctl. On Windows the binaries are first copied to a
// short temp path: deep node_modules paths make postgres.exe fail with
// STATUS_NAME_TOO_LONG (0xC0000106).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

let pgCtl;
let dataDir;

function binDir() {
  const pkg = `@embedded-postgres/${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
  const native = path.join(process.cwd(), 'node_modules', pkg, 'native');
  if (process.platform !== 'win32') return path.join(native, 'bin');
  const short = path.join(os.tmpdir(), 'nw-pg16');
  if (!fs.existsSync(path.join(short, 'bin', 'postgres.exe'))) fs.cpSync(native, short, { recursive: true });
  return path.join(short, 'bin');
}

export async function setup({ provide }) {
  if (process.env.TEST_DATABASE_URL) {
    provide('dbUrl', process.env.TEST_DATABASE_URL);
    return;
  }
  const bin = binDir();
  const exe = (n) => path.join(bin, process.platform === 'win32' ? `${n}.exe` : n);
  pgCtl = exe('pg_ctl');
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nwdb-'));
  const port = 55432 + Math.floor(Math.random() * 1000);
  execFileSync(exe('initdb'), ['-D', dataDir, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' });
  execFileSync(pgCtl, ['-D', dataDir, '-o', `-p ${port} -c max_connections=200`, '-w', '-l', path.join(dataDir, 'log.txt'), 'start'], { stdio: 'ignore' });
  const admin = new pg.Client({ connectionString: `postgres://postgres@localhost:${port}/postgres` });
  await admin.connect();
  await admin.query('CREATE DATABASE nightwatch_test');
  await admin.end();
  provide('dbUrl', `postgres://postgres@localhost:${port}/nightwatch_test`);
}

export async function teardown() {
  if (pgCtl) {
    try { execFileSync(pgCtl, ['-D', dataDir, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }); } catch { /* already stopped */ }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}
