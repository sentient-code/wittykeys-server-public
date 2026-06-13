import {
    createSubscriptionEntitlementStore,
    hashPurchaseToken,
} from '../../src/subscriptions/subscriptionEntitlementStore';

function createMemoryFirestore() {
    const data = new Map<string, unknown>();

    const doc = (path: string) => ({
        id: path.split('/').pop(),
        path,
        get: jest.fn(async () => ({
            exists: data.has(path),
            data: () => data.get(path),
        })),
        set: jest.fn(async (value: unknown) => {
            data.set(path, value);
        }),
        delete: jest.fn(async () => {
            data.delete(path);
        }),
    });

    return {
        data,
        doc,
        collection: (collectionId: string) => ({
            where: (field: string, operator: string, value: unknown) => ({
                limit: (_limit: number) => ({
                    get: jest.fn(async () => {
                        const docs = Array.from(data.entries())
                            .filter(([path, record]) => {
                                const segments = path.split('/');
                                return segments.length === 2
                                    && segments[0] === collectionId
                                    && Boolean(record)
                                    && typeof record === 'object'
                                    && (record as Record<string, unknown>)[field] === value
                                    && operator === '==';
                            })
                            .map(([path, record]) => ({
                                ref: { path },
                                data: () => record,
                            }));
                        return {
                            empty: docs.length === 0,
                            docs,
                        };
                    }),
                }),
            }),
            doc,
        }),
        collectionGroup: (collectionId: string) => ({
            where: (field: string, operator: string, value: unknown) => ({
                limit: (_limit: number) => ({
                    get: jest.fn(async () => {
                        const docs = Array.from(data.entries())
                            .filter(([path, record]) => {
                                const segments = path.split('/');
                                return segments[segments.length - 2] === collectionId
                                    && Boolean(record)
                                    && typeof record === 'object'
                                    && (record as Record<string, unknown>)[field] === value
                                    && operator === '==';
                            })
                            .map(([path, record]) => ({
                                ref: { path },
                                data: () => record,
                            }));
                        return {
                            empty: docs.length === 0,
                            docs,
                        };
                    }),
                }),
            }),
        }),
    };
}

