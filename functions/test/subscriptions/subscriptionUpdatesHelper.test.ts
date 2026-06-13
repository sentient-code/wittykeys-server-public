import { parseAndVerifyNotification, processSubscriptionUpdate } from '../../src/helpers';

const jsonData = {
    version: '1.0',
    packageName: 'project.witty.keys',
    eventTimeMillis: '1778889600000',
    subscriptionNotification: {
        version: '1.0',
        notificationType: 2,
        purchaseToken: 'raw-token-from-rtdn',
        subscriptionId: 'monthly_standard',
    },
};

describe('subscription update helper', () => {
    it('parses non-subscription RTDN payloads so the webhook can acknowledge and ignore them', async () => {
        const payload = {
            version: '1.0',
            packageName: 'project.witty.keys',
            eventTimeMillis: '1778889600000',
            testNotification: {
                version: '1.0',
            },
        };
        const message = {
            data: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
        };

        await expect(parseAndVerifyNotification(message)).resolves.toEqual({ jsonData: payload });
    });

    it('resolves RTDN user from server-owned mapping and reuses fetched Google subscription', async () => {
        const googleSubscription = {
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
            externalAccountIdentifiers: {
                obfuscatedExternalAccountId: 'mapped-account-id',
            },
            lineItems: [{
                productId: 'monthly_standard',
                expiryTime: '2099-01-01T00:00:00Z',
            }],
        };
        const googleClient = {
            getSubscription: jest.fn(async () => googleSubscription),
            acknowledgeSubscription: jest.fn(),
        };
        const service = {
            verifySubscriptionPurchaseWithGoogle: jest.fn(async () => ({
                tier: 'plus',
                status: 'active',
                source: 'google_play',
                productId: 'monthly_standard',
                expiryTime: '2099-01-01T00:00:00Z',
                autoRenewing: false,
                allowanceDisplay: 'Unlimited',
                lastVerifiedAt: '2026-05-16T00:00:00Z',
                verifiedBy: 'server',
            })),
        };
        const store = {
            getUidForGooglePlayAccountId: jest.fn(async (accountId: string) => (
                accountId === 'mapped-account-id' ? 'user-123' : null
            )),
            getUidForPurchaseToken: jest.fn(),
        };

        await processSubscriptionUpdate(jsonData, { googleClient, service, store });

        expect(googleClient.getSubscription).toHaveBeenCalledWith(
            'project.witty.keys',
            'monthly_standard',
            'raw-token-from-rtdn'
        );
        expect(googleClient.getSubscription).toHaveBeenCalledTimes(1);
        expect(store.getUidForGooglePlayAccountId).toHaveBeenCalledWith('mapped-account-id');
        expect(service.verifySubscriptionPurchaseWithGoogle).toHaveBeenCalledWith({
            uid: 'user-123',
            packageName: 'project.witty.keys',
            productId: 'monthly_standard',
            purchaseToken: 'raw-token-from-rtdn',
        }, googleSubscription, { trustServerAccountMapping: true });
        expect(store.getUidForPurchaseToken).not.toHaveBeenCalled();
        expect(JSON.stringify(store.getUidForGooglePlayAccountId.mock.calls)).not.toContain('raw-token-from-rtdn');
    });

    it('resolves legacy RTDN updates from server-owned purchase-token mapping when Google omits account identity', async () => {
        const googleSubscription = {
            subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
            acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
            lineItems: [{
                productId: 'monthly_standard',
                expiryTime: '2099-01-01T00:00:00Z',
            }],
        };
        const googleClient = {
            getSubscription: jest.fn(async () => googleSubscription),
            acknowledgeSubscription: jest.fn(),
        };
        const service = {
            verifySubscriptionPurchaseWithGoogle: jest.fn(async () => ({
                tier: 'plus',
                status: 'active',
                source: 'google_play',
                productId: 'monthly_standard',
                expiryTime: '2099-01-01T00:00:00Z',
                autoRenewing: false,
                allowanceDisplay: 'Unlimited',
                billingHealth: 'healthy',
                lastVerifiedAt: '2026-05-16T00:00:00Z',
                verifiedBy: 'server',
            })),
        };
        const store = {
            getUidForGooglePlayAccountId: jest.fn(),
            getUidForPurchaseToken: jest.fn(async (purchaseToken: string) => (
                purchaseToken === 'raw-token-from-rtdn' ? 'user-123' : null
            )),
        };

        await processSubscriptionUpdate(jsonData, { googleClient, service, store });

        expect(store.getUidForGooglePlayAccountId).not.toHaveBeenCalled();
        expect(store.getUidForPurchaseToken).toHaveBeenCalledWith('raw-token-from-rtdn');
        expect(service.verifySubscriptionPurchaseWithGoogle).toHaveBeenCalledWith({
            uid: 'user-123',
            packageName: 'project.witty.keys',
            productId: 'monthly_standard',
            purchaseToken: 'raw-token-from-rtdn',
        }, googleSubscription, { trustServerAccountMapping: true });
    });

    it('rejects RTDN notifications when no server-owned account mapping exists', async () => {
        const googleClient = {
            getSubscription: jest.fn(async () => ({
                externalAccountIdentifiers: {
                    obfuscatedExternalAccountId: 'unknown-account-id',
                },
                lineItems: [{ productId: 'monthly_standard' }],
            })),
            acknowledgeSubscription: jest.fn(),
        };
        const service = {
            verifySubscriptionPurchaseWithGoogle: jest.fn(),
        };
        const store = {
            getUidForGooglePlayAccountId: jest.fn(async () => null),
            getUidForPurchaseToken: jest.fn(async () => null),
        };

        await expect(processSubscriptionUpdate(jsonData, { googleClient, service, store }))
            .rejects.toThrow(/mapping/i);

        expect(service.verifySubscriptionPurchaseWithGoogle).not.toHaveBeenCalled();
    });
});
