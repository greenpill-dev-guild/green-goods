import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createCommandRunner, REPO_ROOT, runCommands } from '../lib/command-runner.mjs';
import { resolveBrowser } from './browser.js';
import { executeE2e, resolveE2e } from './test-e2e.js';
import { resolveTests } from './test.js';
import { resolveQa } from '../agents/qa.mjs';

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.exitCode = null; child.signalCode = null;
  child.kill = (signal) => { child.signalCode = signal; queueMicrotask(() => child.emit('close', 0, signal)); return true; };
  return child;
}
function recorder({ failure = -1, signalHost, signalAt = -1 } = {}) {
  const calls = [];
  return { calls, spawnImpl(command, args, options) {
    const child = fakeChild(); const index = calls.length;
    calls.push({ command, args, ...options });
    queueMicrotask(() => {
      if (index === signalAt) signalHost.emit('SIGINT');
      else { child.exitCode = index === failure ? 19 : 0; child.emit('close', child.exitCode, null); }
    });
    return child;
  } };
}

test('all browser presets preserve project, environment, and startup selection', () => {
  const expected = {
    all: { args: ['test', '--project=app-full', '--project=chromium', '--project=performance'], env: { PLAYWRIGHT_PWA_PREVIEW: 'false', SKIP_WEBSERVER: 'false', SKIP_HEALTH_CHECK: 'false', SKIP_INDEXER: 'true' } },
    smoke: { args: ['test', 'tests/specs/app.smoke.spec.ts', 'tests/specs/hub.smoke.spec.ts', '--project=app-ci', '--project=hub-ci'], env: { PLAYWRIGHT_PWA_PREVIEW: 'false', SKIP_WEBSERVER: 'false', SKIP_HEALTH_CHECK: 'false', SKIP_INDEXER: 'true' } },
    ui: { args: ['test', '--ui'], env: { SKIP_WEBSERVER: 'true', SKIP_HEALTH_CHECK: 'true' } },
    fork: { args: ['test', '--project=anvil-fork'], env: { RUN_FORK_TESTS: 'true', SKIP_WEBSERVER: 'true', SKIP_HEALTH_CHECK: 'true', SKIP_INDEXER: 'true' } },
  };
  for (const [preset, wanted] of Object.entries(expected)) {
    const selected = resolveE2e(['--preset', preset, '--', '--grep', 'focus']);
    assert.equal(selected.stack, Boolean(wanted.stack));
    assert.deepEqual(selected.args, [...wanted.args, '--grep', 'focus']);
    assert.deepEqual(selected.env, { APP_ENV: 'test', ...wanted.env });
    assert.deepEqual(resolveBrowser(['e2e', '--preset', preset])[0].env, { APP_ENV: 'test', ...wanted.env });
  }
  assert.equal(resolveE2e([]).preset, 'all');
});

test('a failing first browser routes step prevents builds and browser proof', async () => {
  const fake = recorder({ failure: 0 });
  assert.equal(await runCommands(resolveBrowser(['routes']), fake), 19);
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(fake.calls[0].args, ['scripts/browser-evidence-label.mjs']);
});

test('browser routes build all original surfaces in order before proof', () => {
  assert.deepEqual(resolveBrowser(['routes']).map(({ args }) => args), [
    ['scripts/browser-evidence-label.mjs'],
    ['run', '--cwd', 'packages/app', 'build'], ['run', '--cwd', 'packages/hub', 'build'], ['run', '--cwd', 'docs', 'build'],
    ['scripts/agentic-browser-proof.mjs'],
  ]);
});

test('Lighthouse runs app then hub, builds each, and keeps collection client-only', () => {
  const plan = resolveBrowser(['lighthouse']);
  assert.deepEqual(plan.filter((entry) => entry.command === 'bun').map(({ args }) => args), [['run', '--cwd', 'packages/app', 'build'], ['run', '--cwd', 'packages/hub', 'build']]);
  assert.deepEqual(plan.filter((entry) => entry.command === 'node').map((entry) => entry.args.at(-1)), ['autorun', 'autorun']);
  assert.ok(plan[1].cwd.endsWith('packages/app'));
  assert.ok(plan[3].cwd.endsWith('packages/hub'));
  const collect = resolveBrowser(['lighthouse', '--app', 'app', '--action', 'collect']);
  assert.equal(collect[1].args.at(-1), 'collect');
  for (const app of ['hub', 'all']) assert.throws(() => resolveBrowser(['lighthouse', '--app', app, '--action', 'collect']), /app only/);
});

