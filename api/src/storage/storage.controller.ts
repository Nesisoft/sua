import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateUploadDto } from './dto/create-upload.dto';
import { StorageService, type SignedUpload } from './storage.service';
import { UploadQuotaService } from './upload-quota.service';

/**
 * Tutors only. Every file Sua takes is a tutor's, and no parent or staff screen
 * uploads anything. Upload links are for the profile photo; verification
 * documents go to the API itself so they can be encrypted first (see
 * `POST /teachers/me/documents/:docType`). Leaving
 * the route open to any signed-in account let a parent who registered a minute
 * ago mint upload links with nothing they could ever be used for, at Sua's
 * storage expense.
 */
@Controller('storage')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('teacher')
export class StorageController {
  constructor(
    private readonly storage: StorageService,
    private readonly quota: UploadQuotaService,
  ) {}

  /**
   * Mint a short-lived presigned PUT URL, namespaced to the current user.
   *
   * The response carries back the `contentType` and `sizeBytes` that were
   * signed — the PUT must carry exactly that type and that many bytes.
   */
  @Post('uploads')
  @HttpCode(HttpStatus.CREATED)
  async createUpload(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateUploadDto,
  ): Promise<SignedUpload> {
    const key = `uploads/${user.userId}/${randomUUID()}`;
    // Sign first, count second: a request refused for its size or type is not
    // a link, and must not use up the tutor's allowance.
    const signed = await this.storage.getSignedUploadUrl(key, dto.contentType, dto.sizeBytes);
    await this.quota.consume(user.userId);
    return signed;
  }
}
