import { createHash } from 'crypto';
import * as admin from 'firebase-admin';
import {
    AllowanceDisplay,
    BillingHealth,
    EntitlementSnapshot,
    EntitlementSource,
    EntitlementStatus,
    EntitlementTier,
    EntitlementVerifier,
    VerifiedPurchaseRecord,
} from './entitlementTypes';

type FirestoreLike = {
    doc?: (path: string) => DocumentReferenceLike;
    collection?: (path: string) => CollectionReferenceLike;
    collectionGroup?: (collectionId: string) => QueryLike;
};

type CollectionReferenceLike = {
    doc: (path: string) => DocumentReferenceLike;
    collection?: (path: string) => CollectionReferenceLike;
    where?: (fieldPath: string, opStr: string, value: unknown) => QueryLike;
    limit?: (limit: number) => QueryLike;
    get?: () => Promise<QuerySnapshotLike>;
};

type DocumentReferenceLike = {
    collection?: (path: string) => CollectionReferenceLike;
    get: () => Promise<DocumentSnapshotLike>;
    set: (value: Record<string, unknown>) => Promise<unknown>;
    delete?: () => Promise<unknown>;
};

type DocumentSnapshotLike = {
    exists: boolean;
    data: () => unknown;
};

type QueryLike = {
    where: (fieldPath: string, opStr: string, value: unknown) => QueryLike;
    limit: (limit: number) => QueryLike;
    get: () => Promise<QuerySnapshotLike>;
};

type QuerySnapshotLike = {
    empty: boolean;
    docs: QueryDocumentSnapshotLike[];
};

type QueryDocumentSnapshotLike = {
    ref?: { path?: string };
    data: () => unknown;
};

export interface SubscriptionEntitlementStore {
    saveVerifiedPurchase(uid: string, purchaseToken: string, receipt: VerifiedPurchaseRecord): Promise<void>;
    saveCurrentEntitlement(uid: string, snapshot: EntitlementSnapshot): Promise<void>;
    getCurrentEntitlement(uid: string): Promise<EntitlementSnapshot>;
    clearCurrentEntitlement(uid: string): Promise<EntitlementSnapshot>;
    saveGooglePlayAccountMapping(uid: string, accountId: string): Promise<void>;
    getUidForGooglePlayAccountId(accountId: string): Promise<string | null>;
    getUidForPurchaseToken(purchaseToken: string): Promise<string | null>;
}

export function hashPurchaseToken(purchaseToken: string): string {
    return createHash('sha256').update(purchaseToken).digest('hex');
}