test('Lighthouse mobile collects on the pinned profile, with a controlled slowdown only where asked', () => {
  const mobile = resolveBrowser(['lighthouse', '--app', 'hub', '--profile', 'mobile']);
  assert.deepEqual(mobile.map(({ command }) => command), ['bun', 'node']);
  assert.deepEqual(mobile[1].args.slice(1), ['collect', '--config=.lighthouserc.mobile.json']);
  assert.ok(mobile[1].cwd.endsWith('packages/hub'));
  const slowed = resolveBrowser(['lighthouse', '--app', 'app', '--profile', 'mobile', '--cpu-slowdown', '8']);
  assert.deepEqual(slowed[1].args.slice(1), ['collect', '--config=.lighthouserc.mobile.json', '--settings.throttling.cpuSlowdownMultiplier=8']);
  // A leading zero would record "04", which reads as other settings than the profile's 4.
  assert.equal(resolveBrowser(['lighthouse', '--profile', 'mobile', '--cpu-slowdown', '04'])[3].args.at(-1), '--settings.throttling.cpuSlowdownMultiplier=4');
  assert.equal(resolveBrowser(['lighthouse', '--profile', 'mobile']).length, 4);
  for (const args of [['--profile', 'mobile', '--action', 'autorun'], ['--profile', 'mobile', '--cpu-slowdown', '0'], ['--profile', 'mobile', '--cpu-slowdown', '8; rm'], ['--cpu-slowdown', '8'], ['--profile', 'tablet']]) {
    assert.throws(() => resolveBrowser(['lighthouse', ...args]));
  }
});

test('test runner preserves ordered stages and Turbo scope', () => {
  const plan = resolveTests([]);
  assert.deepEqual(plan.map((item) => item.args), [
    ['--bun', 'x', 'vitest', 'run', '--dir', 'scripts/agents'],
    ['run', '--cwd', 'packages/contracts', 'test'],
    ['run', '--parallel', '--filter', '@green-goods/shared', '--filter', '@green-goods/docs', 'test'],
    ['run', '--cwd', 'packages/indexer', 'test'],
    ['run', '--parallel', '--filter', '@green-goods/app', '--filter', '@green-goods/hub', '--filter', '@green-goods/agent', 'test'],
  ]);
  assert.deepEqual(resolveTests(['--cache'])[0].args, ['./node_modules/.bin/turbo', 'run', 'test', '--concurrency=2']);
  assert.deepEqual(resolveTests(['--cache', '--force'])[0].args, ['./node_modules/.bin/turbo', 'run', 'test', '--force', '--concurrency=2']);
  assert.throws(() => resolveTests(['--force']), /requires --cache/);
});

test('QA commands retain handler selection and options without importing handlers', () => {
  assert.deepEqual(resolveQa(['workbook', '--surface', 'pwa', '--local'])[0].args, ['scripts/agents/qa-workbook-build.ts', '--surface', 'pwa', '--local']);
  assert.deepEqual(resolveQa(['pull', '--run', 'run-2', '--force'])[0].args, ['scripts/agents/qa-state-pull.ts', '--run', 'run-2', '--force']);
  assert.deepEqual(resolveQa(['status', '--stale-days', '30'])[0].args, ['scripts/agents/qa-status.ts', '--stale-days', '30']);
  assert.deepEqual(resolveQa(['report', '--slug', '2026-09-13', '--public'])[0].args, ['scripts/agents/qa-report.ts', '--slug', '2026-09-13', '--public']);
});

test('help and malformed arguments resolve before any executor is created', () => {
  for (const resolve of [resolveBrowser, resolveQa, resolveTests, resolveE2e]) assert.ok(resolve(['--help']).help);
  for (const command of ['workbook', 'pull', 'status', 'report']) assert.ok(resolveQa([command, '--help']).help);
  for (const args of [['e2e', '--preset', 'unknown'], ['e2e', '--preset'], ['routes', '--surprise'], ['lighthouse', '--app', 'app', '--app', 'hub'], ['lighthouse', '--action', 'unknown']]) assert.throws(() => resolveBrowser(args));
  for (const args of [['status', '--stale-days', '0'], ['pull', '--run', 'all'], ['report'], ['pull', '--out'], ['workbook', '--unsafe']]) assert.throws(() => resolveQa(args));
  assert.throws(() => resolveTests(['unknown']));
});

