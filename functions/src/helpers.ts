import { google } from 'googleapis';
const androidpublisher = google.androidpublisher("v3");
import * as admin from 'firebase-admin';

import {
    JsonData,
    VerifiedDataResponse,
    SubscriptionDocument
} from './subscriptionTypes';
import { GoogleSubscriptionClient, createGooglePlaySubscriptionClient } from './subscriptions/googlePlaySubscriptionClient';
import {
    createSubscriptionEntitlementService,
    getGooglePlayAccountIdentifiers,
} from './subscriptions/subscriptionEntitlementService';
import {
    createSubscriptionEntitlementStore,
    SubscriptionEntitlementStore,
} from './subscriptions/subscriptionEntitlementStore';
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';

type SubscriptionEntitlementServiceForUpdates = Pick<
    ReturnType<typeof createSubscriptionEntitlementService>,
    'verifySubscriptionPurchaseWithGoogle'
>;

type ProcessSubscriptionUpdateDeps = {
    googleClient?: GoogleSubscriptionClient;
    service?: SubscriptionEntitlementServiceForUpdates;
    store?: Pick<SubscriptionEntitlementStore, 'getUidForGooglePlayAccountId' | 'getUidForPurchaseToken'>;
};

async function parseAndVerifyNotification(message: any) {
    try {
        const decodedData = Buffer.from(message.data, 'base64').toString('utf-8');
        const jsonData: JsonData = JSON.parse(decodedData);
        if (!jsonData.packageName) {
            throw new Error('Missing package name in RTDN payload');
        }

        return { jsonData };
    } catch (error: any) {
        throw new Error(`Failed to parse and verify notification: ${error.message}`);
    }
}

async function processSubscriptionUpdate(
    jsonData: JsonData,
    deps: ProcessSubscriptionUpdateDeps = {}
) {
    const notification = jsonData.subscriptionNotification;
    if (!jsonData.packageName || !notification?.subscriptionId || !notification.purchaseToken) {
        throw new Error('Missing required fields in subscription notification');
    }

    const googleClient = deps.googleClient ?? createGooglePlaySubscriptionClient();
    const store = deps.store ?? createSubscriptionEntitlementStore();
    const service = deps.service ?? createSubscriptionEntitlementService({
        googleClient,
        store: store as SubscriptionEntitlementStore,
    });
    const googleSubscription = await getGoogleSubscriptionForNotification(
        googleClient,
        jsonData.packageName,
        notification.subscriptionId,
        notification.purchaseToken
    );
    const accountIds = getGooglePlayAccountIdentifiers(googleSubscription);
    const uid = await findUidForSubscriptionUpdate(accountIds, notification.purchaseToken, store);

    return service.verifySubscriptionPurchaseWithGoogle({
        uid,
        packageName: jsonData.packageName,
        productId: notification.subscriptionId,
        purchaseToken: notification.purchaseToken,
    }, googleSubscription, { trustServerAccountMapping: true });
}

async function getGoogleSubscriptionForNotification(
    googleClient: GoogleSubscriptionClient,
    packageName: string,
    productId: string,
    purchaseToken: string
) {
    try {
        return await googleClient.getSubscription(packageName, productId, purchaseToken);
    } catch (error) {
        logger.warn('Failed to read Google Play subscription for RTDN.', {
            packageName,
            productId,
            ...sanitizeGoogleReadError(error, purchaseToken),
        });
        throw new HttpsError('unavailable', 'Google Play subscription verification unavailable.');
    }
}

// Helper functions with proper typing
async function findUserByAccountId(obfuscatedAccountId: string) {
    let snapshot = await admin.firestore()
        .collection('users')
        .where('obfuscatedAccountId', '==', obfuscatedAccountId)
        .limit(1)
        .get();

    if (snapshot.empty) {
        snapshot = await admin.firestore()
            .collection('users')
            .where('externalAccountId', '==', obfuscatedAccountId)
            .limit(1)
            .get();
    }

    if (snapshot.empty) {
        const directUser = await admin.firestore()
            .collection('users')
            .doc(obfuscatedAccountId)
            .get();
        if (directUser.exists) {
            return { id: directUser.id, ...directUser.data() };
        }
    }

    if (snapshot.empty) {
        throw new Error('User not found');
    }

    return { id: snapshot.docs[0].id, ...snapshot.docs[0].data() };
}

async function findUidByMappedGooglePlayAccountId(
    accountIds: string[],
    store: Pick<SubscriptionEntitlementStore, 'getUidForGooglePlayAccountId'>
): Promise<string> {
    for (const accountId of accountIds) {
        const uid = await store.getUidForGooglePlayAccountId(accountId);
        if (uid) {
            return uid;
        }
    }

    throw new HttpsError('not-found', 'Google Play account mapping not found.');
}

async function findUidForSubscriptionUpdate(
    accountIds: string[],
    purchaseToken: string,
    store: Pick<SubscriptionEntitlementStore, 'getUidForGooglePlayAccountId' | 'getUidForPurchaseToken'>
): Promise<string> {
    if (accountIds.length > 0) {
        try {
            return await findUidByMappedGooglePlayAccountId(accountIds, store);
        } catch (error) {
            if (!(error instanceof HttpsError) || error.code !== 'not-found') {
                throw error;
            }
        }
    }

    const uid = await store.getUidForPurchaseToken(purchaseToken);
    if (uid) {
        return uid;
    }

    throw new HttpsError('not-found', 'Google Play purchase mapping not found.');
}

function toRecord(value: unknown): Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function sanitizeGoogleReadError(
    error: unknown,
    purchaseToken: string
): { errorMessage: string; errorCode?: string; errorStatus?: number } {
    const record = toRecord(error);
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
        errorMessage: purchaseToken ? message.split(purchaseToken).join('[redacted]') : message,
        ...(code ? { errorCode: code } : {}),
        ...(status ? { errorStatus: status } : {}),
    };
}

