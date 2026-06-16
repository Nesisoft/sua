import type { UserRole, UserStatus } from '@sua/shared';

/** The authenticated principal attached to a request by the JWT strategy. */
export interface AuthUser {
  userId: string;
  role: UserRole;
  status: UserStatus;
}