test('executor preserves cwd/env/argv and fails before subsequent operations', async () => {
  const fake = recorder({ failure: 1 });
  const calls = [{ command: 'first', args: ['space value'], cwd: '/tmp/example', env: { APP_ENV: 'test' } }, { command: 'second', args: [] }, { command: 'third', args: [] }];
  assert.equal(await runCommands(calls, { ...fake, env: { EXAMPLE: 'value' } }), 19);
  assert.equal(fake.calls.length, 2);
  assert.deepEqual(fake.calls[0].env, { EXAMPLE: 'value', APP_ENV: 'test' });
  assert.equal(fake.calls[0].cwd, '/tmp/example');
  assert.equal(fake.calls[0].shell, false);
  assert.equal(fake.calls[1].cwd, REPO_ROOT);
});

test('cancellation stays terminal when interrupted process handles signal and exits zero', async () => {
  const host = new EventEmitter();
  const fake = recorder({ signalHost: host, signalAt: 0 });
  const runner = createCommandRunner({ ...fake, signalHost: host });
  try {
    assert.equal(await runner.run([{ command: 'first', args: [] }, { command: 'second', args: [] }]), 130);
    assert.equal(fake.calls.length, 1);
    assert.equal(await runner.run([{ command: 'third', args: [] }]), 130);
  } finally { runner.dispose(); }
  assert.equal(host.listenerCount('SIGINT'), 0);
  assert.equal(host.listenerCount('SIGTERM'), 0);
});

test('nonstack browser preset never starts or stops services', async () => {
  const fake = recorder();
  assert.equal(await executeE2e(resolveE2e(['--preset', 'passkey', '--', '--list']), { ...fake, systemNode: 'node' }), 0);
  assert.equal(fake.calls.length, 1);
  assert.ok(fake.calls[0].args[0].endsWith('@playwright/test/cli.js'));
  assert.equal(fake.calls[0].env.APP_ENV, 'test');
  assert.equal(fake.calls[0].env.VITE_PIMLICO_API_KEY, 'test');
  assert.equal(resolveE2e(['--preset', 'explore']).env.VITE_PIMLICO_API_KEY, undefined);
});

test('deterministic presets delegate startup and cleanup to Playwright without launching PM2', async () => {
  for (const preset of ['all', 'smoke']) {
    const fake = recorder({ failure: 0 });
    assert.equal(await executeE2e(resolveE2e(['--preset', preset]), {
      ...fake, systemNode: 'node', env: { SKIP_WEBSERVER: 'true', VITE_CHAIN_ID: '42161' },
    }), 19);
    assert.equal(fake.calls.length, 1);
    assert.ok(fake.calls[0].args[0].endsWith('@playwright/test/cli.js'));
    assert.equal(fake.calls[0].env.SKIP_WEBSERVER, 'false');
    assert.equal(fake.calls[0].env.SKIP_INDEXER, 'true');
  }
});

test('E2E rejects unknown flags and preset overrides before startup', () => {
  for (const rest of [['--typo'], ['--project', 'hub-ci'], ['--config=other.ts'], ['--browser', 'webkit'], ['--ui'], ['--grep'], ['--grep', '['], ['--workers', '0'], ['--shard', '3/2'], ['--trace', 'everything']]) {
    assert.throws(() => resolveE2e(['--preset', 'all', '--', ...rest]));
  }
  assert.equal(resolveE2e(['--', '--list']).stack, false);
  assert.ok(resolveE2e(['--', '--help']).help);
  assert.deepEqual(resolveE2e(['--', '--grep', 'focus']).rest, ['--grep', 'focus']);
});

test('QA validates scoped run selectors, run IDs and stale days', () => {
  for (const run of ['run-0', 'run-1000000', 'run-01', 'open:staging', 'latest-closed:', 'open:beta:local']) {
    assert.throws(() => resolveQa(['pull', '--run', run]));
  }
  for (const run of ['run-999999', 'open:production', 'latest-closed:local']) {
    assert.deepEqual(resolveQa(['pull', '--run', run])[0].args, ['scripts/agents/qa-state-pull.ts', '--run', run]);
  }
  for (const command of ['status', 'report']) assert.throws(() => resolveQa([command, ...(command === 'report' ? ['--slug', 'sample'] : []), '--stale-days', '0']));
  assert.ok(resolveQa(['status', '--stale-days', '30.0']));
});

test('E2E cancellation reaches only its Playwright child and stays terminal', async () => {
  const host = new EventEmitter();
  const fake = recorder({ signalHost: host, signalAt: 0 });
  assert.equal(await executeE2e(resolveE2e(['--preset', 'smoke']), {
    ...fake, signalHost: host, systemNode: 'node',
  }), 130);
  assert.equal(fake.calls.length, 1);
  assert.equal(host.listenerCount('SIGINT'), 0);
});

