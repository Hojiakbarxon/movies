import { Injectable } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { InjectRepository } from "@nestjs/typeorm";
import { SubscriptionStatus, UserSubscription } from "./entities/user-subscription.entity";
import { In, LessThan, Repository } from "typeorm";
import { Payment, PaymentStatus } from "../payments/entities/payment.entity";
import { v4 as uuidv4 } from "uuid"
import { MailService } from "../utils/mail.service";
import { UserSubscriptionsService } from "./user-subscriptions.service";
@Injectable()
export class Task {
    constructor(
        @InjectRepository(UserSubscription) private readonly userSubRepo: Repository<UserSubscription>,
        @InjectRepository(Payment) private readonly paymentRepo: Repository<Payment>,
        private readonly userSubService: UserSubscriptionsService,
        private readonly mail: MailService
    ) {
    }
    @Cron(CronExpression.EVERY_HOUR)
    async deactivateSubscription(): Promise<boolean> {
        const expiring = await this.userSubRepo.find({
            where: {
                status: SubscriptionStatus.ACTIVE,
                auto_renew: false,
                end_date: LessThan(new Date()),
            },
            select: { id: true, is_trial: true, has_experienced: true },
        });

        if (expiring.length === 0) return true;

        
        const trialIds = expiring
            .filter((s) => s.is_trial && !s.has_experienced)
            .map((s) => s.id);

        if (trialIds.length > 0) {
            await this.userSubRepo.update({ id: In(trialIds) }, { has_experienced: true });
        }

        await this.userSubRepo.update(
            { id: In(expiring.map((s) => s.id)) },
            { status: SubscriptionStatus.EXPIRED },
        );

        return true;
    }

    @Cron(CronExpression.EVERY_HOUR)
    async renewSubscription(): Promise<boolean> {
        let renewedSubscriptions = await this.userSubRepo.find({
            where: {
                auto_renew: true,
                status: SubscriptionStatus.ACTIVE,
                end_date: LessThan(new Date())
            },
            relations: {
                plan: true,
                user: true,
                payments: true
            }
        });

        for (let userSub of renewedSubscriptions) {
            if (userSub.is_trial && !userSub.has_experienced) {
                await this.userSubRepo.update({ id: userSub.id }, {
                    has_experienced: true
                });
            };

            let payment = this.paymentRepo.create({
                user_subscription: userSub,
                payment_details: userSub.payments.at(-1)?.payment_details,
                payment_method: userSub.payments.at(-1)?.payment_method,
                status: PaymentStatus.COMPLETED,
                amount: userSub.plan.price,
                external_transaction_id: `demo_txn_${uuidv4()}`
            })
            await this.paymentRepo.save(payment)
            await this.userSubService.activate(userSub.id);

            await this.mail.sendRenewalSummary(userSub.user.email, userSub.user.username);
        }

        return true
    }
}