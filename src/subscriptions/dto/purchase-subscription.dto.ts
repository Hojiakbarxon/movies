import { IsUUID, IsOptional, IsBoolean, IsNotEmpty } from 'class-validator';

export class PurchaseSubscriptionDto {
    @IsUUID()
    @IsNotEmpty()
    plan_id: string;

    @IsBoolean()
    @IsOptional()
    auto_renew?: boolean;

    @IsBoolean()
    @IsOptional()
    is_trial?: boolean
}