import { verifyPubSubPushToken } from '../../src/subscriptions/pubSubPushAuth';

function request(headers: Record<string, string> = {}) {
    return {
        protocol: 'https',
        path: '/subscriptionUpdates',
        originalUrl: '/subscriptionUpdates',
        get: jest.fn((name: string) => headers[name.toLowerCase()]),
    };
}

describe('Pub/Sub push auth', () => {
    const originalServiceAccount = process.env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL;
    const originalAudience = process.env.PUBSUB_PUSH_AUDIENCE;

    afterEach(() => {
        if (originalServiceAccount === undefined) {
            delete process.env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL;
        } else {
            process.env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL = originalServiceAccount;
        }
        if (originalAudience === undefined) {
            delete process.env.PUBSUB_PUSH_AUDIENCE;
        } else {
            process.env.PUBSUB_PUSH_AUDIENCE = originalAudience;
        }
    });

    it('fails closed when service account env is missing before downstream processing can run', async () => {
        delete process.env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL;
        const req = request({ authorization: 'Bearer token' });
        const verifier = { verifyIdToken: jest.fn() };
        const processSubscriptionUpdate = jest.fn();

        await expect(verifyPubSubPushToken(req, verifier)).rejects.toMatchObject({
            code: 'failed-precondition',
        });

        expect(verifier.verifyIdToken).not.toHaveBeenCalled();
        expect(processSubscriptionUpdate).not.toHaveBeenCalled();
    });

    it('fails closed when service account env is blank', async () => {
        process.env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL = '   ';
        const verifier = { verifyIdToken: jest.fn() };

        await expect(verifyPubSubPushToken(request({ authorization: 'Bearer token' }), verifier))
            .rejects.toMatchObject({ code: 'failed-precondition' });

        expect(verifier.verifyIdToken).not.toHaveBeenCalled();
    });

    it('requires bearer token when service account env is configured', async () => {
        process.env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL = 'pubsub@example.iam.gserviceaccount.com';
        const verifier = { verifyIdToken: jest.fn() };

        await expect(verifyPubSubPushToken(request(), verifier))
            .rejects.toMatchObject({ code: 'unauthenticated' });

        expect(verifier.verifyIdToken).not.toHaveBeenCalled();
    });

    it('accepts verified token for configured service account', async () => {
        process.env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL = 'pubsub@example.iam.gserviceaccount.com';
        process.env.PUBSUB_PUSH_AUDIENCE = 'https://example.test/subscriptionUpdates';
        const verifier = {
            verifyIdToken: jest.fn(async () => ({
                getPayload: () => ({
                    email: 'pubsub@example.iam.gserviceaccount.com',
                    email_verified: true,
                }),
            })),
        };

        await expect(verifyPubSubPushToken(request({ authorization: 'Bearer signed-token' }), verifier))
            .resolves.toBeUndefined();

        expect(verifier.verifyIdToken).toHaveBeenCalledWith({
            idToken: 'signed-token',
            audience: 'https://example.test/subscriptionUpdates',
        });
    });
});
