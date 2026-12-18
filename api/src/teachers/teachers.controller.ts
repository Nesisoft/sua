import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Ip,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Redirect,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  DOCUMENT_TYPES,
  UPLOAD_CONTENT_TYPES,
  UPLOAD_MAX_BYTES,
  isUploadContentType,
  type DocumentType,
} from '@sua/shared';
import { readUploadBody } from '../common/read-upload-body';
import { requestOrigin } from '../common/request-origin';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../common/guards/optional-jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AddTeacherDocumentDto } from './dto/add-teacher-document.dto';
import { AddTeacherReferenceDto } from './dto/add-teacher-reference.dto';
import { AddTeacherSubjectDto } from './dto/add-teacher-subject.dto';
import { ListTeachersQueryDto } from './dto/list-teachers.query.dto';
import { SetAvailabilityDto } from './dto/set-availability.dto';
import { SetAvailabilityWindowsDto } from './dto/set-availability-windows.dto';
import { SetTeacherLevelsDto } from './dto/set-teacher-levels.dto';
import { SetGhanaCardDto } from './dto/set-ghana-card.dto';
import { SignSafetyDeclarationDto } from './dto/sign-safety-declaration.dto';
import { SetTeacherPhotoDto } from './dto/set-teacher-photo.dto';
import { UpdateTeacherProfileDto } from './dto/update-teacher-profile.dto';
import { TeacherPhotoService } from './teacher-photo.service';
import { TeachersService } from './teachers.service';

/** Teacher self-service onboarding (Gates 1 & 2). Authenticated teachers only. */
@Controller('teachers/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('teacher')
export class TeacherSelfController {
  constructor(
    private readonly teachers: TeachersService,
    private readonly photos: TeacherPhotoService,
  ) {}

  @Get()
  getProfile(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.teachers.getProfileDto(user.userId, requestOrigin(req));
  }

  /**
   * Send a profile photo for review.
   *
   * Takes the object KEY from `POST /storage/uploads`, never a URL — see
   * SetTeacherPhotoDto for what that replaced. The tutor's currently approved
   * photo is untouched and stays on show to families until this one is
   * approved, so changing a photo never leaves them blank while they wait.
   */
  @Put('photo')
  async setPhoto(@CurrentUser() user: AuthUser, @Body() dto: SetTeacherPhotoDto) {
    // Every other self-service route reaches the profile row through
    // ensureProfile; a tutor who has only ever opened the photo step would
    // otherwise get "Teacher profile not found" for a row we create on demand.
    await this.teachers.ensureProfile(user.userId);
    return this.photos.submit(user.userId, dto);
  }

  /** Withdraw the photo entirely — the live one and anything awaiting review. */
  @Delete('photo')
  async removePhoto(@CurrentUser() user: AuthUser) {
    await this.teachers.ensureProfile(user.userId);
    return this.photos.remove(user.userId);
  }

  @Get('status')
  getStatus(@CurrentUser() user: AuthUser) {
    return this.teachers.getVerificationStatus(user.userId);
  }

  @Put('profile')
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateTeacherProfileDto) {
    return this.teachers.updateProfile(user.userId, dto);
  }

  @Put('availability')
  setAvailability(@CurrentUser() user: AuthUser, @Body() dto: SetAvailabilityDto) {
    return this.teachers.setAvailability(user.userId, dto.acceptingBookings);
  }

  @Get('availability/windows')
  getAvailabilityWindows(@CurrentUser() user: AuthUser) {
    return this.teachers.getAvailabilityWindows(user.userId);
  }

  @Put('availability/windows')
  setAvailabilityWindows(@CurrentUser() user: AuthUser, @Body() dto: SetAvailabilityWindowsDto) {
    return this.teachers.setAvailabilityWindows(user.userId, dto);
  }

  @Get('levels')
  getLevels(@CurrentUser() user: AuthUser) {
    return this.teachers.getLevels(user.userId);
  }

  @Put('levels')
  setLevels(@CurrentUser() user: AuthUser, @Body() dto: SetTeacherLevelsDto) {
    return this.teachers.setLevels(user.userId, dto);
  }

  @Post('subjects')
  @HttpCode(HttpStatus.OK)
  addSubject(@CurrentUser() user: AuthUser, @Body() dto: AddTeacherSubjectDto) {
    return this.teachers.addSubject(user.userId, dto);
  }

  @Delete('subjects/:id')
  removeSubject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.teachers.removeSubject(user.userId, id);
  }

  @Put('ghana-card')
  setGhanaCard(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetGhanaCardDto,
    @Ip() ip: string,
  ) {
    return this.teachers.setGhanaCard(user.userId, dto, ip);
  }

  /** Refused — see `TeachersService.addDocument`. Kept so an old app build gets a reason, not a 404. */
  @Post('documents')
  @HttpCode(HttpStatus.CREATED)
  addDocument(@CurrentUser() user: AuthUser, @Body() dto: AddTeacherDocumentDto) {
    return this.teachers.addDocument(user.userId, dto);
  }

  /**
   * Upload a verification document. The body is the file itself — not JSON, not
   * a form — with its type in `Content-Type`; the API encrypts it before it is
   * stored. Replaces the presigned-link upload for documents, which put the file
   * in storage unencrypted.
   *
   * The type is checked BEFORE the body is read, so a refused file is never
   * read into memory, and so a JSON body (which Nest's parser has already
   * consumed) can never reach the reader.
   */
  @Post('documents/:docType')
  @HttpCode(HttpStatus.CREATED)
  async uploadDocument(
    @CurrentUser() user: AuthUser,
    @Param('docType') docType: string,
    @Req() req: Request,
  ) {
    if (!(DOCUMENT_TYPES as readonly string[]).includes(docType)) {
      throw new BadRequestException('That is not a document type Sua asks for.');
    }
    const contentType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!isUploadContentType(contentType)) {
      throw new BadRequestException(
        `Sua does not accept ${contentType || 'that kind of'} file here. Allowed: ${UPLOAD_CONTENT_TYPES.join(', ')}.`,
      );
    }
    const bytes = await readUploadBody(req, UPLOAD_MAX_BYTES);
    return this.teachers.uploadDocument(user.userId, docType as DocumentType, contentType, bytes);
  }

  @Post('references')
  @HttpCode(HttpStatus.OK)
  addReference(@CurrentUser() user: AuthUser, @Body() dto: AddTeacherReferenceDto) {
    return this.teachers.addReference(user.userId, dto);
  }

  @Delete('references/:id')
  removeReference(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.teachers.removeReference(user.userId, id);
  }

  @Post('safety-declaration')
  @HttpCode(HttpStatus.OK)
  signSafetyDeclaration(
    @CurrentUser() user: AuthUser,
    @Body() dto: SignSafetyDeclarationDto,
    @Ip() ip: string,
  ) {
    return this.teachers.signSafetyDeclaration(user.userId, dto, ip);
  }

  @Post('submit')
  @HttpCode(HttpStatus.OK)
  submit(@CurrentUser() user: AuthUser) {
    return this.teachers.submitForReview(user.userId);
  }
}

