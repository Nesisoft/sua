import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ParentProfile, TeacherProfile, User } from '../src/database/entities';
import { ParentsService } from '../src/parents/parents.service';
import { TeachersService } from '../src/teachers/teachers.service';
import { resetAndMigrate } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

/**
 * A brand-new account's very first app launch.
 *
 * `ensureProfile` used to be find-then-save, and both apps fire several
 * `/teachers/*` or `/parents/*` queries in parallel on load. For a user with no
 * profile row yet — the one moment this path actually inserts — every one of
 * those requests saw null and every one of them inserted: one won and the rest
 * 500'd with `duplicate key value violates unique constraint`. Observed live in
 * the dev API log. It self-heals on the next load, which is exactly why nobody
 * noticed a 500 on first launch.
 *
 * Driven at the service level rather than over HTTP: supertest's requests do not
 * reliably overlap inside the window that matters, so an HTTP test passed while
 * the defect was fully present.
 *
 * The decisive cases force the interleaving instead of racing for it. Wall-clock
 * concurrency is not a reliable detector — with the fix reverted, the parent race
 * failed and the tutor one happened to serialise and pass, so a timing-based test
 * would have let the regression through on the very path it was written for.
 * What the race actually PRODUCES is "insert while a row already exists", so the
 * tests produce that directly by making the lookup miss a row that is really
 * there.
 */
describe('first launch creates exactly one profile row', () => {
  let app: INestApplication;
  let ds: DataSource;

  beforeAll(async () => {
    await resetAndMigrate();
    const ctx = await createTestApp();
    app = ctx.app;
    ds = app.get(DataSource);
  });
  afterAll(async () => {
    await app?.close();
  });

  const newUser = (role: 'parent' | 'teacher', phone: string) =>
    ds.getRepository(User).save(
      ds.getRepository(User).create({
        role,
        phoneE164: phone,
        fullName: 'Brand New',
        status: 'active',
        phoneVerifiedAt: new Date(),
      }),
    );

  /**
   * Make `findOne` miss once, exactly as the losing caller in a race does: it
   * looked before the winner's insert landed. Deterministic — no timing.
   */
  const blindOnce = (repo: { findOne: (...args: never[]) => unknown }) => {
    const real = repo.findOne.bind(repo);
    let first = true;
    repo.findOne = ((...args: never[]) => {
      if (first) {
        first = false;
        return Promise.resolve(null);
      }
      return real(...args);
    }) as typeof repo.findOne;
    return () => {
      repo.findOne = real as typeof repo.findOne;
    };
  };

  it('returns the existing row when its lookup missed one that is already there', async () => {
    // This IS the race, without depending on timing: the losing caller looked
    // before the winner's insert landed, so it proceeds to insert over a row
    // that now exists. Before the fix that threw `duplicate key value violates
    // unique constraint "teacher_profiles_pkey"` — a 500 on first launch.
    const user = await newUser('teacher', '+233299000004');
    const svc = app.get(TeachersService);
    const winner = await svc.ensureProfile(user.id);
    winner.bio = 'Written by the winner';
    await ds.getRepository(TeacherProfile).save(winner);

    const restore = blindOnce(ds.getRepository(TeacherProfile) as never);
    try {
      const loser = await svc.ensureProfile(user.id);
      // It must hand back the row that exists, not a fresh default one — the
      // insert is ignored, so the read-back is what the caller actually gets.
      expect(loser.bio).toBe('Written by the winner');
    } finally {
      restore();
    }
    expect(await ds.getRepository(TeacherProfile).count({ where: { userId: user.id } })).toBe(1);
  });

  it('returns the existing parent row when its lookup missed one', async () => {
    const user = await newUser('parent', '+233299000005');
    const svc = app.get(ParentsService);
    await svc.ensureProfile(user.id);

    const restore = blindOnce(ds.getRepository(ParentProfile) as never);
    try {
      const loser = await svc.ensureProfile(user.id);
      expect(loser.userId).toBe(user.id);
    } finally {
      restore();
    }
    expect(await ds.getRepository(ParentProfile).count({ where: { userId: user.id } })).toBe(1);
  });

  it('does not 500 when a tutor’s first screens load at once', async () => {
    const user = await newUser('teacher', '+233299000001');
    expect(await ds.getRepository(TeacherProfile).count({ where: { userId: user.id } })).toBe(0);

    const svc = app.get(TeachersService);
    const settled = await Promise.allSettled([
      svc.ensureProfile(user.id),
      svc.ensureProfile(user.id),
      svc.ensureProfile(user.id),
      svc.ensureProfile(user.id),
    ]);
    const rejected = settled.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(0);

    // Every caller gets the same row back, and there is only ever one.
    expect(await ds.getRepository(TeacherProfile).count({ where: { userId: user.id } })).toBe(1);
    for (const r of settled) {
      expect((r as PromiseFulfilledResult<TeacherProfile>).value.userId).toBe(user.id);
    }
    // The defaults still land — insert-or-ignore must not quietly drop them.
    const profile = await ds.getRepository(TeacherProfile).findOneOrFail({ where: { userId: user.id } });
    expect(profile.verificationStatus).toBe('registered');
    expect(profile.acceptingBookings).toBe(true);
    expect(profile.serviceRadiusKm).toBe(10);
  });

  it('does not 500 when a parent’s first screens load at once', async () => {
    const user = await newUser('parent', '+233299000002');
    const svc = app.get(ParentsService);
    const settled = await Promise.allSettled([
      svc.ensureProfile(user.id),
      svc.ensureProfile(user.id),
      svc.ensureProfile(user.id),
      svc.ensureProfile(user.id),
    ]);
    expect(settled.filter((r) => r.status === 'rejected')).toHaveLength(0);
    expect(await ds.getRepository(ParentProfile).count({ where: { userId: user.id } })).toBe(1);
  });

  it('is a no-op once the profile exists', async () => {
    const user = await newUser('teacher', '+233299000003');
    const svc = app.get(TeachersService);
    const first = await svc.ensureProfile(user.id);
    first.bio = 'Set after creation';
    await ds.getRepository(TeacherProfile).save(first);

    // A later call must return the EXISTING row, not overwrite it back to defaults.
    const again = await svc.ensureProfile(user.id);
    expect(again.bio).toBe('Set after creation');
    expect(await ds.getRepository(TeacherProfile).count({ where: { userId: user.id } })).toBe(1);
  });
});