export function createSubscriptionEntitlementStore(firestoreLike?: FirestoreLike): SubscriptionEntitlementStore {
    const firestore = firestoreLike ?? admin.firestore();

    return {
        async saveVerifiedPurchase(uid: string, purchaseToken: string, receipt: VerifiedPurchaseRecord): Promise<void> {
            assertSafeUid(uid);
            if (!purchaseToken || purchaseToken.trim().length === 0) {
                throw new Error('Cannot save verified purchase without a purchase token.');
            }

            const purchaseTokenHash = hashPurchaseToken(purchaseToken);
            await doc(firestore, `users/${uid}/purchaseReceipts/${purchaseTokenHash}`).set({
                ...stripPurchaseToken(receipt),
                purchaseTokenHash,
            });
            await doc(firestore, `googlePlayPurchaseTokens/${purchaseTokenHash}`).set({
                uid,
                purchaseTokenHash,
                productId: receipt.productId,
                packageName: receipt.packageName,
                source: 'google_play',
                lastSeenAt: new Date().toISOString(),
            });
        },

        async saveCurrentEntitlement(uid: string, snapshot: EntitlementSnapshot): Promise<void> {
            assertSafeUid(uid);
            await doc(firestore, `users/${uid}/entitlement/current`).set(stripPurchaseToken(snapshot));
        },

        async getCurrentEntitlement(uid: string): Promise<EntitlementSnapshot> {
            assertSafeUid(uid);
            const snapshot = await doc(firestore, `users/${uid}/entitlement/current`).get();
            if (!snapshot.exists) {
                return createFreeEntitlementSnapshot();
            }

            return normalizeEntitlementSnapshot(snapshot.data());
        },

        async clearCurrentEntitlement(uid: string): Promise<EntitlementSnapshot> {
            assertSafeUid(uid);
            const freeSnapshot = createFreeEntitlementSnapshot();
            await doc(firestore, `users/${uid}/entitlement/current`).set(stripPurchaseToken(freeSnapshot));
            return freeSnapshot;
        },

        async saveGooglePlayAccountMapping(uid: string, accountId: string): Promise<void> {
            assertSafeUid(uid);
            assertSafeAccountId(accountId);
            const accountIdHash = hashPurchaseToken(accountId);
            await doc(firestore, `googlePlayAccounts/${accountIdHash}`).set({
                uid,
                accountIdHash,
                lastSeenAt: new Date().toISOString(),
                source: 'google_play',
            });
        },

        async getUidForGooglePlayAccountId(accountId: string): Promise<string | null> {
            assertSafeAccountId(accountId);
            const accountIdHash = hashPurchaseToken(accountId);
            const snapshot = await doc(firestore, `googlePlayAccounts/${accountIdHash}`).get();
            if (!snapshot.exists) {
                return null;
            }

            const data = toRecord(snapshot.data());
            return typeof data.uid === 'string' && data.uid.trim().length > 0 ? data.uid : null;
        },

        async getUidForPurchaseToken(purchaseToken: string): Promise<string | null> {
            assertSafePurchaseToken(purchaseToken);
            const purchaseTokenHash = hashPurchaseToken(purchaseToken);
            const snapshot = await doc(firestore, `googlePlayPurchaseTokens/${purchaseTokenHash}`).get();
            if (snapshot.exists) {
                const data = toRecord(snapshot.data());
                return typeof data.uid === 'string' && data.uid.trim().length > 0 ? data.uid : null;
            }

            return await findUidFromLegacyPurchaseReceipt(firestore, purchaseTokenHash)
                ?? await findUidFromLegacySubscriptionDocument(firestore, purchaseToken);
        },
    };
}

export function createFreeEntitlementSnapshot(): EntitlementSnapshot {
    return {
        tier: 'free',
        status: 'unknown',
        source: 'none',
        productId: null,
        expiryTime: null,
        autoRenewing: false,
        allowanceDisplay: '20/day',
        billingHealth: 'healthy',
        lastVerifiedAt: null,
        verifiedBy: 'server',
    };
}

function normalizeEntitlementSnapshot(value: unknown): EntitlementSnapshot {
    const record = toRecord(value);
    if (
        !isEntitlementTier(record.tier)
        || !isEntitlementStatus(record.status)
        || !isEntitlementSource(record.source)
        || !isAllowanceDisplay(record.allowanceDisplay)
        || !isEntitlementVerifier(record.verifiedBy)
    ) {
        return createFreeEntitlementSnapshot();
    }

    return {
        tier: record.tier,
        status: record.status,
        source: record.source,
        productId: nullableString(record.productId),
        expiryTime: nullableString(record.expiryTime),
        autoRenewing: typeof record.autoRenewing === 'boolean' ? record.autoRenewing : false,
        allowanceDisplay: record.allowanceDisplay,
        billingHealth: isBillingHealth(record.billingHealth) ? record.billingHealth : 'healthy',
        lastVerifiedAt: nullableString(record.lastVerifiedAt),
        verifiedBy: record.verifiedBy,
    };
}

function doc(firestore: FirestoreLike, path: string): DocumentReferenceLike {
    if (firestore.doc) {
        return firestore.doc(path);
    }

    if (!firestore.collection) {
        throw new Error('Firestore implementation must expose doc(path) or collection(...).doc(...).');
    }

    const [rootCollection, rootDoc, childCollection, childDoc] = path.split('/');
    if (!rootCollection || !rootDoc) {
        throw new Error(`Unsupported Firestore document path: ${path}`);
    }
    if (!childCollection && !childDoc) {
        return firestore.collection(rootCollection).doc(rootDoc);
    }
    if (!childCollection || !childDoc) {
        throw new Error(`Unsupported Firestore document path: ${path}`);
    }

    return firestore
        .collection(rootCollection)
        .doc(rootDoc)
        .collection?.(childCollection)
        .doc(childDoc) ?? failMissingNestedCollection(path);
}

