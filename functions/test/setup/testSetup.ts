/**
 * Global test setup for WittyKeys Campaign Engine tests
 *
 * Configures Firebase Admin SDK to use emulators
 * Provides test lifecycle hooks for cleanup
 */

import * as admin from 'firebase-admin';
import functionsTest from 'firebase-functions-test';

// Environment variables for emulator connections
process.env.FIRESTORE_EMULATOR_HOST = 'localhost:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';
process.env.PUBSUB_EMULATOR_HOST = 'localhost:8085';

// Test project configuration
const projectId = 'wittykeys-test';

// Initialize firebase-functions-test (online mode for emulator)
export const testEnv = functionsTest({
    projectId,
});

// Initialize Firebase Admin if not already initialized
if (!admin.apps.length) {
    admin.initializeApp({
        projectId,
    });
}

export const db = admin.firestore();

/**
 * Clear all Firestore data between tests
 */
export async function clearFirestore(): Promise<void> {
    const collections = [
        'campaigns',
        'campaign_segments',
        'campaign_events',
        'campaign_analysis',
        'campaign_templates',
        'survey_responses',
        'users',
        'subscriptions',
        'user_communication_preferences'
    ];

    for (const collectionName of collections) {
        const snapshot = await db.collection(collectionName).limit(500).get();
        if (snapshot.empty) continue;

        const batch = db.batch();
        snapshot.docs.forEach(doc => {
            batch.delete(doc.ref);
        });
        await batch.commit();
    }
}

/**
 * Global cleanup after all tests
 */
afterAll(async () => {
    await testEnv.cleanup();
});
