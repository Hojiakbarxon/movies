import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { Payment, PaymentStatus } from './entities/payment.entity';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { Isuccess } from '../utils/success-response-interface';
import { Conflict } from '../utils/conflict';
import { UserSubscription, SubscriptionStatus } from '../subscriptions/entities/user-subscription.entity';
import { UserSubscriptionsService } from '../subscriptions/user-subscriptions.service';

@Injectable()
export class PaymentsService {
  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepo: Repository<Payment>,
    @InjectRepository(UserSubscription)
    private readonly userSubRepo: Repository<UserSubscription>,
    private readonly conflict: Conflict,
    private readonly userSubscriptionsService: UserSubscriptionsService,
  ) { }

  async pay(dto: CreatePaymentDto): Promise<Isuccess> {
    const userSub = (await this.conflict.mustExist(
      { id: dto.user_subscription_id },
      this.userSubRepo,
      'UserSubscription',
      'ID',
    )) as UserSubscription;

    // reload with plan relation since mustExist doesn't specify relations
    const fullSub = await this.userSubRepo.findOne({
      where: { id: userSub.id },
      relations: { plan: true },
    });
    if (!fullSub) throw new BadRequestException('Subscription not found');

    if (fullSub.status === SubscriptionStatus.ACTIVE) {
      throw new BadRequestException(
        `This subscription is already ${fullSub.status}, cannot pay again`,
      );
    }

    // --- DEMO LOGIC: no real payment gateway, always succeeds ---
    const payment = this.paymentRepo.create({
      user_subscription: fullSub,
      amount: this.setPrice(fullSub),
      payment_method: dto.payment_method,
      payment_details: dto.payment_details ?? null,
      status: PaymentStatus.COMPLETED,
      external_transaction_id: `demo_txn_${uuidv4()}`,
    });

    const savedPayment = await this.paymentRepo.save(payment);

    savedPayment.user_subscription = (await this.userSubscriptionsService.activate(fullSub.id)).data as UserSubscription;

    return {
      statusCode: 201,
      message: 'Payment completed and subscription activated',
      data: savedPayment,
    };
  }

  async findAll(): Promise<Isuccess> {
    const payments = await this.paymentRepo.find({
      relations: { user_subscription: true },
      order: { created_at: 'DESC' },
    });

    return {
      statusCode: 200,
      message: 'All payments',
      data: payments,
    };
  }

  async findOne(id: string): Promise<Isuccess> {
    const payment = await this.conflict.mustExist({ id }, this.paymentRepo, 'Payment', 'ID');

    return {
      statusCode: 200,
      message: 'Payment with the given UUID',
      data: payment,
    };
  }

  async refund(id: string): Promise<Isuccess> {
    const payment = await this.paymentRepo.findOne({
      where: { id },
      relations: {
        user_subscription: true
      }
    });

    if (!payment) throw new NotFoundException("The payment with the given ID is not found");

    if (payment.status !== PaymentStatus.COMPLETED) {
      throw new BadRequestException('Only completed payments can be refunded');
    }

    if (payment.user_subscription.is_trial && !payment.user_subscription.has_experienced) {
      throw new BadRequestException(
        'This payment is associated with a free trial, so there are no charges to refund. If you would like to avoid future billing, please make sure to cancel your subscription before the trial ends.'
      );
    }


    if (this.isOlderThanSevenDays(payment)) {
      throw new BadRequestException(
        'Sorry, refund requests can only be submitted within 7 days of the payment date.'
      );
    }

    await this.paymentRepo.update(id, { status: PaymentStatus.REFUNDED });



    await this.userSubRepo.update(payment.user_subscription.id, {
      start_date: null,
      end_date: null,
      status: SubscriptionStatus.CANCELED
    })

    return {
      statusCode: 200,
      message: 'Payment has been refunded',
      data: null,
    };
  };

  private isOlderThanSevenDays(payment: Payment) {
    const now = new Date();
    const sevenDaysInMs = 7 * 24 * 60 * 60 * 1000;

    if (now.getTime() - payment.created_at.getTime() > sevenDaysInMs) return true

    return false;
  }

  private setPrice(userSub: UserSubscription): number {
    let price: number = userSub.plan.price;
    if (userSub.is_trial && !userSub.has_experienced) {
      price = 0;
    };

    return price;
  }
}