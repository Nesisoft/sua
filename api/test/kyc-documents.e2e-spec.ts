import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { UPLOAD_MAX_BYTES } from '@sua/shared';
import { AuditLog, TeacherDocument, User } from '../src/database/entities';
import { UsersService } from '../src/identity/users/users.service';
import { DOCUMENT_RESPONSE_CSP } from '../src/teachers/document-files.controller';
import { DocumentFilesService } from '../src/teachers/document-files.service';
import { resetAndMigrate } from './utils/reset-db';
import { fakeS3, startFakeS3, stopFakeS3 } from './utils/fake-s3';
import { createTestApp, RecordingOtpSender } from './utils/test-app';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const BUCKET = 'sua-kyc-test';

/**
 * Verification documents are encrypted by the API before they reach storage.
 *
 * The assertions that matter read STORAGE ITSELF (the fake S3's object map),
 * because the property being promised is about what sits in the bucket: a
 * response from the API saying "stored" proves nothing about what was stored.
 */
describe('KYC documents are encrypted at rest', () => {
  let app: INestApplication;
  let otpSender: RecordingOtpSender;
  let http: ReturnType<typeof request>;
  let ds: DataSource;
  let files: DocumentFilesService;

  let tutorToken: string;
  let tutorId: string;
  let parentToken: string;
  let adminToken: string;
  let adminId: string;

  // Distinctive enough that finding it anywhere in a stored object means plaintext leaked.
  const ID_CARD = Buffer.from('GHA-CARD-PLAINTEXT-MARKER front of a national ID card');

  beforeAll(async () => {
    await resetAndMigrate();
    await startFakeS3();
    const ctx = await createTestApp();
    app = ctx.app;
    otpSender = ctx.otpSender;
    http = request(app.getHttpServer());
    ds = app.get(DataSource);
    files = app.get(DocumentFilesService);

    const tutor = await register('+233265552001', 'teacher', 'Ama Tutor');
    tutorToken = tutor.token;
    tutorId = tutor.userId;
    parentToken = (await register('+233265552002', 'parent', 'Esi Parent')).token;

    await app.get(UsersService).provisionStaff('+233265552009', 'admin', 'Ops Admin');
    const admin = await loginExisting('+233265552009');
    adminToken = admin.accessToken;
    adminId = admin.user.id;
  });

  afterAll(async () => {
    await app.close();
    await stopFakeS3();
  });

  async function register(phone: string, role: 'teacher' | 'parent', fullName: string) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http
      .post('/auth/otp/verify')
      .send({ phoneE164: phone, code, role, fullName, acceptTerms: true, acceptPrivacy: true })
      .expect(200);
    return { token: res.body.accessToken as string, userId: res.body.user.id as string };
  }

  async function loginExisting(phone: string) {
    await http.post('/auth/otp/request').send({ phoneE164: phone }).expect(202);
    const code = otpSender.lastCodeFor(phone);
    const res = await http.post('/auth/otp/verify').send({ phoneE164: phone, code }).expect(200);
    return res.body;
  }

  function upload(docType: string, bytes: Buffer, type = 'image/jpeg', token = tutorToken) {
    return http
      .post(`/teachers/me/documents/${docType}`)
      .set(auth(token))
      .set('content-type', type)
      .send(bytes);
  }

  /** Every object stored for this tutor, as `{ key, body, contentType }`. */
  function storedFor(userId: string) {
    return [...fakeS3().objects.entries()]
      .filter(([id]) => id.includes(`/${userId}/`))
      .map(([id, obj]) => ({ key: id.slice(BUCKET.length + 1), ...obj }));
  }

  async function adminLinks(): Promise<Map<string, string>> {
    const detail = await http
      .get(`/admin/verifications/${tutorId}`)
      .set(auth(adminToken))
      .expect(200);
    return new Map(
      (detail.body.documents as Array<{ docType: string; downloadUrl?: string }>).map((d) => [
        d.docType,
        d.downloadUrl ?? '',
      ]),
    );
  }

  /** The path and query of an absolute link, for supertest. */
  const pathOf = (url: string) => {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  };

  it('stores only ciphertext, under kyc/, and never the original bytes', async () => {
    const res = await upload('ghana_card_front', ID_CARD).expect(201);
    expect(res.body).toMatchObject({ docType: 'ghana_card_front', status: 'pending' });

    const stored = storedFor(tutorId);
    expect(stored).toHaveLength(1);
    expect(stored[0].key.startsWith(`kyc/${tutorId}/`)).toBe(true);
    expect(stored[0].body.subarray(0, 5).toString('ascii')).toBe('SUAF1');
    expect(stored[0].body.includes(ID_CARD)).toBe(false);
    expect(stored[0].body.includes(Buffer.from('GHA-CARD'))).toBe(false);
    // The type the tutor sent travels inside the encryption, not on the object.
    expect(stored[0].contentType).toBe('application/octet-stream');
    expect(stored[0].body.includes(Buffer.from('image/jpeg'))).toBe(false);

    const row = await ds.getRepository(TeacherDocument).findOneByOrFail({ id: res.body.id });
    expect(row.fileUrl).toBe(stored[0].key);
  });

  it('gives an admin a link that returns the original file, and records who opened it', async () => {
    const link = (await adminLinks()).get('ghana_card_front')!;
    expect(link).toMatch(new RegExp(`/kyc-files/[0-9a-f-]{36}\\?e=\\d+&v=${adminId}&s=`));

    // No Authorization header: a new browser tab cannot send one.
    const res = await http.get(pathOf(link)).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(Buffer.compare(res.body as Buffer, ID_CARD)).toBe(0);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toBe(DOCUMENT_RESPONSE_CSP);
    expect(res.headers['content-disposition']).toBe('inline; filename="ghana_card_front.jpg"');

    const views = await ds
      .getRepository(AuditLog)
      .find({ where: { action: 'teacher.document_viewed', actorId: adminId } });
    expect(views).toHaveLength(1);
    expect(views[0].changes).toEqual({ teacherId: tutorId, docType: 'ghana_card_front' });
  });

  it('refuses a link that was altered, made for another document, expired or held by a non-admin', async () => {
    const link = new URL((await adminLinks()).get('ghana_card_front')!);
    const docId = link.pathname.split('/').pop()!;

    const tampered = new URL(link);
    tampered.searchParams.set('s', `${link.searchParams.get('s')!.slice(0, -2)}AA`);
    await http.get(pathOf(tampered.toString())).expect(403);

    // The signature names the document, so it cannot be moved to another one.
    const back = await upload('ghana_card_back', Buffer.from('back of card')).expect(201);
    const moved = new URL(link);
    moved.pathname = `/kyc-files/${back.body.id}`;
    await http.get(pathOf(moved.toString())).expect(403);

    // Nor can its expiry be pushed back, because the expiry is signed too.
    const extended = new URL(link);
    extended.searchParams.set('e', String(Number(link.searchParams.get('e')) + 3600));
    await http.get(pathOf(extended.toString())).expect(403);

    const expired = files.viewUrl('http://x', docId, adminId, new Date(Date.now() - 3600_000));
    const gone = await http.get(pathOf(expired)).expect(410);
    expect(gone.body.message).toMatch(/expired/);

    // A correctly signed link made out to someone who is not staff opens nothing.
    const forTutor = files.viewUrl('http://x', docId, tutorId);
    await http.get(pathOf(forTutor)).expect(403);

    // And an admin suspended after the link was made cannot use it.
    const fresh = files.viewUrl('http://x', docId, adminId);
    await ds.getRepository(User).update({ id: adminId }, { status: 'suspended' });
    try {
      await http.get(pathOf(fresh)).expect(403);
    } finally {
      await ds.getRepository(User).update({ id: adminId }, { status: 'active' });
    }

    await http.get(`/kyc-files/${docId}`).expect(403);
  });

  it('a file moved to another key in storage no longer opens', async () => {
    // The storage key is bound into the encryption, so someone with write access
    // to the bucket cannot put one tutor's ID card under another's record.
    const rows = await ds.getRepository(TeacherDocument).find({ where: { teacherId: tutorId } });
    const front = rows.find((r) => r.docType === 'ghana_card_front')!;
    const back = rows.find((r) => r.docType === 'ghana_card_back')!;
    const objects = fakeS3().objects;
    const original = objects.get(`${BUCKET}/${back.fileUrl}`)!;
    objects.set(`${BUCKET}/${back.fileUrl}`, objects.get(`${BUCKET}/${front.fileUrl}`)!);
    try {
      await expect(files.read(back.fileUrl)).rejects.toThrow();
    } finally {
      objects.set(`${BUCKET}/${back.fileUrl}`, original);
    }
    await expect(files.read(back.fileUrl)).resolves.toMatchObject({ contentType: 'image/jpeg' });
  });

  it('replacing a pending document deletes the file it replaced', async () => {
    const before = storedFor(tutorId).map((o) => o.key);
    const res = await upload('ghana_card_front', Buffer.from('a clearer photo')).expect(201);
    const after = storedFor(tutorId).map((o) => o.key);

    const row = await ds.getRepository(TeacherDocument).findOneByOrFail({ id: res.body.id });
    expect(after).toContain(row.fileUrl);
    expect(after).toHaveLength(before.length);
    // Exactly one key changed: the old front is gone, not left behind.
    expect(before.filter((k) => !after.includes(k))).toHaveLength(1);
  });

  it('refuses markup, JSON, an unknown document type, an oversized file and a parent — storing nothing', async () => {
    const count = () => storedFor(tutorId).length;
    const start = count();

    await upload('ghana_card_front', Buffer.from('<script>alert(1)</script>'), 'text/html').expect(400);
    await upload('ghana_card_front', Buffer.from('<svg/>'), 'image/svg+xml').expect(400);
    await http
      .post('/teachers/me/documents/ghana_card_front')
      .set(auth(tutorToken))
      .send({ fileKey: 'uploads/x/y' })
      .expect(400);
    await upload('passport', Buffer.from('x')).expect(400);
    await upload('ghana_card_front', Buffer.alloc(0)).expect(400);
    const big = await upload('academic_certificate', Buffer.alloc(UPLOAD_MAX_BYTES + 1), 'application/pdf');
    expect(big.status).toBe(413);
    await upload('ghana_card_front', Buffer.from('x'), 'image/jpeg', parentToken).expect(403);

    expect(count()).toBe(start);
  });

  it('accepts a type with parameters or odd casing, as phones send them', async () => {
    const res = await upload('academic_certificate', Buffer.from('%PDF-1.4 cert'), 'Application/PDF; charset=binary').expect(201);
    const link = (await adminLinks()).get('academic_certificate')!;
    const got = await http.get(pathOf(link)).expect(200);
    expect(got.headers['content-type']).toBe('application/pdf');
    expect(got.headers['content-disposition']).toBe('inline; filename="academic_certificate.pdf"');
    expect(res.body.docType).toBe('academic_certificate');
  });

  it('refuses the old upload-then-register route, which stored files unencrypted', async () => {
    const res = await http
      .post('/teachers/me/documents')
      .set(auth(tutorToken))
      .send({ docType: 'ges_licence', fileKey: `uploads/${tutorId}/anything` })
      .expect(410);
    expect(res.body.message).toMatch(/update the Sua Tutor app/);
  });

  it('still opens a document stored before encryption, trusting its type only if Sua accepts it', async () => {
    const legacyKey = `uploads/${tutorId}/legacy-licence`;
    fakeS3().objects.set(`${BUCKET}/${legacyKey}`, {
      body: Buffer.from('<html>old</html>'),
      contentType: 'text/html',
    });
    await ds.getRepository(TeacherDocument).save(
      ds.getRepository(TeacherDocument).create({
        teacherId: tutorId,
        docType: 'ges_licence',
        fileUrl: legacyKey,
      }),
    );
    const link = (await adminLinks()).get('ges_licence')!;
    const res = await http.get(pathOf(link)).expect(200);
    // Never served as a page: an unaccepted stored type goes out as a download type.
    expect(res.headers['content-type']).toBe('application/octet-stream');
  });

  it('encrypts documents stored before encryption, leaving nothing in plaintext (kyc:encrypt)', async () => {
    const repo = ds.getRepository(TeacherDocument);
    const legacy = await repo.findOneByOrFail({ teacherId: tutorId, docType: 'ges_licence' });
    const legacyKey = legacy.fileUrl;
    expect(legacyKey.startsWith('uploads/')).toBe(true);
    // A row whose file was never actually uploaded.
    const ghost = await repo.save(
      repo.create({ teacherId: tutorId, docType: 'ges_licence', fileUrl: `uploads/${tutorId}/never-uploaded` }),
    );

    const objectsBefore = new Map(fakeS3().objects);
    const dry = await files.encryptStored(false);
    expect(dry).toEqual({ applied: false, found: 2, encrypted: [], missing: [], skipped: [] });
    expect(new Map(fakeS3().objects)).toEqual(objectsBefore);

    const run = await files.encryptStored(true);
    expect(run.encrypted).toEqual([legacy.id]);
    expect(run.missing).toEqual([ghost.id]);

    const moved = await repo.findOneByOrFail({ id: legacy.id });
    expect(moved.fileUrl.startsWith(`kyc/${tutorId}/`)).toBe(true);
    expect(fakeS3().objects.has(`${BUCKET}/${legacyKey}`)).toBe(false);
    const stored = fakeS3().objects.get(`${BUCKET}/${moved.fileUrl}`)!;
    expect(stored.body.includes(Buffer.from('<html>'))).toBe(false);
    // Still opens, as the same bytes, and still never as a page.
    const opened = await files.read(moved.fileUrl);
    expect(opened.bytes.toString()).toBe('<html>old</html>');
    expect(opened.contentType).toBe('application/octet-stream');

    // Running it again finds only the row with no file behind it.
    expect((await files.encryptStored(false)).found).toBe(1);
    await repo.delete({ id: ghost.id });
  });

  it('is erased with the account', async () => {
    await http.post(`/admin/compliance/users/${tutorId}/erase`).set(auth(adminToken)).expect(200);
    expect(storedFor(tutorId)).toHaveLength(0);
  });
});
