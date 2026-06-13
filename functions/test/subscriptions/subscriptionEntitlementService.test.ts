import {
    createSubscriptionEntitlementService,
    deriveAllowedGooglePlayAccountIdentifiers,
    isAllowedProductId,
    mapGoogleSubscriptionToEntitlement,
} from '../../src/subscriptions/subscriptionEntitlementService';
import { logger } from 'firebase-functions';
import { GoogleSubscriptionClient } from '../../src/subscriptions/googlePlaySubscriptionClient';
import { SubscriptionEntitlementStore } from '../../src/subscriptions/subscriptionEntitlementStore';

const uid = 'test-user-123';
const packageName = 'project.witty.keys';
const productId = 'monthly_standard';
const yearlyProductId = 'yearly_standard';
const purchaseToken = 'token-active-1';
const verifiedAt = new Date('2026-05-16T00:00:00Z');
const authIdentity = {
    uid,
    email: 'test-user@example.com',
    phoneNumber: '+15555550123',
};

function activeGoogleResponse(expiryTime = '2099-01-01T00:00:00Z', accountId = uid) {
    return {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
        latestOrderId: 'GPA.1234-5678-9012-34567',
        externalAccountIdentifiers: {
            obfuscatedExternalAccountId: accountId,
        },
        lineItems: [{
            productId,
            expiryTime,
            autoRenewingPlan: { autoRenewEnabled: true },
        }],
    };
}

function activeLegacyGoogleResponseWithoutAccountId(expiryTime = '2099-01-01T00:00:00Z') {
    return {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        latestOrderId: 'GPA.5555-6666-7777-88888',
        lineItems: [{
            productId,
            expiryTime,
            autoRenewingPlan: { autoRenewEnabled: true },
        }],
    };
}

function activeMismatchedGoogleResponse(expiryTime = '2099-01-01T00:00:00Z') {
    return {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
        latestOrderId: 'GPA.2468-1357-9012-34567',
        externalAccountIdentifiers: {
            obfuscatedExternalAccountId: uid,
        },
        lineItems: [{
            productId: yearlyProductId,
            expiryTime,
            autoRenewingPlan: { autoRenewEnabled: true },
        }],
    };
}

function activeWithoutLineItemsGoogleResponse(lineItems: [] | null = []) {
    return {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
        latestOrderId: 'GPA.1122-3344-5566-77889',
        externalAccountIdentifiers: {
            obfuscatedExternalAccountId: uid,
        },
        lineItems,
    };
}

function expiredGoogleResponse() {
    return {
        subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        latestOrderId: 'GPA.9876-5432-1098-76543',
        externalAccountIdentifiers: {
            obfuscatedExternalAccountId: uid,
        },
        lineItems: [{
            productId,
            expiryTime: '2026-01-01T00:00:00Z',
            autoRenewingPlan: { autoRenewEnabled: false },
        }],
    };
}

function createMockStore(
    overrides: Partial<jest.Mocked<SubscriptionEntitlementStore>> = {}
): jest.Mocked<SubscriptionEntitlementStore> {
    return {
        saveVerifiedPurchase: jest.fn().mockResolvedValue(undefined),
        saveCurrentEntitlement: jest.fn().mockResolvedValue(undefined),
        getCurrentEntitlement: jest.fn(),
        clearCurrentEntitlement: jest.fn(),
        saveGooglePlayAccountMapping: jest.fn().mockResolvedValue(undefined),
        getUidForGooglePlayAccountId: jest.fn(),
        getUidForPurchaseToken: jest.fn(),
        ...overrides,
    };
}

