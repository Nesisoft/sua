import type {
  AddTeacherReferenceRequest,
  AddTeacherSubjectRequest,
  TeacherProfileDto,
  TeacherVerificationStatusDto,
  UpdateTeacherProfileRequest,
} from '@sua/shared';

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  userId: string;
  role: string;
}

export interface TeacherRegistration {
  fullName?: string;
  acceptTerms: boolean;
  acceptPrivacy: boolean;
}

export interface CatalogSubject {
  id: string;
  name: string;
  levelId: number;
  isActive: boolean;
}

export interface SignedUpload {
  url: string;
  key: string;
  expiresIn: number;
}

interface VerifyOtpResponse {
  accessToken: string;
  refreshToken: string;
  user: { id: string; role: string };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Fully-typed Sua client for the teacher mobile app. */
export class SuaApi {
  private token?: string;

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch.bind(globalThis),
  ) {}

  setToken(token?: string): void {
    this.token = token;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.token) headers.authorization = `Bearer ${this.token}`;

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new ApiError(res.status, await extractError(res));
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  // --- auth ---
  requestOtp(phoneE164: string): Promise<unknown> {
    return this.request('POST', '/auth/otp/request', { phoneE164 });
  }

  async verifyOtp(
    phoneE164: string,
    code: string,
    registration?: TeacherRegistration,
  ): Promise<AuthSession> {
    const res = await this.request<VerifyOtpResponse>('POST', '/auth/otp/verify', {
      phoneE164,
      code,
      role: 'teacher',
      ...registration,
    });
    const session: AuthSession = {
      accessToken: res.accessToken,
      refreshToken: res.refreshToken,
      userId: res.user.id,
      role: res.user.role,
    };
    this.setToken(session.accessToken);
    return session;
  }

  // --- catalog ---
  listSubjects(): Promise<CatalogSubject[]> {
    return this.request('GET', '/catalog/subjects');
  }

  // --- teacher onboarding ---
  getProfile(): Promise<TeacherProfileDto> {
    return this.request('GET', '/teachers/me');
  }

  getStatus(): Promise<TeacherVerificationStatusDto> {
    return this.request('GET', '/teachers/me/status');
  }

  updateProfile(body: UpdateTeacherProfileRequest): Promise<TeacherProfileDto> {
    return this.request('PUT', '/teachers/me/profile', body);
  }

  addSubject(body: AddTeacherSubjectRequest): Promise<TeacherProfileDto> {
    return this.request('POST', '/teachers/me/subjects', body);
  }

  setGhanaCard(number: string): Promise<{ hasGhanaCard: true }> {
    return this.request('PUT', '/teachers/me/ghana-card', { number });
  }

  createUpload(contentType: string): Promise<SignedUpload> {
    return this.request('POST', '/storage/uploads', { contentType });
  }

  addDocument(docType: string, fileKey: string): Promise<unknown> {
    return this.request('POST', '/teachers/me/documents', { docType, fileKey });
  }

  addReference(body: AddTeacherReferenceRequest): Promise<TeacherProfileDto> {
    return this.request('POST', '/teachers/me/references', body);
  }

  signSafetyDeclaration(policyVersion: string): Promise<{ signed: true; policyVersion: string }> {
    return this.request('POST', '/teachers/me/safety-declaration', { policyVersion });
  }

  submit(): Promise<TeacherVerificationStatusDto> {
    return this.request('POST', '/teachers/me/submit');
  }
}

async function extractError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) return body.message.join(', ');
    if (body.message) return body.message;
  } catch {
    // non-JSON body
  }
  return `Request failed (${res.status})`;
}
