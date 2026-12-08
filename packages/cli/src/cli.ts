#!/usr/bin/env node
import { runCommand } from './commands.js';

try {
  const { body, exitCode } = await runCommand(process.argv.slice(2));
  console.log(typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  process.exitCode = exitCode;
} catch (error) {
  const issue = error as Error & { code?: string; status?: number };
  console.error(JSON.stringify({
    error: { code: issue.code ?? 'CLI_ERROR', message: issue.message ?? 'Command failed.', ...(issue.status ? { status: issue.status } : {}) },
  }));
  process.exitCode = 1;
}
