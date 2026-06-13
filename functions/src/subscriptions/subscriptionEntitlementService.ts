import { createHash } from 'crypto';
import { HttpsError } from 'firebase-functions/v2/https';
import {
    EntitlementSnapshot,
    EntitlementStatus,
    GoogleSubscriptionLineItem,
    GoogleSubscriptionV2,
    RestoreSubscriptionPurchasesInput,
    SubscriptionAuthIdentity,
    VerifiedPurchaseRecord,
    VerifySubscriptionPurchaseInput,
} from './entitlementTypes';
import { GoogleSubscriptionClient } from './googlePlaySubscriptionClient';
import {
    createFreeEntitlementSnapshot,
    SubscriptionEntitlementStore,
} from './subscriptionEntitlementStore';
import { logger } from 'firebase-functions';

const WITTYKEYS_PACKAGE_NAME = 'project.witty.keys';
const ALLOWED_PRODUCT_IDS = new Set(['monthly_standard', 'yearly_standard']);
const ACKNOWLEDGEMENT_PENDING = 'ACKNOWLEDGEMENT_STATE_PENDING';
const MAX_RESTORE_PURCHASES = 5;

type VerifiedGoogleSubscriptionInput = {
    uid: string;
    packageName: string;
    productId: string;
    purchaseToken: string;
};

export function isAllowedProductId(productId: string): boolean {
    return ALLOWED_PRODUCT_IDS.has(productId);
}

export function freeSnapshot(status: Exclude<EntitlementStatus, 'active'> = 'unknown'): EntitlementSnapshot {
    return {
        ...createFreeEntitlementSnapshot(),
        status,
        lastVerifiedAt: null,
        verifiedBy: 'server',
    };
}

