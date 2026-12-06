import { IsOptional, IsEnum, IsBoolean } from 'class-validator';


export class UpdateUserSubscriptionDto {
  @IsOptional()
  @IsBoolean()
  auto_renew?: boolean;
}