describe('subscription entitlement store', () => {
    it('hashes purchase tokens as sha256 hex without exposing raw tokens', () => {
        const hash = hashPurchaseToken('raw-token');

        expect(hash).toBe('34d328009b123fbbb0dc93f18b3e6de1ecf7b1a5783c33dff7ffe1926f09e943');
        expect(hash).toMatch(/^[a-f0-9]{64}$/);
        expect(hash).not.toContain('raw-token');
        expect(hashPurchaseToken('raw-token')).toBe(hash);
        expect(hashPurchaseToken('different-token')).not.toBe(hash);
    });

    it('stores receipts under hashed purchase-token document IDs', async () => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);
        const rawPurchaseToken = 'raw-token';
        const tokenHash = hashPurchaseToken(rawPurchaseToken);

        await store.saveVerifiedPurchase('user-123', rawPurchaseToken, {
            productId: 'monthly_standard',
            packageName: 'project.witty.keys',
            orderId: 'GPA.1234-5678-9012-34567',
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            expiryTime: '2099-01-01T00:00:00Z',
            autoRenewing: true,
            acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
            source: 'google_play',
            lastVerifiedAt: '2026-05-16T00:00:00Z',
            verifiedBy: 'server',
        });

        expect(firestore.data.has(`users/user-123/purchaseReceipts/${tokenHash}`)).toBe(true);
        expect(firestore.data.has(`users/user-123/purchaseReceipts/${rawPurchaseToken}`)).toBe(false);
        expect(JSON.stringify([...firestore.data.values()])).not.toContain(rawPurchaseToken);
    });

    it('keeps raw purchase tokens outside the verified purchase record payload', async () => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);
        const rawPurchaseToken = 'raw-token';

        await store.saveVerifiedPurchase('user-123', rawPurchaseToken, {
            productId: 'monthly_standard',
            packageName: 'project.witty.keys',
            orderId: 'GPA.1234-5678-9012-34567',
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            expiryTime: '2099-01-01T00:00:00Z',
            autoRenewing: true,
            acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
            source: 'google_play',
            lastVerifiedAt: '2026-05-16T00:00:00Z',
            verifiedBy: 'server',
        });

        const stored = firestore.data.get(`users/user-123/purchaseReceipts/${hashPurchaseToken(rawPurchaseToken)}`);
        expect(stored).toEqual(expect.objectContaining({
            productId: 'monthly_standard',
            purchaseTokenHash: hashPurchaseToken(rawPurchaseToken),
        }));
        expect(JSON.stringify(stored)).not.toContain(rawPurchaseToken);
    });

    it('returns free snapshot when no entitlement exists', async () => {
        const store = createSubscriptionEntitlementStore(createMemoryFirestore());

        const snapshot = await store.getCurrentEntitlement('user-without-plus');

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'free',
            status: 'unknown',
            allowanceDisplay: '20/day',
            verifiedBy: 'server',
        }));
    });

    it('returns canonical free snapshot when stored entitlement is corrupt', async () => {
        const firestore = createMemoryFirestore();
        firestore.data.set('users/user-123/entitlement/current', {
            tier: 'plus',
            status: 'definitely-active',
            allowanceDisplay: 'Everything',
            source: 'google_play',
            productId: 'yearly_standard',
            expiryTime: '2099-01-01T00:00:00Z',
            autoRenewing: true,
            lastVerifiedAt: '2026-05-16T00:00:00Z',
            verifiedBy: 'server',
        });
        const store = createSubscriptionEntitlementStore(firestore);

        const snapshot = await store.getCurrentEntitlement('user-123');

        expect(snapshot).toEqual({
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
        });
    });

    it('persists current active entitlement without raw purchase tokens', async () => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);

        await store.saveCurrentEntitlement('user-123', {
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
            source: 'google_play',
            productId: 'yearly_standard',
            expiryTime: '2099-01-01T00:00:00Z',
            autoRenewing: true,
            lastVerifiedAt: new Date('2026-05-16T00:00:00Z'),
            billingHealth: 'payment_declined',
            verifiedBy: 'server',
            purchaseToken: 'raw-token',
        });

        const stored = firestore.data.get('users/user-123/entitlement/current');
        expect(stored).toEqual(expect.objectContaining({
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
            billingHealth: 'payment_declined',
            verifiedBy: 'server',
        }));
        expect(JSON.stringify(stored)).not.toContain('raw-token');
    });

    it('stores Google Play account mappings by hashed account id without raw identifiers', async () => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);
        const accountId = 'test-user-123';
        const accountIdHash = hashPurchaseToken(accountId);

        await store.saveGooglePlayAccountMapping('user-123', accountId);

        const stored = firestore.data.get(`googlePlayAccounts/${accountIdHash}`);
        expect(stored).toEqual(expect.objectContaining({
            uid: 'user-123',
            accountIdHash,
            source: 'google_play',
            lastSeenAt: expect.any(String),
        }));
        expect(JSON.stringify(stored)).not.toContain(accountId);
    });

    it('looks up uid from server-owned Google Play account mapping', async () => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);
        const accountId = 'test-user-123';
        firestore.data.set(`googlePlayAccounts/${hashPurchaseToken(accountId)}`, {
            uid: 'user-123',
            accountIdHash: hashPurchaseToken(accountId),
            source: 'google_play',
            lastSeenAt: '2026-05-16T00:00:00Z',
        });

        await expect(store.getUidForGooglePlayAccountId(accountId)).resolves.toBe('user-123');
        await expect(store.getUidForGooglePlayAccountId('missing-account')).resolves.toBeNull();
    });

    it('stores and looks up global purchase-token mappings without raw purchase tokens', async () => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);
        const rawPurchaseToken = 'raw-play-token';
        const tokenHash = hashPurchaseToken(rawPurchaseToken);

        await store.saveVerifiedPurchase('user-123', rawPurchaseToken, {
            productId: 'monthly_standard',
            packageName: 'project.witty.keys',
            orderId: 'GPA.1234',
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            expiryTime: '2099-01-01T00:00:00Z',
            autoRenewing: true,
            billingHealth: 'healthy',
            acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
            source: 'google_play',
            lastVerifiedAt: '2026-05-16T00:00:00Z',
            verifiedBy: 'server',
        });

        expect(firestore.data.get(`googlePlayPurchaseTokens/${tokenHash}`)).toEqual(expect.objectContaining({
            uid: 'user-123',
            purchaseTokenHash: tokenHash,
            productId: 'monthly_standard',
            source: 'google_play',
        }));
        await expect(store.getUidForPurchaseToken(rawPurchaseToken)).resolves.toBe('user-123');
        await expect(store.getUidForPurchaseToken('missing-token')).resolves.toBeNull();
        expect(JSON.stringify(Array.from(firestore.data.entries()))).not.toContain(rawPurchaseToken);
    });

    it('looks up legacy per-user purchase receipt when global purchase-token mapping is absent', async () => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);
        const rawPurchaseToken = 'legacy-token';
        const tokenHash = hashPurchaseToken(rawPurchaseToken);
        firestore.data.set(`users/legacy-user/purchaseReceipts/${tokenHash}`, {
            purchaseTokenHash: tokenHash,
            productId: 'monthly_standard',
            packageName: 'project.witty.keys',
            source: 'google_play',
            lastVerifiedAt: '2026-05-16T00:00:00Z',
        });

        await expect(store.getUidForPurchaseToken(rawPurchaseToken)).resolves.toBe('legacy-user');
    });

    it('looks up legacy subscription documents that still store raw Play purchase tokens', async () => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);
        const rawPurchaseToken = 'legacy-raw-token';
        firestore.data.set('subscriptions/sub-1', {
            purchase_token: rawPurchaseToken,
            user_id: 'legacy-subscription-user',
            status: 'ACTIVE',
        });

        await expect(store.getUidForPurchaseToken(rawPurchaseToken)).resolves.toBe('legacy-subscription-user');
    });

    it.each(['', ' ', 'user/123'])('rejects unsafe uid "%s" before building Firestore paths', async (unsafeUid) => {
        const firestore = createMemoryFirestore();
        const store = createSubscriptionEntitlementStore(firestore);

        await expect(store.getCurrentEntitlement(unsafeUid)).rejects.toThrow(/uid/i);
        await expect(store.clearCurrentEntitlement(unsafeUid)).rejects.toThrow(/uid/i);
        await expect(store.saveCurrentEntitlement(unsafeUid, {
            tier: 'free',
            status: 'unknown',
            source: 'none',
            productId: null,
            expiryTime: null,
            autoRenewing: false,
            allowanceDisplay: '20/day',
            lastVerifiedAt: null,
            verifiedBy: 'server',
        })).rejects.toThrow(/uid/i);
        await expect(store.saveVerifiedPurchase(unsafeUid, 'raw-token', {
            productId: 'monthly_standard',
            packageName: 'project.witty.keys',
            orderId: 'GPA.1234-5678-9012-34567',
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            expiryTime: '2099-01-01T00:00:00Z',
            autoRenewing: true,
            acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
            source: 'google_play',
            lastVerifiedAt: '2026-05-16T00:00:00Z',
            verifiedBy: 'server',
        })).rejects.toThrow(/uid/i);
        expect(firestore.data.size).toBe(0);
    });
});
