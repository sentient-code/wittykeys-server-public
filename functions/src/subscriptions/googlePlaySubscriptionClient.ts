import { existsSync } from 'fs';
import { google } from 'googleapis';
import path from 'path';
import { GoogleSubscriptionV2 } from './entitlementTypes';

export const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const DEFAULT_PLAY_SERVICE_ACCOUNT_KEY_FILE = path.resolve(__dirname, '../../service-account.json');

export interface GoogleSubscriptionClient {
    getSubscription(
        packageName: string,
        productId: string,
        purchaseToken: string
    ): Promise<GoogleSubscriptionV2>;
    acknowledgeSubscription(
        packageName: string,
        productId: string,
        purchaseToken: string
    ): Promise<void>;
}

export function resolveAndroidPublisherAuthConfig(
    keyFile = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_KEY_FILE || DEFAULT_PLAY_SERVICE_ACCOUNT_KEY_FILE
) {
    if (keyFile && existsSync(keyFile)) {
        return {
            keyFile,
            scopes: [ANDROID_PUBLISHER_SCOPE],
        };
    }

    return {
        scopes: [ANDROID_PUBLISHER_SCOPE],
    };
}

export function createGooglePlaySubscriptionClient(): GoogleSubscriptionClient {
    const androidPublisher = google.androidpublisher('v3');

    async function applyAuth() {
        const auth = new google.auth.GoogleAuth(resolveAndroidPublisherAuthConfig());
        const authClient = await auth.getClient() as any;
        google.options({ auth: authClient });
        return authClient;
    }

    return {
        async getSubscription(packageName, _productId, purchaseToken) {
            await applyAuth();
            const response = await androidPublisher.purchases.subscriptionsv2.get({
                packageName,
                token: purchaseToken,
            });

            return response.data as GoogleSubscriptionV2;
        },

        async acknowledgeSubscription(packageName, productId, purchaseToken) {
            const authClient = await applyAuth();
            await androidPublisher.purchases.subscriptions.acknowledge({
                auth: authClient,
                packageName,
                subscriptionId: productId,
                token: purchaseToken,
                requestBody: {},
            });
        },
    };
}
