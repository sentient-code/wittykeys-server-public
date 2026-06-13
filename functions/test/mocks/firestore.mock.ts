/**
 * Firestore Mock Utilities for Unit Tests
 *
 * Provides mock factories for Firestore, FCM, and test data
 */

import { Timestamp } from 'firebase-admin/firestore';

// ============================================================================
// MOCK TIMESTAMP
// ============================================================================

export const mockTimestamp = {
    now: jest.fn(() => ({
        toDate: () => new Date(),
        toMillis: () => Date.now(),
        seconds: Math.floor(Date.now() / 1000),
        nanoseconds: 0,
    })),
    fromDate: jest.fn((date: Date) => ({
        toDate: () => date,
        toMillis: () => date.getTime(),
        seconds: Math.floor(date.getTime() / 1000),
        nanoseconds: 0,
    })),
};

// ============================================================================
// MOCK DOCUMENT SNAPSHOT
// ============================================================================

export interface MockDocumentData {
    [key: string]: any;
}

export function createMockDocumentSnapshot<T extends MockDocumentData>(
    id: string,
    data: T | null,
    exists: boolean = true
) {
    return {
        id,
        exists,
        data: jest.fn(() => data),
        ref: {
            id,
            update: jest.fn().mockResolvedValue(undefined),
            set: jest.fn().mockResolvedValue(undefined),
            delete: jest.fn().mockResolvedValue(undefined),
        },
    };
}

// ============================================================================
// MOCK QUERY SNAPSHOT
// ============================================================================

export function createMockQuerySnapshot<T extends MockDocumentData>(
    docs: Array<{ id: string; data: T }>
) {
    const mockDocs = docs.map(({ id, data }) => createMockDocumentSnapshot(id, data));

    return {
        empty: docs.length === 0,
        size: docs.length,
        docs: mockDocs,
        forEach: (callback: (doc: any) => void) => mockDocs.forEach(callback),
    };
}

// ============================================================================
// MOCK FIRESTORE
// ============================================================================

export function createMockFirestore() {
    const mockBatch = {
        set: jest.fn().mockReturnThis(),
        update: jest.fn().mockReturnThis(),
        delete: jest.fn().mockReturnThis(),
        commit: jest.fn().mockResolvedValue(undefined),
    };

    const mockDocRef = {
        get: jest.fn(),
        set: jest.fn().mockResolvedValue(undefined),
        update: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
        id: 'mock-doc-id',
    };

    const mockCollectionRef = {
        doc: jest.fn(() => mockDocRef),
        add: jest.fn().mockResolvedValue({ id: 'new-doc-id' }),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        startAfter: jest.fn().mockReturnThis(),
        get: jest.fn(),
    };

    const mockFirestore = {
        collection: jest.fn(() => mockCollectionRef),
        batch: jest.fn(() => mockBatch),
        FieldPath: {
            documentId: jest.fn(() => '__name__'),
        },
    };

    return {
        firestore: mockFirestore,
        collectionRef: mockCollectionRef,
        docRef: mockDocRef,
        batch: mockBatch,
    };
}

// ============================================================================
// MOCK FCM MESSAGING
// ============================================================================

export function createMockMessaging() {
    return {
        sendEachForMulticast: jest.fn().mockResolvedValue({
            successCount: 0,
            failureCount: 0,
            responses: [],
        }),
    };
}

// ============================================================================
// TEST DATA FACTORIES
// ============================================================================

export interface MockUserData {
    user_id: string;
    email?: string;
    phone?: string;
    fcm_token?: string;
    tutorial_completed?: boolean;
    tutorial_skipped?: boolean;
    activation_score?: number;
    ai_feature_use_count?: number;
    days_since_install?: number;
    last_active_date?: Date;
    subscription_status?: string;
    tokens_remaining?: number;
    is_subscribed?: boolean;
}

export function createMockUser(overrides: Partial<MockUserData> = {}): MockUserData {
    return {
        user_id: 'user_123',
        email: 'test@example.com',
        fcm_token: 'a'.repeat(100), // Valid FCM token (>80 chars)
        tutorial_completed: true,
        tutorial_skipped: false,
        activation_score: 50,
        ai_feature_use_count: 10,
        days_since_install: 7,
        last_active_date: new Date(),
        subscription_status: 'FREE_TRIAL',
        tokens_remaining: 1500,
        is_subscribed: false,
        ...overrides,
    };
}

