import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { GHANA_E164 } from './dto/request-otp.dto';
import { UsersService } from './users/users.service';

/**
 * Provision a Sua staff account (admin / super_admin) out-of-band — these roles
 * are deliberately NOT mintable via public OTP registration. The provisioned
 * user then signs in normally with phone OTP.
 *
 *   pnpm --filter @sua/api admin:create -- --phone +233241234567 --name "Ops Lead"
 *   pnpm --filter @sua/api admin:create -- --phone +233241234567 --super
 */
interface CliArgs {
  phone?: string;
  name?: string;
  super: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { super: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--phone') args.phone = argv[++i];
    else if (arg === '--name') args.name = argv[++i];
    else if (arg === '--super') args.super = true;
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (!args.phone || !GHANA_E164.test(args.phone)) {
    throw new Error('A valid --phone in E.164 format is required, e.g. --phone +233241234567');
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const users = app.get(UsersService);
    const role = args.super ? 'super_admin' : 'admin';
    const { user, created } = await users.provisionStaff(args.phone, role, args.name);
    console.log(
      `${created ? 'Created' : 'Updated'} ${role} ${user.id} (${user.phoneE164}). ` +
        'Sign in with phone OTP.',
    );
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(`admin:create failed: ${(err as Error).message}`);
  process.exit(1);
});
