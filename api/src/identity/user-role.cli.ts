import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { PublicRegistrationRole } from '@sua/shared';
import { AppModule } from '../app.module';
import { GHANA_E164 } from './dto/request-otp.dto';
import { UsersService } from './users/users.service';

/**
 * Move a parent↔teacher account to the other role, KEEPING the same user id.
 *
 * Sua ships as two apps over one account table, and registration 409s on a role
 * conflict — so someone who signed up in the wrong app had exactly one escape:
 * delete the account. That is undocumented and destructive (a tutor
 * mid-verification loses every KYC upload and referee), and ops had no tool at
 * all, so a support call ended in hand-written SQL.
 *
 * Refuses once the account has ANY footprint under its current role — see
 * `UsersService.changeRole`. It fixes a wrong-app signup, not a career change.
 *
 *   pnpm --filter @sua/api user:role --find 0553140807
 *   pnpm --filter @sua/api user:role --phone +233553140807 --to teacher
 *   pnpm --filter @sua/api user:role --id <uuid> --to parent
 */
interface CliArgs {
  phone?: string;
  id?: string;
  to?: string;
  find?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--phone') args.phone = argv[++i];
    else if (arg === '--id') args.id = argv[++i];
    else if (arg === '--to') args.to = argv[++i];
    else if (arg === '--find') args.find = argv[++i];
  }
  return args;
}

const USAGE = [
  'user:role — move a parent/teacher account to the other role, keeping the same user id.',
  '',
  '  --find <phone fragment>        list matching parent/teacher accounts',
  '  --phone <+233…> --to <role>    move the account on that number',
  '  --id <uuid> --to <role>        move the account with that id',
  '',
  'Refuses once the account has been used under its current role. Staff roles are',
  'provisioned by admin:create.',
].join('\n');

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    console.log(USAGE);
    return;
  }
  const args = parseArgs(argv);

  if (!args.find) {
    if (args.to !== 'parent' && args.to !== 'teacher') {
      throw new Error('--to must be parent or teacher (staff roles use admin:create)');
    }
    if (!args.phone && !args.id) {
      throw new Error('Identify the account with --phone <number> or --id <uuid>');
    }
    if (args.phone && !GHANA_E164.test(args.phone)) {
      throw new Error('--phone must be in E.164 format, e.g. --phone +233553140807');
    }
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const users = app.get(UsersService);

    if (args.find) {
      const found = await users.findPublicUsers(args.find);
      if (!found.length) {
        console.log(`No parent or teacher account matches "${args.find}".`);
        return;
      }
      for (const u of found) {
        console.log(`${u.role.padEnd(8)} ${u.phoneE164 ?? '(no phone)'}  ${u.id}  ${u.fullName ?? ''}`);
      }
      return;
    }

    const { user, previousRole, unchanged } = await users.changeRole(
      { phoneE164: args.phone, userId: args.id },
      args.to as PublicRegistrationRole,
    );
    if (unchanged) {
      console.log(`${user.id} is already a ${user.role} — nothing to do.`);
      return;
    }
    console.log(
      `Moved ${user.id} (${user.phoneE164 ?? 'no phone'}) from ${previousRole} to ${user.role}. ` +
        `They should sign in with the Sua ${user.role === 'teacher' ? 'Tutor' : 'Parent'} app.`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(`user:role failed: ${(err as Error).message}`);
  process.exit(1);
});
