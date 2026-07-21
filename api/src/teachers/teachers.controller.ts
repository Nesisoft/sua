import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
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
import { UpdateTeacherProfileDto } from './dto/update-teacher-profile.dto';
import { TeachersService } from './teachers.service';

/** Teacher self-service onboarding (Gates 1 & 2). Authenticated teachers only. */
@Controller('teachers/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('teacher')
export class TeacherSelfController {
  constructor(private readonly teachers: TeachersService) {}

  @Get()
  getProfile(@CurrentUser() user: AuthUser) {
    return this.teachers.getProfileDto(user.userId);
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

  @Post('documents')
  @HttpCode(HttpStatus.CREATED)
  addDocument(@CurrentUser() user: AuthUser, @Body() dto: AddTeacherDocumentDto) {
    return this.teachers.addDocument(user.userId, dto);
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
  constructor(private readonly teachers: TeachersService) {}

  @Get()
  list(@Query() query: ListTeachersQueryDto) {
    return this.teachers.listPublic(query);
  }

  @Get(':id')
  getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.teachers.getPublic(id);
  }
}
