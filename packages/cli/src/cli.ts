#!/usr/bin/env node
import { recoveryDetails } from './api.js';
import { runCommand } from './commands.js';

try {
  const { body, exitCode } = await runCommand(process.argv.slice(2));
  console.log(typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  process.exitCode = exitCode;
} catch (error) {
  const issue = error as Error & { code?: string; status?: number; details?: unknown };
  const details = recoveryDetails(issue.details);
  console.error(JSON.stringify({
    error: { code: issue.code ?? 'CLI_ERROR', message: issue.message ?? 'Command failed.', status: issue.status, details },
  }));
  process.exitCode = 1;
}