export interface MockSegmentData {
    id?: string;
    name: string;
    type: string;
    description?: string;
    is_active: boolean;
    definition: {
        criteria: Array<{
            field: string;
            operator: string;
            value: any;
            logic?: 'AND' | 'OR';
        }>;
        recency_filter?: {
            last_active_within_days?: number;
            min_days_since_install?: number;
            max_days_since_install?: number;
        };
    };
    stats: {
        total_users: number;
        percentage_of_total: number;
        last_computed_at?: any;
        avg_activation_score?: number;
        avg_ai_feature_usage?: number;
    };
    created_at?: any;
    updated_at?: any;
}

export function createMockSegment(overrides: Partial<MockSegmentData> = {}): MockSegmentData {
    return {
        id: 'segment_123',
        name: 'Test Segment',
        type: 'activation',
        description: 'A test segment',
        is_active: true,
        definition: {
            criteria: [],
            recency_filter: {},
        },
        stats: {
            total_users: 0,
            percentage_of_total: 0,
            last_computed_at: mockTimestamp.now(),
            avg_activation_score: 0,
            avg_ai_feature_usage: 0,
        },
        created_at: mockTimestamp.now(),
        updated_at: mockTimestamp.now(),
        ...overrides,
    };
}

export interface MockCampaignData {
    id?: string;
    name: string;
    type: string;
    status: string;
    created_at?: any;
    created_by: string;
    audience: {
        segment_ids: string[];
        total_size: number;
    };
    content: {
        title: string;
        body: string;
        cta_text?: string;
        cta_deep_link?: string;
    };
    channels: {
        fcm?: { enabled: boolean; priority?: string };
        email?: { enabled: boolean; subject?: string };
        whatsapp?: { enabled: boolean; template_id?: string };
    };
    scheduling: {
        send_immediately: boolean;
        scheduled_send_time?: any;
    };
    analytics?: {
        total_sent: number;
        total_delivered: number;
        last_updated?: any;
    };
}

export function createMockCampaign(overrides: Partial<MockCampaignData> = {}): MockCampaignData {
    return {
        id: 'campaign_123',
        name: 'Test Campaign',
        type: 'retention',
        status: 'draft',
        created_at: mockTimestamp.now(),
        created_by: 'admin@test.com',
        audience: {
            segment_ids: ['segment_123'],
            total_size: 100,
        },
        content: {
            title: 'Test Title',
            body: 'Test Body',
            cta_text: 'Click Here',
            cta_deep_link: 'wittykeys://feature',
        },
        channels: {
            fcm: { enabled: true },
        },
        scheduling: {
            send_immediately: false,
        },
        ...overrides,
    };
}

// ============================================================================
// MOCK FIREBASE-ADMIN MODULE
// ============================================================================

export function setupFirebaseAdminMock(mockFs: ReturnType<typeof createMockFirestore>, mockMsg: ReturnType<typeof createMockMessaging>) {
    jest.mock('firebase-admin', () => ({
        initializeApp: jest.fn(),
        firestore: jest.fn(() => mockFs.firestore),
        messaging: jest.fn(() => mockMsg),
    }));

    jest.mock('firebase-admin/firestore', () => ({
        Timestamp: mockTimestamp,
        FieldPath: {
            documentId: jest.fn(() => '__name__'),
        },
    }));
}

// ============================================================================
// STATEFUL MOCK SYSTEM (for jest.mock hoisting compatibility)
// ============================================================================

// Storage for mock documents and query results
const mockDocuments: Map<string, Map<string, any>> = new Map();
const mockQueryResults: Map<string, any[]> = new Map();

// Track all mock calls for assertions
export const mockCalls = {
    get: [] as Array<{ collection: string; id: string }>,
    set: [] as Array<{ collection: string; id: string; data: any }>,
    update: [] as Array<{ collection: string; id: string; data: any }>,
    add: [] as Array<{ collection: string; data: any }>,
    delete: [] as Array<{ collection: string; id: string }>,
    query: [] as Array<{ collection: string; conditions: any[] }>,
};

/**
 * Reset all mocks between tests
 */
export function resetMocks(): void {
    mockDocuments.clear();
    mockQueryResults.clear();
    mockCalls.get.length = 0;
    mockCalls.set.length = 0;
    mockCalls.update.length = 0;
    mockCalls.add.length = 0;
    mockCalls.delete.length = 0;
    mockCalls.query.length = 0;
}

/**
 * Set a mock document for a collection
 */