function stripPurchaseToken(value: object): Record<string, unknown> {
    const { purchaseToken: _purchaseToken, ...rest } = value as Record<string, unknown>;
    return rest;
}

function toRecord(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object') {
        return stripPurchaseToken(value);
    }

    return {};
}

function failMissingNestedCollection(path: string): never {
    throw new Error(`Firestore document reference cannot resolve nested collection path: ${path}`);
}

function assertSafeUid(uid: string): void {
    if (uid.trim().length === 0 || uid.includes('/')) {
        throw new Error('Invalid uid for subscription entitlement storage.');
    }
}

function assertSafeAccountId(accountId: string): void {
    if (accountId.trim().length === 0 || accountId.includes('/')) {
        throw new Error('Invalid Google Play account identifier for subscription entitlement storage.');
    }
}

function assertSafePurchaseToken(purchaseToken: string): void {
    if (purchaseToken.trim().length === 0) {
        throw new Error('Invalid purchase token for subscription entitlement storage.');
    }
}

async function findUidFromLegacyPurchaseReceipt(
    firestore: FirestoreLike,
    purchaseTokenHash: string
): Promise<string | null> {
    if (!firestore.collectionGroup) {
        return null;
    }

    let snapshot: QuerySnapshotLike;
    try {
        snapshot = await firestore
            .collectionGroup('purchaseReceipts')
            .where('purchaseTokenHash', '==', purchaseTokenHash)
            .limit(1)
            .get();
    } catch (_error) {
        return null;
    }

    if (snapshot.empty || snapshot.docs.length === 0) {
        return null;
    }

    return uidFromPurchaseReceiptPath(snapshot.docs[0].ref?.path);
}

function uidFromPurchaseReceiptPath(path: string | undefined): string | null {
    if (!path) {
        return null;
    }
    const segments = path.split('/');
    if (segments.length < 4 || segments[0] !== 'users' || segments[2] !== 'purchaseReceipts') {
        return null;
    }
    const uid = segments[1];
    return uid && !uid.includes('/') ? uid : null;
}

async function findUidFromLegacySubscriptionDocument(
    firestore: FirestoreLike,
    purchaseToken: string
): Promise<string | null> {
    if (!firestore.collection) {
        return null;
    }

    const subscriptions = firestore.collection('subscriptions');
    if (!subscriptions.where) {
        return null;
    }

    let snapshot: QuerySnapshotLike;
    try {
        snapshot = await subscriptions
            .where('purchase_token', '==', purchaseToken)
            .limit(1)
            .get();
    } catch (_error) {
        return null;
    }

    if (snapshot.empty || snapshot.docs.length === 0) {
        return null;
    }

    const data = toRecord(snapshot.docs[0].data());
    return typeof data.user_id === 'string' && data.user_id.trim().length > 0
        ? data.user_id.trim()
        : null;
}

function nullableString(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

function isEntitlementTier(value: unknown): value is EntitlementTier {
    return value === 'free' || value === 'plus';
}

function isEntitlementStatus(value: unknown): value is EntitlementStatus {
    return value === 'active'
        || value === 'pending'
        || value === 'expired'
        || value === 'canceled'
        || value === 'unknown';
}

function isEntitlementSource(value: unknown): value is EntitlementSource {
    return value === 'google_play' || value === 'none';
}

function isEntitlementVerifier(value: unknown): value is EntitlementVerifier {
    return value === 'server' || value === 'none';
}

function isAllowanceDisplay(value: unknown): value is AllowanceDisplay {
    return value === '20/day' || value === 'Unlimited';
}

function isBillingHealth(value: unknown): value is BillingHealth {
    return value === 'healthy' || value === 'payment_declined' || value === 'payment_pending';
}
