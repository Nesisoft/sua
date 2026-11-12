import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { DirectoryContractDto, DirectoryUserDto } from '@sua/shared';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminDirectoryService, parseRoles } from './admin-directory.service';

/**
 * Look people and arrangements up by name or phone, so the console never asks an
 * operator to type a UUID. Read-only; see AdminDirectoryService.
 */
@Controller('admin/directory')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminDirectoryController {
  constructor(private readonly directory: AdminDirectoryService) {}

  /** `role` narrows the search, comma-separated (e.g. `admin,super_admin`). */
  @Get('users')
  users(@Query('q') q?: string, @Query('role') role?: string): Promise<DirectoryUserDto[]> {
    return this.directory.searchUsers(q, parseRoles(role));
  }

  @Get('contracts')
  contracts(@Query('q') q?: string): Promise<DirectoryContractDto[]> {
    return this.directory.searchContracts(q);
  }
}