test('qualified browser presets reject partial, empty, retried, and unbounded proof', () => {
  for (const preset of ['passkey', 'explore', 'pwa-preview']) {
    for (const args of [['--grep', 'missing'], ['--pass-with-no-tests'], ['--retries=1'], ['--shard=1/2'], ['--timeout=0'], ['--last-failed'], ['missing.spec.ts']]) {
      assert.throws(() => resolveE2e(['--preset', preset, '--', ...args]), /qualified proof/);
    }
  }
});

test('exploration accepts only a replayable unsigned seed and preserves it through browser dispatch', () => {
  for (const seed of ['0', '-1', '1.5', '4294967296', 'random']) {
    assert.throws(() => resolveE2e(['--preset', 'explore', '--seed', seed]), /seed/);
  }
  const selection = resolveE2e(['--preset', 'explore', '--seed', '42']);
  assert.equal(selection.env.GG_BROWSER_SEED, '42');
  assert.equal(resolveBrowser(['e2e', '--preset', 'explore', '--seed', '42'])[0].env.GG_BROWSER_SEED, '42');
  assert.throws(() => resolveE2e(['--preset', 'smoke', '--seed', '42']), /seed/);
});

test('qualified reports reject missing, skipped, failed, stale and retried scenarios', async () => {
  const { assertQualifiedReport } = await import('./test-e2e.js');
  // The passkey preset needs the server-rejection case and the three account-step journeys.
  const passkeyCase = () => ({ projectName: 'passkey-mock', results: [{ status: 'passed', retry: 0 }] });
  const passed = {
    stats: { startTime: '2026-10-05T00:00:00Z', expected: 4, skipped: 0, unexpected: 0, flaky: 0 },
    errors: [], suites: [{ specs: [{ tests: Array.from({ length: 4 }, passkeyCase) }] }],
  };
  assert.doesNotThrow(() => assertQualifiedReport(passed, 'passkey', 0));
  for (const patch of [{ expected: 0 }, { skipped: 1 }, { unexpected: 1 }, { flaky: 1 }]) {
    assert.throws(() => assertQualifiedReport({ ...passed, stats: { ...passed.stats, ...patch } }, 'passkey', 0), /incomplete/);
  }
  assert.throws(() => assertQualifiedReport({ ...passed, suites: [] }, 'passkey', 0), /incomplete/);
  assert.throws(() => assertQualifiedReport(passed, 'passkey', Date.parse('2026-10-06')), /stale/);
  assert.throws(() => assertQualifiedReport(passed, 'explore', 0), /incomplete/);
  const retried = structuredClone(passed);
  retried.suites[0].specs[0].tests[0].results[0].retry = 1;
  assert.throws(() => assertQualifiedReport(retried, 'passkey', 0), /incomplete/);
});

test('a check script reached through a symlinked path still runs its main', (t) => {
  const linkDir = mkdtempSync(path.join(tmpdir(), 'entry-guard-'));
  t.after(() => rmSync(linkDir, { recursive: true, force: true }));
  const linkedRoot = path.join(linkDir, 'repo');
  symlinkSync(REPO_ROOT, linkedRoot, 'dir');
  const script = path.join(linkedRoot, 'scripts/contracts/check-solidity-test-names.mjs');
  const result = spawnSync(process.execPath, [script], { cwd: REPO_ROOT, encoding: 'utf8' });
  // Every outcome of the check prints this prefix; a guard that misses prints nothing.
  assert.match(`${result.stdout}${result.stderr}`, /^check-solidity-test-names: /m);
});

test('the Bash floor hook still blocks bun test when reached through a symlink', (t) => {
  const linkDir = mkdtempSync(path.join(tmpdir(), 'entry-guard-hook-'));
  t.after(() => rmSync(linkDir, { recursive: true, force: true }));
  const linkedHook = path.join(linkDir, 'command-policy.mjs');
  symlinkSync(path.join(REPO_ROOT, 'scripts/harness/command-policy.mjs'), linkedHook);
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'bun test' } });
  const result = spawnSync(process.execPath, [linkedHook, 'claude'], { cwd: REPO_ROOT, input, encoding: 'utf8' });
  assert.equal(result.status, 2, result.stderr);
});

test('importing a check script whose argv[1] names no file neither throws nor runs it', () => {
  const script = path.join(REPO_ROOT, 'scripts/contracts/check-solidity-test-names.mjs');
  const importScript = `await import(${JSON.stringify(pathToFileURL(script).href)});`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', importScript, 'no-such-file'], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
});
