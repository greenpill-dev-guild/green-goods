#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { isDirectRun, parseOptions, REPO_ROOT, runCommands } from '../lib/command-runner.mjs';

export function resolveTests(argv) {
  const options = parseOptions(argv, { flags: ['--cache', '--force', '--help', '-h'] });
  if (options['--force'] && !options['--cache']) throw new Error('--force requires --cache');
  if (options['--help'] || options['-h']) return { help: 'Usage: bun run test [--cache [--force]]\nDefault: uncached ordered package suite. --cache: existing Turbo full test scope.' };
  if (options['--cache']) return [{ command: 'node', args: ['./node_modules/.bin/turbo', 'run', 'test', ...(options['--force'] ? ['--force'] : []), '--concurrency=2'] }];
  return [
    { command: 'bun', args: ['--bun', 'x', 'vitest', 'run', '--dir', 'scripts/agents'] },
    { command: 'bun', args: ['run', '--cwd', 'packages/contracts', 'test'] },
    { command: 'bun', args: ['run', '--parallel', '--filter', '@green-goods/shared', '--filter', '@green-goods/docs', 'test'] },
    { command: 'bun', args: ['run', '--cwd', 'packages/indexer', 'test'] },
    { command: 'bun', args: ['run', '--parallel', '--filter', '@green-goods/app', '--filter', '@green-goods/hub', '--filter', '@green-goods/agent', 'test'] },
  ];
}
if (isDirectRun(import.meta.url)) {
  try {
    const plan = resolveTests(process.argv.slice(2));
    if (plan.help) console.log(plan.help);
    else {
      let env = process.env;
      const sharedHelper = new URL('../lib/dev-shared.js', import.meta.url);
      if (existsSync(path.join(REPO_ROOT, '.mise.toml')) && existsSync(sharedHelper)) {
        const { assertPinnedBun, withPinnedToolchainEnv } = await import(sharedHelper.href);
        env = withPinnedToolchainEnv({ cwd: REPO_ROOT, env: process.env });
        const requiresBun = plan.some((step) => step.command === 'bun');
        if (requiresBun) {
          const bunCheck = assertPinnedBun({ cwd: REPO_ROOT, env, required: true });
          if (!bunCheck.ok) {
            console.error(bunCheck.message);
            process.exitCode = 1;
          }
        }
      }
      if (!process.exitCode) process.exitCode = await runCommands(plan, { env });
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
