import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CreateUploadDto } from './dto/create-upload.dto';
import { StorageService, type SignedUpload } from './storage.service';

@Controller('storage')
@UseGuards(JwtAuthGuard)
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  /**
   * Mint a short-lived presigned PUT URL, namespaced to the current user.
   *
   * The response carries back the `contentType` that was signed — the client
   * must send that exact string on the PUT, not the one it asked with.
   */
  @Post('uploads')
  @HttpCode(HttpStatus.CREATED)
  createUpload(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateUploadDto,
  ): Promise<SignedUpload> {
    const key = `uploads/${user.userId}/${randomUUID()}`;
    return this.storage.getSignedUploadUrl(key, dto.contentType);
  }
}
