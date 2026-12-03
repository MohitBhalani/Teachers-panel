/**
 * API test runner: har suite ma alag temp database + alag server (port) chalave, test chalave, pachhi DB delete kare.
 *
 *   npm test            -> badhi suites (~8 minute)
 *   npm test -- m3 m8   -> fakt aa suites
 *
 * Requirement: local MongoDB chalu hovu joiye (MONGO_URI .env ma thi, DB name badlai jay che: teachers_test_<suite>).
 * Suites: m3 Questions - m4 Excel import - m5 App login/profile - m6 Test/result/history - m7 Question images - m8 Subscription - m9 Orders/Transactions - m15 Subscription lock
 */
const { spawn } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env') });

const SUITES = {
  m3: { port: 5070, masters: true },
  m4: { port: 5071, masters: true },
  m5: { port: 5072, masters: false },
  m6: { port: 5073, masters: true },
  m7: { port: 5076, masters: true },
  m8: { port: 5074, masters: true },
  m9: { port: 5075, masters: true },
  m10: { port: 5077, masters: true },
  m11: { port: 5078, masters: true },
  m13: { port: 5079, masters: false },
  m14: { port: 5080, masters: false },
  m15: { port: 5081, masters: true, env: { ENFORCE_SUBSCRIPTION: 'true' } }, // subscription lock switched ON
};

const baseUri = (process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/teachers_app').replace(/\/[^/?]*(\?.*)?$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const run = (file, env) =>
  new Promise((resolve) => {
    const p = spawn(process.execPath, [file], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
  });

async function dropDb(uri) {
  const c = await mongoose.createConnection(uri).asPromise();
  await c.dropDatabase();
  await c.close();
}

async function waitHealth(port) {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://localhost:${port}/api/health`)).ok) return true;
    } catch { /* server start thay che */ }
    await sleep(1000);
  }
  return false;
}

async function runSuite(name) {
  const { port, masters, env: extraEnv = {} } = SUITES[name];
  const uri = `${baseUri}/teachers_test_${name}`;
  const env = {
    ...process.env,
    MONGO_URI: uri,
    PORT: String(port),
    NODE_ENV: 'test',
    OTP_DEV_MODE: 'true',
    OTP_RESEND_SECONDS: '2',
    PAYMENT_MODE: 'mock',
    STORAGE_MODE: 'local',
    PUBLIC_URL: `http://localhost:${port}`,
    RAZORPAY_WEBHOOK_SECRET: 'whsec_test',
    SUPER_ADMIN_EMAIL: 'admin@example.com',
    SUPER_ADMIN_PASSWORD: 'Admin@12345',
    ENFORCE_SUBSCRIPTION: 'false',
    ...extraEnv,
  };

  await dropDb(uri);
  await run('src/scripts/seedSuperAdmin.js', env);
  if (masters) await run('src/scripts/seedMasters.js', env);

  const server = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, env, stdio: 'ignore' });
  let result = { code: 1, out: 'server did not start' };
  try {
    if (await waitHealth(port)) result = await run(`tests/${name}.test.js`, env);
  } finally {
    server.kill();
    await sleep(500);
    await dropDb(uri);
  }

  const lines = result.out.split('\n');
  const summary = lines.filter((l) => /passed, \d+ failed/.test(l)).pop() || 'no summary';
  const failures = lines.filter((l) => l.startsWith('FAIL'));
  console.log(`${result.code === 0 ? 'OK  ' : 'FAIL'} ${name}  ${summary.trim()}`);
  failures.forEach((l) => console.log('     ' + l));
  if (result.code !== 0 && !failures.length) console.log(result.out.slice(-1500));
  return result.code === 0;
}

(async () => {
  const wanted = process.argv.slice(2);
  const names = wanted.length ? wanted : Object.keys(SUITES);
  const unknown = names.filter((n) => !SUITES[n]);
  if (unknown.length) { console.error(`Unknown suite(s): ${unknown.join(', ')}. Available: ${Object.keys(SUITES).join(', ')}`); process.exit(2); }

  let allOk = true;
  for (const n of names) allOk = (await runSuite(n)) && allOk;
  console.log(allOk ? '\nAll suites passed' : '\nSome suites FAILED');
  process.exit(allOk ? 0 : 1);
})();
