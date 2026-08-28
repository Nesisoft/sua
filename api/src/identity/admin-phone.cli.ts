import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { GHANA_E164 } from './dto/request-otp.dto';
import { UsersService } from './users/users.service';

/**
 * Move an existing staff account to a new phone number, KEEPING the same user id.
 *
 * `admin:create` looks a user up by phone, so running it with a new number
 * provisions a SECOND admin — splitting one operator's review history,
 * confirmed contracts and safeguarding assignments across two ids. Use this
 * when the person is the same and only their number changed.
 *
 *   pnpm --filter @sua/api admin:phone -- --list
 *   pnpm --filter @sua/api admin:phone -- --from +233241234567 --to +233553140807
 *   pnpm --filter @sua/api admin:phone -- --id <uuid> --to +233553140807
 */
interface CliArgs {
  from?: string;
  id?: string;
  to?: string;
  list: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { list: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--from') args.from = argv[++i];
    else if (arg === '--id') args.id = argv[++i];
    else if (arg === '--to') args.to = argv[++i];
    else if (arg === '--list') args.list = true;
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (!args.list) {
    if (!args.to || !GHANA_E164.test(args.to)) {
      throw new Error('A valid --to in E.164 format is required, e.g. --to +233553140807');
    }
    if (!args.from && !args.id) {
      throw new Error('Identify the account to move with --from <current phone> or --id <uuid>');
    }
    if (args.from && !GHANA_E164.test(args.from)) {
      throw new Error('--from must be in E.164 format, e.g. --from +233241234567');
    }
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const users = app.get(UsersService);

    if (args.list) {
      const staff = await users.listStaff();
      if (!staff.length) {
        console.log('No admin accounts exist yet — create one with admin:create.');
        return;
      }
      for (const s of staff) {
        console.log(`${s.role.padEnd(11)} ${s.phoneE164 ?? '(no phone)'}  ${s.id}  ${s.fullName ?? ''}`);
      }
      return;
    }

    const { user, previousPhone, unchanged } = await users.changeStaffPhone(
      { phoneE164: args.from, userId: args.id },
      args.to as string,
    );
    if (unchanged) {
      console.log(`${user.id} is already on ${user.phoneE164} — nothing to do.`);
      return;
    }
    console.log(
      `Moved ${user.role} ${user.id} from ${previousPhone ?? '(no phone)'} to ${user.phoneE164}. ` +
        'Sign in with phone OTP on the new number.',
    );
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(`admin:phone failed: ${(err as Error).message}`);
  process.exit(1);
});