export function deriveAllowedGooglePlayAccountIdentifiers(identity: SubscriptionAuthIdentity): string[] {
    const rawIdentifiers = [
        identity.uid,
        identity.email,
        identity.phoneNumber,
    ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .map((value) => value.trim());
    const allowed = new Set<string>();

    for (const identifier of rawIdentifiers) {
        allowed.add(identifier);
        allowed.add(hashGooglePlayAccountId(identifier));
    }

    return [...allowed];
}

export function getGooglePlayAccountIdentifiers(google: GoogleSubscriptionV2): string[] {
    const accountIdentifiers = google.externalAccountIdentifiers;
    return [
        accountIdentifiers?.obfuscatedExternalAccountId,
        accountIdentifiers?.externalAccountId,
    ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .map((value) => value.trim());
}

export function mapGoogleSubscriptionToEntitlement(args: {
    uid: string;
    packageName: string;
    productId: string;
    purchaseToken: string;
    google: GoogleSubscriptionV2;
    verifiedAt: Date;
}): EntitlementSnapshot {
    const lineItem = findMatchingLineItem(args.google, args.productId);
    const expiryTime = lineItem?.expiryTime ?? null;
    const expiryMillis = expiryTime ? Date.parse(expiryTime) : Number.NaN;
    const hasFutureExpiry = Number.isFinite(expiryMillis) && expiryMillis > args.verifiedAt.getTime();
    const state = args.google.subscriptionState ?? 'SUBSCRIPTION_STATE_UNSPECIFIED';
    const billingHealth = state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
        ? 'payment_declined' as const
        : state === 'SUBSCRIPTION_STATE_PENDING'
            ? 'payment_pending' as const
            : 'healthy' as const;
    const autoRenewing = Boolean(lineItem?.autoRenewingPlan?.autoRenewEnabled);
    const verifiedFields = {
        productId: args.productId,
        source: 'google_play' as const,
        expiryTime,
        billingHealth,
        lastVerifiedAt: args.verifiedAt.toISOString(),
        verifiedBy: 'server' as const,
    };

    if (state === 'SUBSCRIPTION_STATE_PENDING') {
        return {
            ...freeSnapshot('pending'),
            ...verifiedFields,
        };
    }

    const grantsPlus = Boolean(lineItem)
        && (state === 'SUBSCRIPTION_STATE_ACTIVE'
            || state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
            || (state === 'SUBSCRIPTION_STATE_CANCELED' && hasFutureExpiry));

    if (grantsPlus) {
        return {
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
            autoRenewing,
            ...verifiedFields,
        };
    }

    if (state === 'SUBSCRIPTION_STATE_CANCELED') {
        return {
            ...freeSnapshot('canceled'),
            ...verifiedFields,
        };
    }

    return {
        ...freeSnapshot('expired'),
        ...verifiedFields,
    };
}

export function createSubscriptionEntitlementService(deps: {
    googleClient: GoogleSubscriptionClient;
    store: SubscriptionEntitlementStore;
}) {
    async function verifySubscriptionPurchase(
        input: VerifySubscriptionPurchaseInput
    ): Promise<EntitlementSnapshot> {
        validatePurchaseInput(input);

        const google = await fetchGoogleSubscription(
            input.packageName,
            input.productId,
            input.purchaseToken
        );

        return verifySubscriptionPurchaseWithGoogle(input, google);
    }

    async function restoreSubscriptionPurchases(
        input: RestoreSubscriptionPurchasesInput
    ): Promise<EntitlementSnapshot> {
        if (input.packageName !== WITTYKEYS_PACKAGE_NAME) {
            throw new HttpsError('invalid-argument', 'Invalid package name.');
        }
        if (input.purchases.length > MAX_RESTORE_PURCHASES) {
            throw new HttpsError('invalid-argument', `At most ${MAX_RESTORE_PURCHASES} purchases can be restored at once.`);
        }

        const verifiedSnapshots: EntitlementSnapshot[] = [];
        for (const purchase of dedupeRestorePurchases(input.purchases)) {
            validatePurchaseInput({
                uid: input.uid,
                packageName: input.packageName,
                ...purchase,
            });

            const google = await fetchGoogleSubscription(
                input.packageName,
                purchase.productId,
                purchase.purchaseToken
            );

            if (!hasMatchingLineItem(purchase.productId, google)) {
                continue;
            }

            const accountId = await resolveGoogleAccountOwnership(input.authIdentity, purchase.purchaseToken, google, deps.store);
            const snapshot = await persistVerifiedGooglePurchase({
                uid: input.uid,
                packageName: input.packageName,
                productId: purchase.productId,
                purchaseToken: purchase.purchaseToken,
            }, google, accountId, { saveCurrent: false });

            verifiedSnapshots.push(snapshot);
        }

        const activePlus = newestActivePlus(verifiedSnapshots);
        if (activePlus) {
            await deps.store.saveCurrentEntitlement(input.uid, activePlus);
            return activePlus;
        }

        await deps.store.clearCurrentEntitlement(input.uid);
        return freeSnapshot('unknown');
    }

    async function getEntitlementSnapshot(uid: string): Promise<EntitlementSnapshot> {
        return deps.store.getCurrentEntitlement(uid);
    }

    async function verifySubscriptionPurchaseWithGoogle(
        input: VerifiedGoogleSubscriptionInput | VerifySubscriptionPurchaseInput,
        google: GoogleSubscriptionV2,
        options: { trustServerAccountMapping?: boolean } = {}
    ): Promise<EntitlementSnapshot> {
        validatePurchaseInput(input);
        assertGoogleProductMatches(input.productId, google);

        const accountId = options.trustServerAccountMapping
            ? await resolveServerMappedGooglePurchase(input.uid, input.purchaseToken, google, deps.store)
            : await resolveGoogleAccountOwnership((input as VerifySubscriptionPurchaseInput).authIdentity, input.purchaseToken, google, deps.store);

        return persistVerifiedGooglePurchase(input, google, accountId, { saveCurrent: true });
    }

    return {
        verifySubscriptionPurchase,
        restoreSubscriptionPurchases,
        getEntitlementSnapshot,
        verifySubscriptionPurchaseWithGoogle,
    };

    async function fetchGoogleSubscription(
        packageName: string,
        productId: string,
        purchaseToken: string
    ): Promise<GoogleSubscriptionV2> {
        try {
            return await deps.googleClient.getSubscription(packageName, productId, purchaseToken);
        } catch (error) {
            logger.warn('Failed to read Google Play subscription.', {
                packageName,
                productId,
                ...sanitizeGoogleError(error, purchaseToken),
            });

            throw googleReadHttpsError(error);
        }
    }

    async function persistVerifiedGooglePurchase(
        input: VerifiedGoogleSubscriptionInput,
        google: GoogleSubscriptionV2,
        accountId: string | null,
        options: { saveCurrent: boolean }
    ): Promise<EntitlementSnapshot> {
        const verifiedAt = new Date();
        const snapshot = mapGoogleSubscriptionToEntitlement({
            ...input,
            google,
            verifiedAt,
        });

        await deps.store.saveVerifiedPurchase(
            input.uid,
            input.purchaseToken,
            toVerifiedPurchaseRecord(input, google, snapshot)
        );
        if (accountId) {
            await deps.store.saveGooglePlayAccountMapping(input.uid, accountId);
        }

        if (options.saveCurrent) {
            await deps.store.saveCurrentEntitlement(input.uid, snapshot);
        }

        if (snapshot.tier === 'plus' && google.acknowledgementState === ACKNOWLEDGEMENT_PENDING) {
            await acknowledgeSubscriptionBestEffort(
                deps.googleClient,
                input.packageName,
                input.productId,
                input.purchaseToken
            );
        }

        return snapshot;
    }
}

function validatePurchaseInput(input: VerifiedGoogleSubscriptionInput): void {
    if (input.packageName !== WITTYKEYS_PACKAGE_NAME) {
        throw new HttpsError('invalid-argument', 'Invalid package name.');
    }
    if (typeof input.productId !== 'string' || !isAllowedProductId(input.productId)) {
        throw new HttpsError('invalid-argument', 'Invalid subscription product.');
    }
    if (typeof input.purchaseToken !== 'string' || input.purchaseToken.trim().length === 0) {
        throw new HttpsError('invalid-argument', 'Invalid purchase token.');
    }
}

function dedupeRestorePurchases(
    purchases: Array<{ productId: string; purchaseToken: string }>
): Array<{ productId: string; purchaseToken: string }> {
    const seen = new Set<string>();
    const out: Array<{ productId: string; purchaseToken: string }> = [];

    for (const purchase of purchases) {
        const key = `${purchase.productId}\n${purchase.purchaseToken}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        out.push(purchase);
    }

    return out;
}

function findMatchingLineItem(
    google: GoogleSubscriptionV2,
    productId: string
): GoogleSubscriptionLineItem | undefined {
    return google.lineItems?.find((item) => item.productId === productId);
}

function hasMatchingLineItem(productId: string, google: GoogleSubscriptionV2): boolean {
    return Boolean(findMatchingLineItem(google, productId));
}

function assertGoogleProductMatches(productId: string, google: GoogleSubscriptionV2): void {
    if (!hasMatchingLineItem(productId, google)) {
        throw new HttpsError('failed-precondition', 'Google Play product mismatch.');
    }
}

async function resolveGoogleAccountOwnership(
    identity: SubscriptionAuthIdentity | undefined,
    purchaseToken: string,
    google: GoogleSubscriptionV2,
    store: SubscriptionEntitlementStore
): Promise<string | null> {
    if (!identity?.uid) {
        throw new HttpsError('unauthenticated', 'Authentication is required.');
    }

    const accountIds = getGooglePlayAccountIdentifiers(google);
    if (accountIds.length > 0) {
        const allowed = new Set(deriveAllowedGooglePlayAccountIdentifiers(identity));
        const matchingAccountId = accountIds.find((accountId) => allowed.has(accountId));
        if (!matchingAccountId) {
            throw new HttpsError('permission-denied', 'Google Play purchase belongs to a different account.');
        }

        return matchingAccountId;
    }

    const mappedUid = await store.getUidForPurchaseToken(purchaseToken);
    if (mappedUid && mappedUid !== identity.uid) {
        throw new HttpsError('permission-denied', 'Google Play purchase belongs to a different account.');
    }

    return null;
}

async function resolveServerMappedGooglePurchase(
    uid: string,
    purchaseToken: string,
    google: GoogleSubscriptionV2,
    store: SubscriptionEntitlementStore
): Promise<string | null> {
    const accountId = getGooglePlayAccountIdentifiers(google)[0];
    if (accountId) {
        return accountId;
    }

    const mappedUid = await store.getUidForPurchaseToken(purchaseToken);
    if (!mappedUid) {
        throw new HttpsError('not-found', 'Google Play purchase mapping not found.');
    }
    if (mappedUid !== uid) {
        throw new HttpsError('permission-denied', 'Google Play purchase belongs to a different account.');
    }

    return null;
}

async function acknowledgeSubscriptionBestEffort(
    googleClient: GoogleSubscriptionClient,
    packageName: string,
    productId: string,
    purchaseToken: string
): Promise<void> {
    try {
        await googleClient.acknowledgeSubscription(packageName, productId, purchaseToken);
    } catch (error) {
        logger.warn('Failed to acknowledge Google Play subscription after entitlement save.', {
            packageName,
            productId,
            ...sanitizeAcknowledgementError(error, purchaseToken),
        });
    }
}

function sanitizeAcknowledgementError(
    error: unknown,
    purchaseToken: string
): { errorMessage: string; errorCode?: string; errorStatus?: number } {
    const record = isRecord(error) ? error : {};
    const message = typeof record.message === 'string' ? record.message : 'Unknown acknowledgement error';
    const code = typeof record.code === 'string' ? record.code : undefined;
    const status = typeof record.status === 'number'
        ? record.status
        : typeof record.statusCode === 'number'
            ? record.statusCode
            : undefined;

    return {
        errorMessage: redactPurchaseToken(message, purchaseToken),
        ...(code ? { errorCode: code } : {}),
        ...(status ? { errorStatus: status } : {}),
    };
}

function sanitizeGoogleError(
    error: unknown,
    purchaseToken: string
): { errorMessage: string; errorCode?: string; errorStatus?: number } {
    const record = isRecord(error) ? error : {};
    const message = typeof record.message === 'string' ? record.message : 'Unknown Google Play error';
    const code = typeof record.code === 'string'
        ? record.code
        : typeof record.code === 'number'
            ? String(record.code)
            : undefined;
    const status = typeof record.status === 'number'
        ? record.status
        : typeof record.statusCode === 'number'
            ? record.statusCode
            : undefined;

    return {
        errorMessage: redactPurchaseToken(message, purchaseToken),
        ...(code ? { errorCode: code } : {}),
        ...(status ? { errorStatus: status } : {}),
    };
}

function googleReadHttpsError(error: unknown): HttpsError {
    const record = isRecord(error) ? error : {};
    const status = typeof record.status === 'number'
        ? record.status
        : typeof record.statusCode === 'number'
            ? record.statusCode
            : undefined;

    if (status === 404 || status === 410) {
        return new HttpsError('failed-precondition', 'Google Play subscription could not be verified.');
    }

    return new HttpsError('unavailable', 'Google Play subscription verification unavailable.');
}

function redactPurchaseToken(value: string, purchaseToken: string): string {
    return purchaseToken ? value.split(purchaseToken).join('[redacted]') : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object';
}

function hashGooglePlayAccountId(accountId: string): string {
    return createHash('sha256').update(accountId).digest('hex');
}

function newestActivePlus(snapshots: EntitlementSnapshot[]): EntitlementSnapshot | undefined {
    return snapshots
        .filter((snapshot) => snapshot.tier === 'plus' && snapshot.status === 'active')
        .sort((a, b) => Date.parse(b.expiryTime ?? '0') - Date.parse(a.expiryTime ?? '0'))[0];
}

function toVerifiedPurchaseRecord(
    input: VerifiedGoogleSubscriptionInput,
    google: GoogleSubscriptionV2,
    snapshot: EntitlementSnapshot
): VerifiedPurchaseRecord {
    return {
        productId: input.productId,
        packageName: input.packageName,
        orderId: google.latestOrderId ?? null,
        subscriptionState: google.subscriptionState ?? 'SUBSCRIPTION_STATE_UNSPECIFIED',
        expiryTime: snapshot.expiryTime,
        autoRenewing: snapshot.autoRenewing,
        billingHealth: snapshot.billingHealth,
        acknowledgementState: google.acknowledgementState ?? null,
        source: 'google_play',
        lastVerifiedAt: snapshot.lastVerifiedAt ?? new Date().toISOString(),
        verifiedBy: 'server',
    };
}
