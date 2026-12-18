import 'reflect-metadata';
import * as dotenv from 'dotenv';
import { AppConfigService } from '../../config/app-config.service';
import { googleMeetConfigIssue, parseEnv } from '../../config/env.schema';
import { GoogleMeetProvider } from './google-meet.provider';

/**
 * Prove the Google setup works before switching MEETING_ROOM_PROVIDER to google.
 *
 * Creates ONE real Google Meet room with the configured keys, prints its link,
 * then locks it straight away (a room cannot be deleted). Works while the
 * setting is still `tutor`, which is the point: nothing in the product changes.
 *
 *   pnpm --filter @sua/api meet:test
 *
 * In the production image (from /repo, in the service Shell):
 *
 *   node api/dist/contracts/meeting-rooms/meet-test.cli.js
 *
 * Add `--keep-open` to leave the room open for a manual test (open the link on a
 * phone with no Google account signed in, type a name, and check you get
 * straight in), then lock that room with `--lock spaces/<id>` as printed.
 */
async function main(): Promise<void> {
  dotenv.config();
  const args = process.argv.slice(2);
  const keepOpen = args.includes('--keep-open');
  const lockAt = args.indexOf('--lock');
  const toLock = lockAt === -1 ? undefined : args[lockAt + 1];
  const env = parseEnv(process.env);
  const issue = googleMeetConfigIssue({ ...env, MEETING_ROOM_PROVIDER: 'google' });
  if (issue) {
    console.error(`Not set up yet: ${issue}`);
    process.exitCode = 1;
    return;
  }
  const meet = new GoogleMeetProvider(new AppConfigService(env));
  if (toLock !== undefined) {
    await meet.setOpen(toLock, false);
    await meet.endCall(toLock).catch(() => undefined);
    console.log(`Locked ${toLock}.`);
    return;
  }
  console.log(`Creating a test room as ${env.GOOGLE_MEET_ORGANIZER.trim()} …`);
  const room = await meet.create();
  console.log(`Created ${room.space}: ${room.uri}`);
  if (keepOpen) {
    console.log(`Left OPEN. Test it now, then lock it: meet:test --lock ${room.space}`);
    return;
  }
  await meet.setOpen(room.space, false);
  await meet.endCall(room.space).catch(() => undefined);
  console.log('Locked it again. The Google setup works: you can set MEETING_ROOM_PROVIDER=google.');
}

main().catch((err: Error) => {
  // Google's own message says which step failed (delegation, the organizer, the API).
  console.error(`The test failed: ${err.message}`);
  process.exitCode = 1;
});
