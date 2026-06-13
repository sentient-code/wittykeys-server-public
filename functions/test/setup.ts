/**
 * Jest Global Test Setup for WittyKeys Campaign Engine
 *
 * This file is loaded by Jest setupFilesAfterEnv for ALL tests.
 * Unit tests use mocks; E2E/integration tests use the emulator.
 *
 * DO NOT initialize Firebase Admin here - let individual tests handle it.
 */

// Store original globals for restoration
const originalConsole = { ...console };
const originalFetch = global.fetch;

// Suppress console output during tests (re-enable for debugging)
global.console = {
    ...console,
    log: jest.fn(),
    warn: jest.fn(),
    // Keep error visible for debugging
    error: originalConsole.error,
};

// Export original console for tests that need it
export { originalConsole };

// Reset all mocks before each test
beforeEach(() => {
    jest.clearAllMocks();
});

// Restore all globals after each test to prevent leaks
afterEach(() => {
    // Clear any pending timers
    jest.clearAllTimers();

    // Restore fetch if it was mocked
    if (global.fetch !== originalFetch) {
        global.fetch = originalFetch;
    }
});

// Global cleanup after all tests complete
afterAll(() => {
    // Restore console
    global.console = originalConsole;

    // Restore fetch
    global.fetch = originalFetch;

    // Clear all mocks
    jest.restoreAllMocks();

    // Use setImmediate to allow any pending microtasks to complete
    return new Promise<void>((resolve) => {
        setImmediate(() => {
            resolve();
        });
    });
});

// ============================================================================
// E2E/Integration Test Helpers (only used when emulator is running)
// ============================================================================

let _db: FirebaseFirestore.Firestore | null = null;
let _admin: typeof import('firebase-admin') | null = null;

/**
 * Initialize Firebase for E2E tests (call from E2E test files)
 */
export async function initializeE2EFirebase(): Promise<void> {
    if (_admin) return; // Already initialized

    // Set emulator environment
    process.env.FIRESTORE_EMULATOR_HOST = 'localhost:8080';
    process.env.FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';
    process.env.GCLOUD_PROJECT = 'wittykeys-test';

    // Dynamic import to avoid initialization in unit tests
    const admin = await import('firebase-admin');
    if (!admin.apps.length) {
        admin.initializeApp({ projectId: 'wittykeys-test' });
    }
    _admin = admin;
    _db = admin.firestore();
}

/**
 * Get Firestore instance for E2E tests
 */
export function getTestFirestore(): FirebaseFirestore.Firestore {
    if (!_db) {
        throw new Error('Call initializeE2EFirebase() before using getTestFirestore()');
    }
    return _db;
}

/**
 * Get Admin instance for E2E tests
 */
export function getTestAdmin(): typeof import('firebase-admin') {
    if (!_admin) {
        throw new Error('Call initializeE2EFirebase() before using getTestAdmin()');
    }
    return _admin;
}

/**
 * Clear all data from a Firestore collection
 */
export async function clearCollection(collectionName: string): Promise<void> {
    if (!_db) return;
    const snapshot = await _db.collection(collectionName).get();
    if (snapshot.empty) return;

    const batch = _db.batch();
    snapshot.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
}

/**
 * Clear all campaign-related collections
 */
export async function clearAllTestData(): Promise<void> {
    if (!_db) return;

    const collections = [
        'users',
        'subscriptions',
        'campaigns',
        'campaign_segments',
        'campaign_events',
        'campaign_templates',
        'campaign_analysis',
        'survey_responses',
        'user_communication_preferences',
    ];

    for (const collection of collections) {
        await clearCollection(collection);
    }
}

/**
 * Seed test users with various attributes for segmentation testing
 */
export async function seedTestUsers(): Promise<void> {
    if (!_db || !_admin) {
        throw new Error('Call initializeE2EFirebase() before seeding data');
    }

    const testUsers = [
        {
            id: 'user_activated_high',
            tutorial_completed: true,
            tutorial_skipped: false,
            activation_score: 85,
            ai_feature_use_count: 50,
            fcmToken: 'fcm_token_user1',
            created_at: _admin.firestore.Timestamp.fromDate(
                new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
            ),
            last_active: _admin.firestore.Timestamp.now(),
        },
        {
            id: 'user_activated_low',
            tutorial_completed: true,
            tutorial_skipped: false,
            activation_score: 40,
            ai_feature_use_count: 5,
            fcmToken: 'fcm_token_user2',
            created_at: _admin.firestore.Timestamp.fromDate(
                new Date(Date.now() - 14 * 24 * 60 * 60 * 1000)
            ),
            last_active: _admin.firestore.Timestamp.now(),
        },
        {
            id: 'user_tutorial_incomplete',
            tutorial_completed: false,
            tutorial_skipped: false,
            activation_score: 20,
            ai_feature_use_count: 0,
            fcmToken: 'fcm_token_user3',
            created_at: _admin.firestore.Timestamp.fromDate(
                new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
            ),
            last_active: _admin.firestore.Timestamp.now(),
        },
        {
            id: 'user_dormant',
            tutorial_completed: true,
            tutorial_skipped: false,
            activation_score: 60,
            ai_feature_use_count: 10,
            fcmToken: 'fcm_token_user4',
            created_at: _admin.firestore.Timestamp.fromDate(
                new Date(Date.now() - 60 * 24 * 60 * 60 * 1000)
            ),
            last_active: _admin.firestore.Timestamp.fromDate(
                new Date(Date.now() - 20 * 24 * 60 * 60 * 1000)
            ),
        },
        {
            id: 'user_no_token',
            tutorial_completed: true,
            tutorial_skipped: false,
            activation_score: 70,
            ai_feature_use_count: 15,
            fcmToken: '',
            created_at: _admin.firestore.Timestamp.fromDate(
                new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
            ),
            last_active: _admin.firestore.Timestamp.now(),
        },
    ];

    const batch = _db.batch();
    for (const user of testUsers) {
        const docRef = _db.collection('users').doc(user.id);
        batch.set(docRef, user);
    }
    await batch.commit();
}

/**
 * Seed test subscriptions
 */
export async function seedTestSubscriptions(): Promise<void> {
    if (!_db || !_admin) {
        throw new Error('Call initializeE2EFirebase() before seeding data');
    }

    const subscriptions = [
        {
            user_id: 'user_activated_high',
            subscription_type: 'premium',
            status: 'active',
            tokens_remaining: 1000,
            created_at: _admin.firestore.Timestamp.now(),
        },
        {
            user_id: 'user_activated_low',
            subscription_type: 'free',
            status: 'active',
            tokens_remaining: 50,
            created_at: _admin.firestore.Timestamp.now(),
        },
    ];

    const batch = _db.batch();
    for (const sub of subscriptions) {
        const docRef = _db.collection('subscriptions').doc();
        batch.set(docRef, sub);
    }
    await batch.commit();
}