async function getUserSubscriptions(userId: string): Promise<admin.firestore.QuerySnapshot<SubscriptionDocument>> {
    return admin.firestore()
        .collection('subscriptions')
        .where('user_id', '==', userId)
        .get() as Promise<admin.firestore.QuerySnapshot<SubscriptionDocument>>;
}

async function handleSubscriptionRenewal(
    subscriptions: admin.firestore.QuerySnapshot<SubscriptionDocument>,
    now: admin.firestore.Timestamp,
) {
    const activeSub = subscriptions.docs.find(doc => doc.data().status === 'ACTIVE');

    if (activeSub) {
        await activeSub.ref.update({
            status: 'RENEWED',
            lastUpdated: now
        });

        const subData = activeSub.data();
        await admin.firestore().collection('subscriptions').add({
            ...subData,
            status: 'ACTIVE',
            dateCreated: now,
            lastUpdated: now,
            subscription_renewal_date: null,
        });
    }
}

async function handleSubscriptionRestart(
    subscriptions: admin.firestore.QuerySnapshot<SubscriptionDocument>,
    now: admin.firestore.Timestamp
) {
    if (subscriptions.empty) {
        console.log("No subscriptions found.");
        return;
    }

    // Find the latest subscription document based on dateCreated
    let latestSubDoc = subscriptions.docs[0];
    let latestDate = latestSubDoc.data().dateCreated;

    subscriptions.docs.forEach(doc => {
        const docData = doc.data();
        if (docData.dateCreated && docData.dateCreated.toMillis() > latestDate.toMillis()) {
            latestSubDoc = doc;
            latestDate = docData.dateCreated;
        }
    });

    try {
        // Update the latest subscription document
        await latestSubDoc.ref.update({
            status: 'RESTARTED',
            lastUpdated: now
        });

        const latestSubData = latestSubDoc.data();

        // Create a new subscription document
        await admin.firestore().collection('subscriptions').add({
            ...latestSubData,
            status: 'ACTIVE',
            dateCreated: now,
            lastUpdated: now,
            subscription_renewal_date: null,
        });

        console.log("Subscription restarted successfully.");
    } catch (error) {
        console.error("Error restarting subscription:", error);
    }
}

async function verifyPurchase(
    purchaseToken: string,
    subscriptionId: string,
    packageName: string
): Promise<VerifiedDataResponse> {
    const auth: any = new google.auth.GoogleAuth({
        scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });

    const authClient = await auth.getClient();
    google.options({ auth: authClient });

    const response = await androidpublisher.purchases.subscriptions.get({
        packageName,
        subscriptionId,
        token: purchaseToken,
    });

    return response.data as VerifiedDataResponse;
}

async function handleNewPurchase(
    userId: string,
    jsonData: JsonData,
    now: admin.firestore.Timestamp
) {
    const notification = jsonData.subscriptionNotification;
    if (!notification) {
        throw new Error('Missing subscription notification payload');
    }

    // Get existing subscriptions
    const subscriptions = await getUserSubscriptions(userId);

    // Deactivate any existing active subscriptions
    const activeSub = subscriptions.docs.find(doc => doc.data().status === 'ACTIVE');
    if (activeSub) {
        await activeSub.ref.update({
            status: 'INACTIVE',
            lastUpdated: now
        });
    }
    const endDate = addYearsToCurrentDate(5);
    // Create new subscription
    await admin.firestore().collection('subscriptions').add({
        user_id: userId,
        package_id: notification.subscriptionId,
        status: 'ACTIVE',
        dateCreated: now,
        lastUpdated: now,
        consumed_tokens: 0,
        name: notification.subscriptionId,
        subscription_renewal_date: null,
        subscription_end_date: endDate
    });
}

// Generic function to acknowledge either a product or subscription
async function acknowledgePurchase(
    packageName: string,
    productIdOrSubscriptionId: string,
    purchaseToken: string,
): Promise<boolean> {
    try {
        const auth = await google.auth.getClient({
            scopes: ["https://www.googleapis.com/auth/androidpublisher"],
        });

        const requestBody = {}; // Empty request body is sufficient


        const response = await androidpublisher.purchases.subscriptions.acknowledge({
            auth,
            packageName,
            subscriptionId: productIdOrSubscriptionId,
            token: purchaseToken,
            requestBody,
        });


        if (response.status === 204) {
            return true; // Successful acknowledgement
        } else {
            console.error("Acknowledgement failed.");
            return false;
        }
    } catch (error) {
        console.error("Error acknowledging purchase.");
        return false;
    }
}


function addYearsToCurrentDate(years: number) {
    const currentDate = new Date();
    const millisecondsInAYear = 365.25 * 24 * 60 * 60 * 1000; // Account for leap years
    const futureDate = new Date(currentDate.getTime() + years * millisecondsInAYear);
    return futureDate;
}


const chunk = <T,>(arr: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
};

const isEmail = (v: string | undefined | null) =>
    !!v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

const isPhone = (v: string | undefined | null) =>
    !!v && /^\+?[1-9]\d{7,14}$/.test(v); // E.164; +91XXXXXXXXXX is valid

const looksLikeFcmToken = (t: string) => /^[A-Za-z0-9:_\-]{80,}$/.test(t);


export {
    acknowledgePurchase,
    addYearsToCurrentDate,
    parseAndVerifyNotification,
    processSubscriptionUpdate,
    verifyPurchase,
    handleSubscriptionRenewal,
    handleNewPurchase,
    handleSubscriptionRestart,
    findUserByAccountId,
    chunk,
    isEmail,
    isPhone,
    looksLikeFcmToken
}
