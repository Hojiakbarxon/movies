import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserSubscription, SubscriptionStatus } from './entities/user-subscription.entity';
import { PurchaseSubscriptionDto } from './dto/purchase-subscription.dto';
import { UpdateUserSubscriptionDto } from './dto/update-user-subscription.dto';
import { Isuccess } from '../utils/success-response-interface';
import { Conflict } from '../utils/conflict';
import { SubscriptionPlan } from './entities/subscription-plan.entity';
import { User } from '../users/entities/user.entity';
import { Payment } from '../payments/entities/payment.entity';
import { isUUID } from 'class-validator';
import { envConfig } from '../utils/env.config';
@Injectable()
export class UserSubscriptionsService {
  constructor(
    @InjectRepository(UserSubscription)
    private readonly userSubRepo: Repository<UserSubscription>,
    @InjectRepository(SubscriptionPlan)
    private readonly planRepo: Repository<SubscriptionPlan>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Payment) private readonly paymentRepo: Repository<Payment>,
    private readonly conflict: Conflict,
  ) { }

  async purchase(userId: string, dto: PurchaseSubscriptionDto): Promise<Isuccess> {
    const user = await this.conflict.mustExist({ id: userId }, this.userRepo, 'User', 'ID') as User;

    const plan = (await this.conflict.mustExist(
      { id: dto.plan_id },
      this.planRepo,
      'SubscriptionPlan',
      'ID',
    )) as SubscriptionPlan;
    // check user has active subscription for this plan if yes return conflict exception

    if (await this.checkExistedSubscription(user, plan)) throw new ConflictException(`You have already active subscription for this plan`)

    let message = `Subscription created, awaiting payment`;
    if (dto.is_trial) {
      // check logic whether it is the first time for ths user for this subscription
      let isNotFirstTime = await this.checkTrialBefore(user, plan);
      if (isNotFirstTime) throw new ConflictException(`You have already used your free trial for this plan.`);
      message = "Your free trial is about to be activated"
    };


    const userSub = this.userSubRepo.create({
      user,
      plan,
      status: SubscriptionStatus.PENDING_PAYMENT,
      auto_renew: dto.auto_renew ?? false,
      is_trial: dto.is_trial ?? false
    });

    const savedSub = await this.userSubRepo.save(userSub);

    return {
      statusCode: 201,
      message,
      data: savedSub,
    };
  }

  async findAll(
    userId?: string
  ): Promise<Isuccess> {

    if (userId) {
      if (!isUUID(userId)) {
        throw new BadRequestException("Invalid user id")
      };
      await this.conflict.mustExist({ id: userId }, this.userRepo, 'User', 'Id');
    }

    let subs = await this.userSubRepo.find({
      relations: {
        user: true,
        plan: true,
      },
      where: userId ? { user: { id: userId } } : {}
    })

    return {
      statusCode: 200,
      message: userId ? 'All subscription for the given user' : "All subscriptions",
      data: subs,
    };
  }

  async findOne(id: string): Promise<Isuccess> {
    const sub = await this.conflict.mustExist({ id }, this.userSubRepo, 'UserSubscription', 'ID');

    return {
      statusCode: 200,
      message: 'Subscription with the given UUID',
      data: sub,
    };
  }

  async findByUser(userId: string): Promise<Isuccess> {
    const subs = await this.userSubRepo.find({
      where: { user: { id: userId } },
      relations: { plan: true, user: true },
      order: { created_at: 'DESC' },
    });

    return {
      statusCode: 200,
      message: 'Subscriptions for user',
      data: subs,
    };
  }

  async update(id: string, dto: UpdateUserSubscriptionDto): Promise<Isuccess> {
    await this.conflict.mustExist({ id }, this.userSubRepo, 'UserSubscription', 'ID');
    await this.userSubRepo.update(id, { ...dto });
    const updatedSub = await this.userSubRepo.findOne({
      where: { id },
      relations: { user: true, plan: true },
    }) as UserSubscription;

    return {
      statusCode: 200,
      message: 'Subscription has been updated successfully',
      data: updatedSub,
    };
  }

  async remove(id: string): Promise<Isuccess> {
    await this.conflict.mustExist({ id }, this.userSubRepo, 'UserSubscription', 'ID');
    await this.userSubRepo.delete({ id });

    return {
      statusCode: 200,
      message: 'Subscription has been deleted successfully',
      data: {},
    };
  }


  async activate(id: string): Promise<Isuccess> {
    const sub = await this.userSubRepo.findOne({
      where: { id },
      relations: {
        plan: true
      }
    });


    if (!sub) throw new NotFoundException(`Subscription not found`);

    let { end_date, start_date } = this.setSubscriptionPeriod(sub);

    await this.userSubRepo.update(id, {
      status: SubscriptionStatus.ACTIVE,
      start_date,
      end_date
    });

    const updated = await this.userSubRepo.findOne({
      where: { id },
      relations: { user: true, plan: true },
    });

    if (!updated) throw new Error('Subscription not found after activation');
    return {
      statusCode: 200,
      message: "Subscription payment is finished successfully",
      data: updated
    }
  };

  private setSubscriptionPeriod(userSub: UserSubscription): { start_date: Date, end_date: Date } {
    let durationDays: number = userSub.plan.duration_days;

    if (userSub.is_trial && !userSub.has_experienced) {
      durationDays = envConfig.trialPeriod;
    };

    const start_date = new Date();
    const end_date = new Date(start_date);
    end_date.setDate(end_date.getDate() + durationDays);

    return {
      start_date,
      end_date
    }
  }

  private async checkTrialBefore(user: User, plan: SubscriptionPlan): Promise<boolean> {
    let availableRecords = await this.userSubRepo.find({
      where: {
        user: { id: user.id },
        plan: { id: plan.id },
        is_trial: true,
      },
      relations: {
        user: true,
        plan: true
      }
    });

    return availableRecords.length > 0;
  }

  private async checkExistedSubscription(user: User, plan: SubscriptionPlan) {
    let availableSubscriptions = await this.userSubRepo.find({
      where: {
        user: { id: user.id },
        plan: { id: plan.id },
        status: SubscriptionStatus.ACTIVE
      },
      relations: {
        user: true,
        plan: true
      }
    });


    return availableSubscriptions.length > 0;
  }
}