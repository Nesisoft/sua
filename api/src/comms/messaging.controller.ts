import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { requestOrigin } from '../sessions/sessions.controller';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SendMessageDto } from './dto/send-message.dto';
import { MessagingService } from './messaging.service';

/** In-app masked messaging between a contract's parent and teacher. */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('parent', 'teacher')
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('me/conversations')
  listConversations(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.messaging.listConversations(user.userId, requestOrigin(req));
  }

  @Get('contracts/:contractId/messages')
  listMessages(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
  ) {
    return this.messaging.listMessages(user.userId, contractId);
  }

  @Post('contracts/:contractId/messages')
  @HttpCode(HttpStatus.CREATED)
  send(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.messaging.send(user.userId, contractId, dto.body);
  }

  @Post('contracts/:contractId/messages/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  markRead(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
  ) {
    return this.messaging.markRead(user.userId, contractId);
  }
}

/** Admin read-only access to a contract thread for dispute/safeguarding review. */
@Controller('admin/conversations')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminConversationsController {
  constructor(private readonly messaging: MessagingService) {}

  @Get(':contractId/messages')
  read(
    @CurrentUser() user: AuthUser,
    @Param('contractId', ParseUUIDPipe) contractId: string,
  ) {
    return this.messaging.adminListMessages(user.userId, contractId);
  }
}
