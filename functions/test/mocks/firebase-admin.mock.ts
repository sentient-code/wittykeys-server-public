/**
 * Firebase Admin Mock
 *
 * Provides comprehensive mocking for Firestore and FCM operations
 */

// Mock Timestamp
export const mockTimestamp = {
    toDate: () => new Date('2026-01-30T12:00:00Z'),
    seconds: 1769954400,
    nanoseconds: 0,
};

export const createMockTimestamp = (date: Date = new Date()) => ({
    toDate: () => date,
    seconds: Math.floor(date.getTime() / 1000),
    nanoseconds: 0,
});

// Mock document reference
export interface MockDocumentReference {
    id: string;
    get: jest.Mock;
    set: jest.Mock;
    update: jest.Mock;
}

export const createMockDocRef = (id: string, data: any = null): MockDocumentReference => ({
    id,
    get: jest.fn().mockResolvedValue({
        id,
        exists: data !== null,
        data: () => data,
        ref: { id },
    }),
    set: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue(undefined),
});

// Mock document snapshot
export interface MockDocumentSnapshot {
    id: string;
    exists: boolean;
    data: () => any;
    ref: MockDocumentReference;
}

export const createMockDocSnapshot = (id: string, data: any): MockDocumentSnapshot => ({
    id,
    exists: data !== null,
    data: () => data,
    ref: createMockDocRef(id, data),
});

// Mock query snapshot
export interface MockQuerySnapshot {
    docs: MockDocumentSnapshot[];
    empty: boolean;
}

export const createMockQuerySnapshot = (docs: Array<{ id: string; data: any }>): MockQuerySnapshot => ({
    docs: docs.map(d => createMockDocSnapshot(d.id, d.data)),
    empty: docs.length === 0,
});

// Mock collection reference with chaining
export interface MockCollectionReference {
    doc: jest.Mock;
    add: jest.Mock;
    where: jest.Mock;
    orderBy: jest.Mock;
    limit: jest.Mock;
    get: jest.Mock;
}

export const createMockCollection = (): MockCollectionReference => {
    const collection: MockCollectionReference = {
        doc: jest.fn((id?: string) => createMockDocRef(id || 'auto-generated-id')),
        add: jest.fn().mockResolvedValue(createMockDocRef('new-doc-id')),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        get: jest.fn().mockResolvedValue(createMockQuerySnapshot([])),
    };
    // Enable chaining
    collection.where.mockReturnValue(collection);
    collection.orderBy.mockReturnValue(collection);
    collection.limit.mockReturnValue(collection);
    return collection;
};

// Mock batch
export interface MockBatch {
    set: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    commit: jest.Mock;
}

export const createMockBatch = (): MockBatch => ({
    set: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
});

// Mock Firestore
export interface MockFirestore {
    collection: jest.Mock;
    batch: jest.Mock;
}

// Global mocks that can be configured per test
export let mockFirestoreCollection: jest.Mock;
export let mockFirestoreBatch: MockBatch;
export let mockMessagingSend: jest.Mock;

export const resetMocks = () => {
    mockFirestoreBatch = createMockBatch();
    mockFirestoreCollection = jest.fn(() => createMockCollection());
    mockMessagingSend = jest.fn().mockResolvedValue({
        successCount: 0,
        failureCount: 0,
        responses: [],
    });
};

// Initialize mocks
resetMocks();

// Firebase Admin module mock
const firebaseAdmin = {
    initializeApp: jest.fn(),
    firestore: jest.fn(() => ({
        collection: mockFirestoreCollection,
        batch: jest.fn(() => mockFirestoreBatch),
    })),
    messaging: jest.fn(() => ({
        sendEachForMulticast: mockMessagingSend,
    })),
};

// Timestamp mock
export const Timestamp = {
    now: jest.fn(() => mockTimestamp),
    fromDate: jest.fn((date: Date) => createMockTimestamp(date)),
};

export default firebaseAdmin;
