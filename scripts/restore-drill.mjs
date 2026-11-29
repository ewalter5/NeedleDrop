// Restore a private dump into a brand-new, loopback-only temporary PostgreSQL
// cluster. Never accepts a connection string or connects to the live database.
import { spawnSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, readFileSync, unlinkSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import net from 'node:net';
import pg from 'pg';

const archive = resolve(process.argv[2] || '');
if (process.platform !== 'win32')
  throw new Error('This portable drill is for Windows. See restore-check.sh for other platforms.');
if (!process.argv[2] || readFileSync(archive).subarray(0, 5).toString() !== 'PGDMP')
  throw new Error('Pass an existing PostgreSQL custom-format backup.');
const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
if (existsSync(archive + '.sha256') && readFileSync(archive + '.sha256', 'utf8').trim() !== sha256)
  throw new Error('Backup checksum mismatch; refusing to restore.');
const bin = resolve(process.argv[3] || '.tools/pg17/pgsql/bin');
const folder = mkdtempSync(resolve('backups/restore-drill-'));
const data = join(folder, 'data');
const passwordFile = join(folder, 'password');
const password = randomBytes(32).toString('hex');
writeFileSync(passwordFile, password, { mode: 0o600 });
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith('PG')) delete env[key];
const execute = (name, args) => {
  const result = spawnSync(join(bin, `${name}.exe`), args, {
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
    // PostgreSQL background processes must not inherit Node's capture pipes on
    // Windows, otherwise pg_ctl can exit while spawnSync waits on those pipes.
    ...(name === 'pg_ctl' ? { stdio: 'ignore' } : {}),
  });
  if (result.status !== 0) {
    // Diagnostic files stay inside the restricted, ignored backup directory.
    writeFileSync(join(folder, `${name}-error.log`), result.stderr || 'Process failed');
    throw new Error(`${name} failed; inspect private diagnostics in ${folder}`);
  }
  return result.stdout || '';
};
const reservation = net.createServer();
await new Promise((ok, fail) => {
  reservation.once('error', fail);
  reservation.listen(0, '127.0.0.1', ok);
});
const port = reservation.address().port;
await new Promise((ok) => reservation.close(ok));
let started = false;
let client;
try {
  execute('initdb', [
    '-D',
    data,
    '-U',
    'restore_admin',
    '-A',
    'scram-sha-256',
    '--pwfile',
    passwordFile,
    '-E',
    'UTF8',
    '--locale=C',
  ]);
  unlinkSync(passwordFile);
  execute('pg_ctl', [
    '-D',
    data,
    '-l',
    join(folder, 'server.log'),
    '-o',
    `-h 127.0.0.1 -p ${port}`,
    '-w',
    'start',
  ]);
  started = true;
  Object.assign(env, {
    PGHOST: '127.0.0.1',
    PGPORT: String(port),
    PGUSER: 'restore_admin',
    PGPASSWORD: password,
    PGDATABASE: 'postgres',
    PGSSLMODE: 'disable',
  });
  client = new pg.Client({
    host: '127.0.0.1',
    port,
    user: 'restore_admin',
    password,
    database: 'postgres',
    ssl: false,
    connectionTimeoutMillis: 10000,
    query_timeout: 15000,
  });
  await client.connect();
  const tables = await client.query(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema IN ('auth','public') AND table_type='BASE TABLE'",
  );
  if (tables.rows[0].n !== 0) throw new Error('Refusing to restore into a nonempty database.');
  // --schema filters do not include the schema creation entry in this archive.
  await client.query('CREATE SCHEMA auth');
  // Supabase platform extensions (vault, storage, realtime) need a compatible
  // Supabase stack. This drill restores auth records and app data only.
  execute('pg_restore', [
    '--no-owner',
    '--no-privileges',
    '--exit-on-error',
    '--schema=auth',
    '--schema=public',
    '--dbname=postgres',
    archive,
  ]);
  const counts = {};
  for (const table of ['profiles', 'quizzes', 'clips', 'submissions', 'grades', 'posts', 'jobs']) {
    counts[table] = (
      await client.query(`SELECT count(*)::int AS n FROM public.${table}`)
    ).rows[0].n;
  }
  counts.auth_users = (await client.query('SELECT count(*)::int AS n FROM auth.users')).rows[0].n;
  const grades = (
    await client.query(
      'SELECT count(*)::int AS n, COALESCE(sum(points),0)::text AS points FROM public.grades',
    )
  ).rows[0];
  const constraints = (
    await client.query(
      "SELECT count(*)::int AS n FROM pg_constraint WHERE connamespace IN ('auth'::regnamespace,'public'::regnamespace) AND contype='f' AND NOT convalidated",
    )
  ).rows[0].n;
  if (constraints !== 0) throw new Error('Restored foreign keys are not all validated.');
  const report = {
    verifiedAt: new Date().toISOString(),
    archive,
    sha256,
    scope: 'auth records and public app schema; Supabase services and storage objects excluded',
    counts,
    gradeTotals: grades,
    unvalidatedForeignKeys: constraints,
  };
  writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (client) await client.end();
  if (started) execute('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
}
