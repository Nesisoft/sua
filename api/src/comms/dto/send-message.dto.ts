import { IsString, MaxLength, MinLength } from 'class-validator';
import type { SendMessageRequest } from '@sua/shared';

export class SendMessageDto implements SendMessageRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}
