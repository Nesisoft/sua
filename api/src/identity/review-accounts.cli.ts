import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { AppConfigService } from '../config/app-config.service';
import { reviewCodeIssue } from './review/review-code';
import { ReviewAccountsSeeder, ReviewSeedError } from './review/review-seed';

/**
 * Store-review demo accounts (decision 2026-12). Apple and Google test from
 * abroad and cannot receive Sua's SMS codes, so they sign in to these with the
 * fixed code in APP_REVIEW_CODE. The accounts are walled off from real users.
 *
 *   review:accounts --list
 *   review:accounts --tutor +233XXXXXXXXX --parent +233XXXXXXXXX   create or refresh
 *   review:accounts --remove +233XXXXXXXXX                         close (erase) one
 *
 * Use numbers Nesisoft owns and nobody has signed up with. On Render, in the API's
 * Shell: node api/dist/identity/review-accounts.cli.js --list
 */
interface CliArgs {
  list: boolean;
  tutor?: string;
  parent?: string;
  remove?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { list: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') args.list = true;
    else if (arg === '--tutor') args.tutor = argv[++i];
    else if (arg === '--parent') args.parent = argv[++i];
    else if (arg === '--remove') args.remove = argv[++i];
  }
  return args;
}

const USAGE = [
  'Usage:',
  '  review:accounts --list',
  '  review:accounts --tutor +233XXXXXXXXX --parent +233XXXXXXXXX',
  '  review:accounts --remove +233XXXXXXXXX',
].join('\n');

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.list && !args.tutor && !args.parent && !args.remove) {
    console.log(USAGE);
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const seeder = new ReviewAccountsSeeder(app);
    if (args.remove) {
      const user = await seeder.remove(args.remove);
      console.log(`Closed the demo ${user.role} ${user.id}. Run again with that number to create a fresh one.`);
    }
    if (args.tutor || args.parent) {
      for (const a of await seeder.seed({ tutorPhone: args.tutor, parentPhone: args.parent })) {
        console.log(`${a.created ? 'Created' : 'Refreshed'} the demo ${a.role} on ${a.phoneE164} (${a.userId}).`);
      }
    }
    if (args.list) {
      const rows = await seeder.list();
      if (rows.length === 0) console.log('No demo accounts.');
      for (const u of rows) {
        console.log(`${u.role.padEnd(8)} ${u.status.padEnd(12)} ${u.phoneE164 ?? ''}  ${u.fullName ?? ''}  ${u.id}`);
      }
    }
    // Say whether the accounts can actually be signed in to, without printing the code.
    const env = app.get(AppConfigService).env;
    const code = (env.APP_REVIEW_CODE ?? '').trim();
    const issue = reviewCodeIssue(code, env.OTP_LENGTH);
    console.log(
      !code
        ? 'APP_REVIEW_CODE is not set, so these accounts get a real SMS. Set it on the API to let reviewers sign in.'
        : issue
          ? `APP_REVIEW_CODE is set but ignored: ${issue}`
          : 'Reviewers sign in with the code in APP_REVIEW_CODE.',
    );
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof ReviewSeedError ? err.message : (err as Error).stack ?? String(err);
  console.error(`review:accounts failed: ${message}`);
  process.exit(1);
});
