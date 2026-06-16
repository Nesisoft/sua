import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@sua/shared';

export const ROLES_KEY = 'roles';

/** Restrict a route to one or more roles. Use with JwtAuthGuard + RolesGuard. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
