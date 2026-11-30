import { config } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.ts';
import {
  assertDemoResetEnvironment,
  DemoResetError,
  parseDemoResetArgs,
  resetDemoUser,
  type DemoResetSummary,
} from './reset.ts';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
config({ path: resolve(packageRoot, '.env'), quiet: true });

function printSummary(summary: DemoResetSummary): void {
  process.stdout.write([
    `User: ${summary.user}`,
    `Role: ${summary.role ?? 'UNASSIGNED'}`,
    `Account status: ${summary.accountStatus ?? 'UNASSIGNED'}`,
    `Applications: ${summary.applications}`,
    `Payments: ${summary.payments}`,
    `Memberships: ${summary.memberships}`,
    `Eligibility answers: ${summary.eligibilityAnswers}`,
    `Application documents: ${summary.applicationDocuments}`,
    `Application reviews: ${summary.applicationReviews}`,
    `Information requests: ${summary.informationRequests}`,
    `Renewal applications: ${summary.renewalApplications}`,
    `Workflow notifications: ${summary.workflowNotifications}`,
  ].join('\n') + '\n');
}

let client: PrismaClient | undefined;
try {
  assertDemoResetEnvironment(process.env);
  const options = parseDemoResetArgs(process.argv.slice(2));
  const databaseUrl = process.env.DIRECT_URL;
  if (!databaseUrl) throw new DemoResetError('DIRECT_URL is required.');
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    throw new DemoResetError('DIRECT_URL must be a valid PostgreSQL URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(parsedUrl.protocol)) {
    throw new DemoResetError('DIRECT_URL must be a valid PostgreSQL URL.');
  }
  client = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }), errorFormat: 'minimal' });
  const summary = await resetDemoUser(client, {
    ...options,
    allowPrivilegedReset: process.env.ALLOW_DEMO_PRIVILEGED_RESET === 'true',
    beforeMutation: printSummary,
  });
  process.stdout.write(options.dryRun ? 'Dry run complete. No records were changed.\n' :
    `Reset complete. Resulting role: ${summary.resultingRole}; account status: ${summary.resultingAccountStatus}.\n`);
} catch (error) {
  const message = error instanceof DemoResetError ? error.message : 'Demo reset failed safely.';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
} finally {
  await client?.$disconnect();
}
