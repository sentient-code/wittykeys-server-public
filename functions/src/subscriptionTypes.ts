import { Timestamp } from 'firebase-admin/firestore';

export interface JsonData {
    version: string;
    packageName: string;
    eventTimeMillis: string;
    subscriptionNotification?: {
        version: string;
        notificationType: number;
        purchaseToken: string;
        subscriptionId: string;
    };
    testNotification?: unknown;
    oneTimeProductNotification?: unknown;
    voidedPurchaseNotification?: unknown;
}

export interface VerifiedDataResponse {
    startTimeMillis: string;
    expiryTimeMillis: string;
    autoRenewing: boolean;
    priceCurrencyCode: string;
    priceAmountMicros: string;
    countryCode: string;
    developerPayload: string;
    cancelReason?: number;
    orderId: string;
    purchaseType?: number;
    acknowledgementState: number;
    kind: string;
    obfuscatedExternalAccountId: string;
    paymentState?: number;
    cancelSurveyResult?: {
        reason: number;
        reasonUserInput: string;
    };
    userCancellationTimeMillis?: string;
    externalAccountId?: string;
    promotionType?: number;
    promotionCode?: string;
}

export interface UserDocument {
    id: string;
    name: string;
    obfuscatedAccountId: string;
    token: string;
    fcmToken: string;
}

export interface SubscriptionDocument {
    consumed_tokens: number;
    dateCreated: Timestamp;
    lastUpdated: Timestamp;
    name: string;
    package_id: string;
    status: SubscriptionStatus;
    subscription_end_date: Timestamp;
    subscription_renewal_date: Timestamp | null;
    user_id: string;
    purchaseToken?: string;
}

export type SubscriptionStatus =
    'ACTIVE' | 'PENDING' | 'RENEWED' | 'CANCELED' | 'ON_HOLD' |
    'IN_GRACE_PERIOD' | 'RESTARTED' | 'PAUSED' | 'REVOKED' | 'EXPIRED' | 'INACTIVE';