export function setMockDocument(collection: string, id: string, data: any): void {
    if (!mockDocuments.has(collection)) {
        mockDocuments.set(collection, new Map());
    }
    mockDocuments.get(collection)!.set(id, data);
}

/**
 * Set mock query results for a collection
 */
export function setMockQueryResults(collection: string, results: any[]): void {
    mockQueryResults.set(collection, results);
}

/**
 * Get a mock document (used internally)
 */
function getMockDocument(collection: string, id: string): any | undefined {
    return mockDocuments.get(collection)?.get(id);
}

/**
 * Get mock query results (used internally)
 */
function getMockQueryResults(collection: string): any[] {
    return mockQueryResults.get(collection) || [];
}

/**
 * Create a mock Timestamp
 */
export function createMockTimestamp(date: Date = new Date()): any {
    return {
        toDate: () => date,
        toMillis: () => date.getTime(),
        seconds: Math.floor(date.getTime() / 1000),
        nanoseconds: 0,
    };
}

// ============================================================================
// MOCK FIRESTORE IMPLEMENTATION
// ============================================================================

function createStatefulMockDocRef(collection: string, id: string) {
    return {
        id,
        get: jest.fn().mockImplementation(async () => {
            mockCalls.get.push({ collection, id });
            const data = getMockDocument(collection, id);
            return {
                id,
                exists: data !== undefined,
                data: () => data,
                ref: { id },
            };
        }),
        set: jest.fn().mockImplementation(async (data: any) => {
            mockCalls.set.push({ collection, id, data });
            setMockDocument(collection, id, data);
            return undefined;
        }),
        update: jest.fn().mockImplementation(async (data: any) => {
            mockCalls.update.push({ collection, id, data });
            const existing = getMockDocument(collection, id) || {};
            setMockDocument(collection, id, { ...existing, ...data });
            return undefined;
        }),
        delete: jest.fn().mockImplementation(async () => {
            mockCalls.delete.push({ collection, id });
            mockDocuments.get(collection)?.delete(id);
            return undefined;
        }),
    };
}

function createStatefulMockCollectionRef(collection: string) {
    const collectionRef: any = {
        doc: jest.fn((id?: string) => {
            const docId = id || `auto-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
            return createStatefulMockDocRef(collection, docId);
        }),
        add: jest.fn().mockImplementation(async (data: any) => {
            const id = `auto-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
            mockCalls.add.push({ collection, data });
            setMockDocument(collection, id, { ...data, id });
            return { id };
        }),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        startAfter: jest.fn().mockReturnThis(),
        get: jest.fn().mockImplementation(async () => {
            mockCalls.query.push({ collection, conditions: [] });
            const results = getMockQueryResults(collection);
            const docs = results.map((data, index) => ({
                id: data.id || `doc-${index}`,
                exists: true,
                data: () => data,
                ref: { id: data.id || `doc-${index}` },
            }));
            return {
                empty: docs.length === 0,
                size: docs.length,
                docs,
                forEach: (fn: (doc: any) => void) => docs.forEach(fn),
            };
        }),
    };
    return collectionRef;
}

function createStatefulMockBatch() {
    const operations: Array<{ type: string; ref: any; data?: any }> = [];
    return {
        set: jest.fn((ref: any, data: any) => {
            operations.push({ type: 'set', ref, data });
            return undefined;
        }),
        update: jest.fn((ref: any, data: any) => {
            operations.push({ type: 'update', ref, data });
            return undefined;
        }),
        delete: jest.fn((ref: any) => {
            operations.push({ type: 'delete', ref });
            return undefined;
        }),
        commit: jest.fn().mockResolvedValue(undefined),
    };
}

export const mockFirestore = {
    collection: jest.fn((name: string) => createStatefulMockCollectionRef(name)),
    batch: jest.fn(() => createStatefulMockBatch()),
    FieldPath: {
        documentId: jest.fn(() => '__name__'),
    },
};

export const mockMessaging = {
    sendEachForMulticast: jest.fn().mockResolvedValue({
        successCount: 0,
        failureCount: 0,
        responses: [],
    }),
};

// ============================================================================
// MOCK ADMIN MODULE (for jest.mock)
// ============================================================================

export const mockAdmin = {
    initializeApp: jest.fn(),
    apps: [{}], // Pretend already initialized
    firestore: jest.fn(() => mockFirestore),
    messaging: jest.fn(() => mockMessaging),
};
