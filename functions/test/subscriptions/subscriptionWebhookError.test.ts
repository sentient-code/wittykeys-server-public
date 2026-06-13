import { summarizeSubscriptionWebhookError } from '../../src/subscriptions/subscriptionWebhookError';

describe('subscription webhook error logging', () => {
    it('keeps useful error diagnostics without leaking oversized details', () => {
        const error = Object.assign(new Error('Missing Pub/Sub push identity token.'), {
            code: 'unauthenticated',
            details: 'x'.repeat(600),
        });

        expect(summarizeSubscriptionWebhookError(error)).toEqual({
            errorCode: 'unauthenticated',
            errorMessage: 'Missing Pub/Sub push identity token.',
            errorName: 'Error',
        });
    });

    it('handles unknown thrown values safely', () => {
        expect(summarizeSubscriptionWebhookError('plain failure')).toEqual({
            errorMessage: 'plain failure',
        });
    });
});