/** Public discovery — only APPROVED teachers, safe fields only (no PII). */
@Controller('teachers')
export class TeacherDiscoveryController {
  constructor(
    private readonly teachers: TeachersService,
    private readonly photos: TeacherPhotoService,
  ) {}

  // Public, but it reads a sign-in when one is sent: store-review demo accounts
  // see only demo tutors, and everyone else never sees them.
  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  list(@Query() query: ListTeachersQueryDto, @Req() req: Request & { user?: AuthUser }) {
    return this.teachers.listPublic(query, requestOrigin(req), req.user?.userId);
  }

  /**
   * A tutor's APPROVED profile photo.
   *
   * Public, like the rest of this controller — a parent comparing tutors has
   * not signed in to anything, and the photo is shown on exactly the cards this
   * controller already serves them.
   *
   * It redirects rather than returning a URL in the DTO because the bucket is
   * private and a signed URL expires in STORAGE_SIGNED_URL_TTL_SECONDS (300s):
   * one embedded in a search result would 403 on every card minutes after the
   * search. This path is stable, so the client can cache and re-fetch it, and
   * each request signs a fresh target. Redirecting also keeps the image bytes
   * off the API — only the signature is minted here.
   *
   * It serves `photoKey` ONLY. A photo still awaiting review is not reachable
   * from any public route, which is the whole point of holding it separately.
   */
  @Get(':id/photo')
  // Its own ceiling, well above the global 60/min: the throttler keys per
  // handler, so these never eat a parent's budget for other routes — but a
  // single search page fetches one photo PER CARD, so 60 would start 429-ing
  // avatars after three screens of ordinary browsing.
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  // Shorter than the signed URL it points at, so a cached redirect can never
  // outlive its target.
  @Header('cache-control', 'private, max-age=60')
  // helmet sets `cross-origin-resource-policy: same-origin` globally, which
  // makes a browser REFUSE this response as an <img> from any other origin —
  // i.e. from both apps' web builds and from the website. Nothing catches it
  // short of a real browser: an e2e uses fetch(), which CORP does not police,
  // so the suite passes while every avatar silently falls back to initials.
  // Relaxing it here is narrow and safe: this resource is already public and
  // unauthenticated, and CORP exists to stop private responses being pulled
  // into another origin. Same reasoning as the `access-control-allow-origin`
  // on GET /support.
  @Header('cross-origin-resource-policy', 'cross-origin')
  @Redirect()
  async getPhoto(@Param('id', ParseUUIDPipe) id: string) {
    const url = await this.photos.signedLiveUrl(id);
    if (!url) {
      // 404 rather than a placeholder image: the client already renders
      // initials when there is no photo, and inventing one here would hide a
      // broken key from us.
      throw new NotFoundException('This tutor has no photo');
    }
    return { url, statusCode: HttpStatus.FOUND };
  }

  @Get(':id')
  @UseGuards(OptionalJwtAuthGuard)
  getOne(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request & { user?: AuthUser }) {
    return this.teachers.getPublic(id, requestOrigin(req), req.user?.userId);
  }
}