describe('subscription entitlement service', () => {
    it('accepts only WittyKeys Play subscription product IDs', () => {
        expect(isAllowedProductId(productId)).toBe(true);
        expect(isAllowedProductId(yearlyProductId)).toBe(true);
        expect(isAllowedProductId('debug_free_plus')).toBe(false);
        expect(isAllowedProductId('monthly_premium')).toBe(false);
        expect(isAllowedProductId('')).toBe(false);
    });

    it('maps active Play subscription to plus active entitlement', () => {
        const snapshot = mapGoogleSubscriptionToEntitlement({
            uid,
            packageName,
            productId,
            purchaseToken,
            google: activeGoogleResponse(),
            verifiedAt,
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
            productId,
            source: 'google_play',
            verifiedBy: 'server',
            expiryTime: '2099-01-01T00:00:00Z',
            autoRenewing: true,
        }));
        expect(JSON.stringify(snapshot)).not.toContain(purchaseToken);
    });

    it('keeps grace period active but marks billing health as payment declined', () => {
        const snapshot = mapGoogleSubscriptionToEntitlement({
            uid,
            packageName,
            productId,
            purchaseToken,
            verifiedAt,
            google: {
                ...activeGoogleResponse(),
                subscriptionState: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
            },
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
            billingHealth: 'payment_declined',
        }));
    });

    it('does not grant plus while purchase is pending', () => {
        const snapshot = mapGoogleSubscriptionToEntitlement({
            uid,
            packageName,
            productId,
            purchaseToken,
            verifiedAt,
            google: {
                subscriptionState: 'SUBSCRIPTION_STATE_PENDING',
                acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
                lineItems: [{ productId }],
            },
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'free',
            status: 'pending',
            allowanceDisplay: '20/day',
            billingHealth: 'payment_pending',
            verifiedBy: 'server',
        }));
    });

    it('maps expired Play subscriptions to free expired entitlement', () => {
        const snapshot = mapGoogleSubscriptionToEntitlement({
            uid,
            packageName,
            productId,
            purchaseToken,
            google: expiredGoogleResponse(),
            verifiedAt,
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'free',
            status: 'expired',
            allowanceDisplay: '20/day',
            productId,
            verifiedBy: 'server',
        }));
    });

    it('keeps canceled subscriptions active until their expiry time', () => {
        const snapshot = mapGoogleSubscriptionToEntitlement({
            uid,
            packageName,
            productId,
            purchaseToken,
            verifiedAt,
            google: {
                subscriptionState: 'SUBSCRIPTION_STATE_CANCELED',
                acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
                lineItems: [{
                    productId,
                    expiryTime: '2099-01-01T00:00:00Z',
                    autoRenewingPlan: { autoRenewEnabled: false },
                }],
            },
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
            autoRenewing: false,
        }));
    });

    it('maps canceled subscriptions after expiry to free canceled entitlement', () => {
        const snapshot = mapGoogleSubscriptionToEntitlement({
            uid,
            packageName,
            productId,
            purchaseToken,
            verifiedAt,
            google: {
                subscriptionState: 'SUBSCRIPTION_STATE_CANCELED',
                acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
                lineItems: [{
                    productId,
                    expiryTime: '2026-01-01T00:00:00Z',
                    autoRenewingPlan: { autoRenewEnabled: false },
                }],
            },
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'free',
            status: 'canceled',
            allowanceDisplay: '20/day',
        }));
    });

    it('rejects invalid products before verifying with Google Play', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn(),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await expect(service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId: 'debug_free_plus',
            purchaseToken,
        })).rejects.toThrow(/product/i);

        expect(googleClient.getSubscription).not.toHaveBeenCalled();
        expect(store.saveVerifiedPurchase).not.toHaveBeenCalled();
    });

    it('verifies active purchases, acknowledges pending Google receipts, and persists plus entitlement', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeGoogleResponse()),
            acknowledgeSubscription: jest.fn().mockResolvedValue(undefined),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        const snapshot = await service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId,
            purchaseToken,
        });

        expect(googleClient.getSubscription).toHaveBeenCalledWith(packageName, productId, purchaseToken);
        expect(googleClient.acknowledgeSubscription).toHaveBeenCalledWith(packageName, productId, purchaseToken);
        expect(store.saveVerifiedPurchase).toHaveBeenCalledWith(
            uid,
            purchaseToken,
            expect.objectContaining({ productId })
        );
        expect(JSON.stringify(store.saveVerifiedPurchase.mock.calls[0][2])).not.toContain(purchaseToken);
        expect(store.saveCurrentEntitlement).toHaveBeenCalledWith(
            uid,
            expect.objectContaining({
                tier: 'plus',
                status: 'active',
                allowanceDisplay: 'Unlimited',
                verifiedBy: 'server',
            })
        );
        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
        }));
        expect(store.saveGooglePlayAccountMapping).toHaveBeenCalledWith(uid, uid);
    });

    it('still returns plus active and saves current entitlement when acknowledgement fails', async () => {
        const loggerWarn = jest.spyOn(logger, 'warn').mockImplementation();
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeGoogleResponse()),
            acknowledgeSubscription: jest.fn().mockRejectedValue(new Error('ack failed')),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        const snapshot = await service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId,
            purchaseToken,
        });

        expect(loggerWarn).toHaveBeenCalledWith(
            expect.stringMatching(/acknowledge/i),
            expect.objectContaining({ packageName, productId })
        );
        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
        }));
        expect(googleClient.acknowledgeSubscription).toHaveBeenCalledWith(packageName, productId, purchaseToken);
        expect(store.saveVerifiedPurchase).toHaveBeenCalledWith(
            uid,
            purchaseToken,
            expect.objectContaining({ productId })
        );
        expect(JSON.stringify(store.saveVerifiedPurchase.mock.calls[0][2])).not.toContain(purchaseToken);
        expect(store.saveCurrentEntitlement).toHaveBeenCalledWith(
            uid,
            expect.objectContaining({
                tier: 'plus',
                status: 'active',
            })
        );
    });

    it('logs acknowledgement failures without leaking purchase tokens from error objects', async () => {
        const loggerWarn = jest.spyOn(logger, 'warn').mockImplementation();
        const consoleWarn = jest.spyOn(console, 'warn').mockImplementation();
        const consoleError = jest.spyOn(console, 'error').mockImplementation();
        const leakingError = Object.assign(new Error(`ack failed for ${purchaseToken}`), {
            code: 'E_ACK',
            status: 500,
            config: {
                url: `https://androidpublisher.googleapis.com/token/${purchaseToken}:acknowledge`,
            },
        });
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeGoogleResponse()),
            acknowledgeSubscription: jest.fn().mockRejectedValue(leakingError),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId,
            purchaseToken,
        });

        expect(JSON.stringify(loggerWarn.mock.calls)).not.toContain(purchaseToken);
        expect(JSON.stringify(consoleWarn.mock.calls)).not.toContain(purchaseToken);
        expect(JSON.stringify(consoleError.mock.calls)).not.toContain(purchaseToken);
        expect(loggerWarn).toHaveBeenCalledWith(
            expect.stringMatching(/acknowledge/i),
            expect.objectContaining({
                packageName,
                productId,
                errorMessage: expect.any(String),
                errorCode: 'E_ACK',
                errorStatus: 500,
            })
        );
        expect(loggerWarn.mock.calls[0][1]).not.toHaveProperty('error');

        loggerWarn.mockRestore();
        consoleWarn.mockRestore();
        consoleError.mockRestore();
    });

    it('derives allowed Google Play account identifiers from authenticated identity raw and sha256 values', () => {
        const allowed = deriveAllowedGooglePlayAccountIdentifiers(authIdentity);

        expect(allowed).toContain(uid);
        expect(allowed).toContain('test-user@example.com');
        expect(allowed).toContain('+15555550123');
        expect(allowed).toContain('d51968617d0940d7b3ccc683394a40f9c40fb15d0fffde434303f97f918fb20d');
        expect(allowed).not.toContain('');
    });

    it('rejects verified Play purchases whose account id does not match authenticated identity', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeGoogleResponse('2099-01-01T00:00:00Z', 'other-user')),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await expect(service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId,
            purchaseToken,
        })).rejects.toMatchObject({ code: 'permission-denied' });

        expect(store.saveVerifiedPurchase).not.toHaveBeenCalled();
        expect(store.saveCurrentEntitlement).not.toHaveBeenCalled();
        expect(store.saveGooglePlayAccountMapping).not.toHaveBeenCalled();
    });

    it('accepts hashed auth identifiers and saves a server-owned Google Play account mapping', async () => {
        const hashedUid = deriveAllowedGooglePlayAccountIdentifiers(authIdentity)
            .find((identifier) => identifier !== uid && /^[a-f0-9]{64}$/.test(identifier));
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeGoogleResponse('2099-01-01T00:00:00Z', hashedUid)),
            acknowledgeSubscription: jest.fn().mockResolvedValue(undefined),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId,
            purchaseToken,
        });

        expect(store.saveGooglePlayAccountMapping).toHaveBeenCalledWith(uid, hashedUid);
    });

    it('sanitizes Google subscription read errors and does not leak purchase tokens to logs', async () => {
        const loggerWarn = jest.spyOn(logger, 'warn').mockImplementation();
        const leakingError = Object.assign(new Error(`get failed for ${purchaseToken}`), {
            code: 'E_GOOGLE',
            status: 503,
            config: {
                url: `https://androidpublisher.googleapis.com/token/${purchaseToken}`,
            },
        });
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockRejectedValue(leakingError),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await expect(service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId,
            purchaseToken,
        })).rejects.toMatchObject({ code: 'unavailable' });

        expect(JSON.stringify(loggerWarn.mock.calls)).not.toContain(purchaseToken);
        expect(loggerWarn).toHaveBeenCalledWith(
            expect.stringMatching(/Google Play subscription/i),
            expect.objectContaining({
                packageName,
                productId,
                errorMessage: expect.stringContaining('[redacted]'),
                errorCode: 'E_GOOGLE',
                errorStatus: 503,
            })
        );
        expect(loggerWarn.mock.calls[0][1]).not.toHaveProperty('error');

        loggerWarn.mockRestore();
    });

    it('rejects Google responses whose line items do not match the requested product before saving', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeMismatchedGoogleResponse()),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await expect(service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId,
            purchaseToken,
        })).rejects.toThrow(/product mismatch/i);

        expect(googleClient.getSubscription).toHaveBeenCalledWith(packageName, productId, purchaseToken);
        expect(googleClient.acknowledgeSubscription).not.toHaveBeenCalled();
        expect(store.saveVerifiedPurchase).not.toHaveBeenCalled();
        expect(store.saveCurrentEntitlement).not.toHaveBeenCalled();
    });

    it.each([
        ['empty', []],
        ['null', null],
    ] as const)('rejects Google responses with %s line items before saving', async (_label, lineItems) => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeWithoutLineItemsGoogleResponse(lineItems)),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await expect(service.verifySubscriptionPurchase({
            uid,
            authIdentity,
            packageName,
            productId,
            purchaseToken,
        })).rejects.toThrow(/product mismatch/i);

        expect(googleClient.acknowledgeSubscription).not.toHaveBeenCalled();
        expect(store.saveVerifiedPurchase).not.toHaveBeenCalled();
        expect(store.saveCurrentEntitlement).not.toHaveBeenCalled();
    });

    it('returns free unknown entitlement when restore has no active purchases', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(expiredGoogleResponse()),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore({
            clearCurrentEntitlement: jest.fn().mockResolvedValue({
                tier: 'plus',
                status: 'active',
                allowanceDisplay: 'Unlimited',
                verifiedBy: 'server',
            }),
        });
        const service = createSubscriptionEntitlementService({ googleClient, store });

        const snapshot = await service.restoreSubscriptionPurchases({
            uid,
            authIdentity,
            packageName,
            purchases: [{ productId, purchaseToken }],
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'free',
            status: 'unknown',
            allowanceDisplay: '20/day',
        }));
        expect(googleClient.getSubscription).toHaveBeenCalledWith(packageName, productId, purchaseToken);
        expect(store.saveCurrentEntitlement).not.toHaveBeenCalledWith(
            uid,
            expect.objectContaining({
                tier: 'plus',
                status: 'active',
            })
        );
        expect(store.clearCurrentEntitlement).toHaveBeenCalledWith(uid);
    });

    it('restores legacy Play subscriptions without account identifiers when token is unclaimed', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeLegacyGoogleResponseWithoutAccountId()),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore({
            getUidForPurchaseToken: jest.fn().mockResolvedValue(null),
        });
        const service = createSubscriptionEntitlementService({ googleClient, store });

        const snapshot = await service.restoreSubscriptionPurchases({
            uid,
            authIdentity,
            packageName,
            purchases: [{ productId, purchaseToken }],
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'plus',
            status: 'active',
            allowanceDisplay: 'Unlimited',
        }));
        expect(store.getUidForPurchaseToken).toHaveBeenCalledWith(purchaseToken);
        expect(store.saveVerifiedPurchase).toHaveBeenCalledWith(
            uid,
            purchaseToken,
            expect.objectContaining({
                subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            })
        );
        expect(store.saveGooglePlayAccountMapping).not.toHaveBeenCalled();
        expect(store.saveCurrentEntitlement).toHaveBeenCalledWith(
            uid,
            expect.objectContaining({
                tier: 'plus',
                status: 'active',
            })
        );
    });

    it('blocks legacy Play restore when token was already claimed by another WittyKeys user', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeLegacyGoogleResponseWithoutAccountId()),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore({
            getUidForPurchaseToken: jest.fn().mockResolvedValue('other-user'),
        });
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await expect(service.restoreSubscriptionPurchases({
            uid,
            authIdentity,
            packageName,
            purchases: [{ productId, purchaseToken }],
        })).rejects.toMatchObject({ code: 'permission-denied' });

        expect(store.saveVerifiedPurchase).not.toHaveBeenCalled();
        expect(store.saveCurrentEntitlement).not.toHaveBeenCalled();
        expect(store.clearCurrentEntitlement).not.toHaveBeenCalled();
    });

    it('deduplicates restore purchases before reading from Google Play', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeGoogleResponse()),
            acknowledgeSubscription: jest.fn().mockResolvedValue(undefined),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await service.restoreSubscriptionPurchases({
            uid,
            authIdentity,
            packageName,
            purchases: [
                { productId, purchaseToken },
                { productId, purchaseToken },
            ],
        });

        expect(googleClient.getSubscription).toHaveBeenCalledTimes(1);
        expect(store.saveVerifiedPurchase).toHaveBeenCalledTimes(1);
    });

    it('rejects restore requests with more than five purchase entries', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn(),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await expect(service.restoreSubscriptionPurchases({
            uid,
            authIdentity,
            packageName,
            purchases: [
                { productId, purchaseToken: 'token-1' },
                { productId, purchaseToken: 'token-2' },
                { productId, purchaseToken: 'token-3' },
                { productId, purchaseToken: 'token-4' },
                { productId, purchaseToken: 'token-5' },
                { productId, purchaseToken: 'token-6' },
            ],
        })).rejects.toMatchObject({ code: 'invalid-argument' });

        expect(googleClient.getSubscription).not.toHaveBeenCalled();
    });

    it('rejects malformed restore entries before reading from Google Play', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn(),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore();
        const service = createSubscriptionEntitlementService({ googleClient, store });

        await expect(service.restoreSubscriptionPurchases({
            uid,
            authIdentity,
            packageName,
            purchases: [{ productId, purchaseToken: 123 }] as any,
        })).rejects.toMatchObject({ code: 'invalid-argument' });

        expect(googleClient.getSubscription).not.toHaveBeenCalled();
    });

    it('does not save plus active entitlement when restore receives mismatched Google product data', async () => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeMismatchedGoogleResponse()),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore({
            clearCurrentEntitlement: jest.fn().mockResolvedValue({
                tier: 'plus',
                status: 'active',
                allowanceDisplay: 'Unlimited',
                verifiedBy: 'server',
            }),
        });
        const service = createSubscriptionEntitlementService({ googleClient, store });

        const snapshot = await service.restoreSubscriptionPurchases({
            uid,
            authIdentity,
            packageName,
            purchases: [{ productId, purchaseToken }],
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'free',
            status: 'unknown',
            allowanceDisplay: '20/day',
        }));
        expect(googleClient.getSubscription).toHaveBeenCalledWith(packageName, productId, purchaseToken);
        expect(googleClient.acknowledgeSubscription).not.toHaveBeenCalled();
        expect(store.saveVerifiedPurchase).not.toHaveBeenCalled();
        expect(store.saveCurrentEntitlement).not.toHaveBeenCalledWith(
            uid,
            expect.objectContaining({
                tier: 'plus',
                status: 'active',
            })
        );
        expect(store.clearCurrentEntitlement).toHaveBeenCalledWith(uid);
    });

    it.each([
        ['empty', []],
        ['null', null],
    ] as const)('skips restore purchases whose Google response has %s line items', async (_label, lineItems) => {
        const googleClient: jest.Mocked<GoogleSubscriptionClient> = {
            getSubscription: jest.fn().mockResolvedValue(activeWithoutLineItemsGoogleResponse(lineItems)),
            acknowledgeSubscription: jest.fn(),
        };
        const store = createMockStore({
            clearCurrentEntitlement: jest.fn().mockResolvedValue({
                tier: 'plus',
                status: 'active',
                allowanceDisplay: 'Unlimited',
                verifiedBy: 'server',
            }),
        });
        const service = createSubscriptionEntitlementService({ googleClient, store });

        const snapshot = await service.restoreSubscriptionPurchases({
            uid,
            authIdentity,
            packageName,
            purchases: [{ productId, purchaseToken }],
        });

        expect(snapshot).toEqual(expect.objectContaining({
            tier: 'free',
            status: 'unknown',
            allowanceDisplay: '20/day',
        }));
        expect(googleClient.acknowledgeSubscription).not.toHaveBeenCalled();
        expect(store.saveVerifiedPurchase).not.toHaveBeenCalled();
        expect(store.saveCurrentEntitlement).not.toHaveBeenCalled();
        expect(store.clearCurrentEntitlement).toHaveBeenCalledWith(uid);
    });
});
