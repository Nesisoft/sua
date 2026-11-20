import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { DocumentFilesService } from './document-files.service';

/**
 * Encrypt the verification documents stored before Sua encrypted them.
 *
 * A dry run by default: it says how many there are and changes nothing. Add
 * `--apply` to encrypt them. Safe to run more than once — each run picks up only
 * documents still unencrypted.
 *
 *   pnpm --filter @sua/api kyc:encrypt              # dry run
 *   pnpm --filter @sua/api kyc:encrypt --apply
 *
 * In the production image (no source, no ts-node):
 *
 *   node api/dist/teachers/kyc-encrypt.cli.js [--apply]   (from /repo, in the service Shell)
 *
 * It needs the same `FIELD_ENCRYPTION_KEY` as the API: a file encrypted under a
 * different key can never be opened again.
 */
async function main(): Promise<void> {
  const apply = process.argv.slice(2).includes('--apply');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const report = await app.get(DocumentFilesService).encryptStored(apply);
    if (!apply) {
      console.log(`${report.found} document(s) stored unencrypted. Dry run: nothing changed.`);
      if (report.found > 0) console.log('Run again with --apply to encrypt them.');
      return;
    }
    console.log(`Encrypted ${report.encrypted.length} of ${report.found} document(s).`);
    if (report.missing.length) {
      console.log(`${report.missing.length} point at a file that is not in storage: ${report.missing.join(', ')}`);
    }
    if (report.skipped.length) {
      console.log(`${report.skipped.length} were replaced by the tutor while this ran: ${report.skipped.join(', ')}`);
    }
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
