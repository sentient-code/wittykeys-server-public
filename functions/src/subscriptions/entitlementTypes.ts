export type EntitlementTier = 'free' | 'plus';
export type EntitlementStatus = 'active' | 'pending' | 'expired' | 'canceled' | 'unknown';
export type EntitlementSource = 'google_play' | 'none';
export type EntitlementVerifier = 'server' | 'none';
export type AllowanceDisplay = '20/day' | 'Unlimited';
export type BillingHealth = 'healthy' | 'payment_declined' | 'payment_pending';

export interface EntitlementSnapshot {
    tier: EntitlementTier;
    status: EntitlementStatus;
    source: EntitlementSource;
    productId: string | null;
    expiryTime: string | null;
    autoRenewing: boolean;
    allowanceDisplay: AllowanceDisplay;
    billingHealth: BillingHealth;
    lastVerifiedAt: string | null;
    verifiedBy: EntitlementVerifier;
}

export interface VerifySubscriptionPurchaseInput {
    uid: string;
    authIdentity: SubscriptionAuthIdentity;
    packageName: string;
    productId: string;
    purchaseToken: string;
}

export interface RestoreSubscriptionPurchasesInput {
    uid: string;
    authIdentity: SubscriptionAuthIdentity;
    packageName: string;
    purchases: Array<{
        productId: string;
        purchaseToken: string;
    }>;
}

export interface SubscriptionAuthIdentity {
    uid: string;
    email?: string | null;
    phoneNumber?: string | null;
}

export interface GoogleSubscriptionLineItem {
    productId?: string | null;
    expiryTime?: string | null;
    autoRenewingPlan?: {
        autoRenewEnabled?: boolean | null;
    } | null;
}

export interface GoogleSubscriptionV2 {
    subscriptionState?: string | null;
    acknowledgementState?: string | null;
    latestOrderId?: string | null;
    linkedPurchaseToken?: string | null;
    externalAccountIdentifiers?: {
        externalAccountId?: string | null;
        obfuscatedExternalAccountId?: string | null;
        obfuscatedExternalProfileId?: string | null;
    } | null;
    lineItems?: GoogleSubscriptionLineItem[] | null;
}

export interface VerifiedPurchaseRecord {
    productId: string;
    packageName: string;
    orderId: string | null;
    subscriptionState: string;
    expiryTime: string | null;
    autoRenewing: boolean;
    billingHealth: BillingHealth;
    acknowledgementState: string | null;
    source: 'google_play';
    lastVerifiedAt: string;
    verifiedBy: 'server';
}
