import { IsString, Matches, MaxLength } from 'class-validator';

export class AuthorizeOrderChannelDto {
  @IsString()
  @MaxLength(100)
  @Matches(/^private-(admin\.orders|orders\.[1-9]\d*)$/)
  channel_name: string;

  @IsString()
  @MaxLength(100)
  @Matches(/^\d+\.\d+$/)
  socket_id: string;
}
