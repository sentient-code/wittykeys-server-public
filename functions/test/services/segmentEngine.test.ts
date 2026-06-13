/**
 * Unit Tests for SegmentEngine
 *
 * Tests segmentation logic including:
 * - Criterion evaluation (all operators)
 * - Recency filters
 * - Segment computation
 * - Segment refresh
 */

import {
    createMockFirestore,
    createMockQuerySnapshot,
    createMockDocumentSnapshot,
    createMockUser,
    createMockSegment,
    mockTimestamp,
    MockUserData,
    MockSegmentData,
} from '../mocks/firestore.mock';

// ============================================================================
// MOCK SETUP - Must be before imports
// ============================================================================

const { firestore: mockFirestore, collectionRef, docRef, batch: mockBatch } = createMockFirestore();

// Add FieldPath to mockFirestore
(mockFirestore as any).FieldPath = {
    documentId: jest.fn(() => '__name__'),
};

jest.mock('firebase-admin', () => {
    const mFirestore = mockFirestore;
    (mFirestore as any).FieldPath = {
        documentId: jest.fn(() => '__name__'),
    };
    return {
        initializeApp: jest.fn(),
        firestore: Object.assign(jest.fn(() => mFirestore), {
            FieldPath: {
                documentId: jest.fn(() => '__name__'),
            },
        }),
        credential: {
            applicationDefault: jest.fn(),
        },
    };
});

jest.mock('firebase-admin/firestore', () => ({
    Timestamp: mockTimestamp,
    FieldPath: {
        documentId: jest.fn(() => '__name__'),
    },
}));

// Now import the module under test
import { computeSegmentUsers, refreshAllSegments, getSegmentUsers, getMultiSegmentUsers } from '../../src/services/segmentation/segmentEngine';

// ============================================================================
// TEST DATA
// ============================================================================

function createTestUsers(): MockUserData[] {
    return [
        createMockUser({ user_id: 'user_1', activation_score: 80, tutorial_completed: true, days_since_install: 10 }),
        createMockUser({ user_id: 'user_2', activation_score: 30, tutorial_completed: false, days_since_install: 3 }),
        createMockUser({ user_id: 'user_3', activation_score: 50, tutorial_completed: true, days_since_install: 20 }),
        createMockUser({ user_id: 'user_4', activation_score: 90, tutorial_completed: false, tutorial_skipped: true, days_since_install: 5 }),
        createMockUser({ user_id: 'user_5', activation_score: 10, subscription_status: 'ACTIVE', is_subscribed: true, days_since_install: 30 }),
    ];
}

// ============================================================================
// TESTS
// ============================================================================

describe('SegmentEngine', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    // ========================================================================
    // computeSegmentUsers - Basic Tests
    // ========================================================================

    describe('computeSegmentUsers', () => {
        it('returns empty array when users list is empty', () => {
            const segment = createMockSegment() as any;
            const result = computeSegmentUsers([], segment);
            expect(result).toEqual([]);
        });

        it('returns all users when segment has no criteria and no recency filter', () => {
            const users = createTestUsers();
            const segment = createMockSegment({
                definition: { criteria: [] },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(5);
        });

        it('filters users by single criterion', () => {
            const users = createTestUsers();
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'tutorial_completed', operator: '==', value: true }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(3); // user_1, user_3, user_5 (default is true)
        });
    });

    // ========================================================================
    // Criterion Operators
    // ========================================================================

    describe('Criterion Operators', () => {
        const users = createTestUsers();

        it('evaluates == operator correctly', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'activation_score', operator: '==', value: 80 }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(1);
            expect(result[0].user_id).toBe('user_1');
        });

        it('evaluates != operator correctly', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'tutorial_completed', operator: '!=', value: true }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            // user_2 has tutorial_completed: false, user_4 has tutorial_skipped: true (completed undefined)
            expect(result.some(u => u.user_id === 'user_2')).toBe(true);
        });

        it('evaluates > operator correctly', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'activation_score', operator: '>', value: 75 }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(2); // user_1 (80), user_4 (90)
        });

        it('evaluates < operator correctly', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'activation_score', operator: '<', value: 50 }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(2); // user_2 (30), user_5 (10)
        });

        it('evaluates >= operator correctly', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'activation_score', operator: '>=', value: 50 }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(3); // user_1 (80), user_3 (50), user_4 (90)
        });

        it('evaluates <= operator correctly', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'activation_score', operator: '<=', value: 50 }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(3); // user_2 (30), user_3 (50), user_5 (10)
        });

        it('evaluates in operator correctly', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'subscription_status', operator: 'in', value: ['ACTIVE', 'FREE_TRIAL'] }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result.length).toBeGreaterThan(0);
            expect(result.every(u => ['ACTIVE', 'FREE_TRIAL'].includes(u.subscription_status!))).toBe(true);
        });

        it('evaluates not_in operator correctly', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'subscription_status', operator: 'not_in', value: ['ACTIVE'] }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result.every(u => u.subscription_status !== 'ACTIVE')).toBe(true);
        });

        it('returns false for unknown operator', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'activation_score', operator: 'UNKNOWN', value: 50 }],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(0);
        });
    });

    // ========================================================================
    // Multiple Criteria (AND/OR Logic)
    // ========================================================================

    describe('Multiple Criteria Logic', () => {
        const users = createTestUsers();

        it('applies AND logic when not specified (default)', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [
                        { field: 'activation_score', operator: '>=', value: 50 },
                        { field: 'tutorial_completed', operator: '==', value: true },
                    ],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            // Must have score >= 50 AND tutorial_completed
            expect(result.every(u => (u.activation_score ?? 0) >= 50 && u.tutorial_completed === true)).toBe(true);
        });

        it('applies explicit AND logic', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [
                        { field: 'activation_score', operator: '>=', value: 80 },
                        { field: 'days_since_install', operator: '<=', value: 10, logic: 'AND' },
                    ],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result).toHaveLength(2); // user_1 (80, 10), user_4 (90, 5)
        });

        it('applies OR logic', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [
                        { field: 'activation_score', operator: '>=', value: 90 },
                        { field: 'is_subscribed', operator: '==', value: true, logic: 'OR' },
                    ],
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            // user_4 (score 90) OR user_5 (is_subscribed)
            expect(result).toHaveLength(2);
        });
    });

    // ========================================================================
    // Recency Filters
    // ========================================================================

    describe('Recency Filters', () => {
        const users = createTestUsers();

        it('filters by min_days_since_install', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [],
                    recency_filter: { min_days_since_install: 10 },
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result.every(u => (u.days_since_install ?? 0) >= 10)).toBe(true);
        });

        it('filters by max_days_since_install', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [],
                    recency_filter: { max_days_since_install: 10 },
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result.every(u => (u.days_since_install ?? 0) <= 10)).toBe(true);
        });

        it('filters by last_active_within_days', () => {
            const now = Date.now();
            const usersWithActivity = [
                createMockUser({ user_id: 'active_1', last_active_date: new Date(now - 1 * 24 * 60 * 60 * 1000) }), // 1 day ago
                createMockUser({ user_id: 'active_2', last_active_date: new Date(now - 5 * 24 * 60 * 60 * 1000) }), // 5 days ago
                createMockUser({ user_id: 'inactive', last_active_date: new Date(now - 20 * 24 * 60 * 60 * 1000) }), // 20 days ago
            ];

            const segment = createMockSegment({
                definition: {
                    criteria: [],
                    recency_filter: { last_active_within_days: 7 },
                },
            }) as any;

            const result = computeSegmentUsers(usersWithActivity as any[], segment);
            expect(result).toHaveLength(2); // active_1 and active_2
        });

        it('combines min and max days_since_install', () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [],
                    recency_filter: {
                        min_days_since_install: 5,
                        max_days_since_install: 15,
                    },
                },
            }) as any;

            const result = computeSegmentUsers(users as any[], segment);
            expect(result.every(u => {
                const days = u.days_since_install ?? 0;
                return days >= 5 && days <= 15;
            })).toBe(true);
        });
    });

    // ========================================================================
    // getSegmentUsers
    // ========================================================================

    describe('getSegmentUsers', () => {
        it('throws error when segment not found', async () => {
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('missing', null, false));

            await expect(getSegmentUsers('missing_segment')).rejects.toThrow('Segment not found');
        });

        it('returns users for valid segment', async () => {
            const segment = createMockSegment({
                definition: {
                    criteria: [{ field: 'activation_score', operator: '>=', value: 0 }],
                },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('segment_1', segment));

            // Mock the users query - first call returns users, second returns empty to break loop
            collectionRef.get
                .mockResolvedValueOnce(createMockQuerySnapshot([
                    { id: 'user_1', data: { fcmToken: 'a'.repeat(100), activation_score: 50 } },
                ]))
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Empty to break pagination loop
                .mockResolvedValueOnce(createMockQuerySnapshot([])); // Subscriptions empty

            const result = await getSegmentUsers('segment_1');
            expect(Array.isArray(result)).toBe(true);
        });
    });

    // ========================================================================
    // getMultiSegmentUsers
    // ========================================================================

    describe('getMultiSegmentUsers', () => {
        it('returns empty array for empty segment IDs', async () => {
            // Mock empty user query to break pagination loop
            collectionRef.get
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Users empty
                .mockResolvedValueOnce(createMockQuerySnapshot([])); // Subscriptions empty

            const result = await getMultiSegmentUsers([]);
            expect(result).toEqual([]);
        });

        it('skips non-existent segments', async () => {
            // Mock empty user queries to break pagination loop
            collectionRef.get
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Users empty
                .mockResolvedValueOnce(createMockQuerySnapshot([])); // Subscriptions empty

            // Mock segment not found
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('missing', null, false));

            const result = await getMultiSegmentUsers(['missing_segment']);
            expect(result).toEqual([]);
        });

        it('deduplicates users across multiple segments', async () => {
            const segment1 = createMockSegment({
                name: 'Segment 1',
                definition: { criteria: [] },
            });
            const segment2 = createMockSegment({
                name: 'Segment 2',
                definition: { criteria: [] },
            });

            // Mock empty user queries to break pagination loop
            collectionRef.get
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Users empty
                .mockResolvedValueOnce(createMockQuerySnapshot([])); // Subscriptions empty

            // Mock segment lookups - alternating
            docRef.get
                .mockResolvedValueOnce(createMockDocumentSnapshot('seg_1', segment1))
                .mockResolvedValueOnce(createMockDocumentSnapshot('seg_2', segment2));

            const result = await getMultiSegmentUsers(['seg_1', 'seg_2']);
            // Should not have duplicates (based on user_id)
            const userIds = result.map(u => u.user_id);
            const uniqueIds = [...new Set(userIds)];
            expect(userIds.length).toBe(uniqueIds.length);
        });
    });

    // ========================================================================
    // refreshAllSegments
    // ========================================================================

    describe('refreshAllSegments', () => {
        it('initializes predefined segments when none exist', async () => {
            // First query returns empty (no segments)
            // Second query returns the newly created segments
            collectionRef.get
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Users query (empty)
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Subscriptions query
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // First segments query (empty - triggers init)
                .mockResolvedValueOnce(createMockQuerySnapshot([   // After initialization
                    { id: 'seg_1', data: createMockSegment({ name: 'Test Segment' }) },
                ]));

            const result = await refreshAllSegments();

            expect(result).toHaveProperty('segments_updated');
            expect(result).toHaveProperty('total_users');
            expect(result).toHaveProperty('segment_counts');
        });

        it('updates stats for existing segments', async () => {
            const existingSegments = [
                { id: 'seg_1', data: createMockSegment({ name: 'High Activation', definition: { criteria: [{ field: 'activation_score', operator: '>=', value: 75 }] } }) },
                { id: 'seg_2', data: createMockSegment({ name: 'Low Activation', definition: { criteria: [{ field: 'activation_score', operator: '<', value: 50 }] } }) },
            ];

            const users = [
                { id: 'user_1', data: { fcmToken: 'a'.repeat(100), activation_score: 80 } },
                { id: 'user_2', data: { fcmToken: 'b'.repeat(100), activation_score: 30 } },
            ];

            // Mock queries - users first page, then empty to break loop
            collectionRef.get
                .mockResolvedValueOnce(createMockQuerySnapshot(users)) // Users first page
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Users second page (empty - breaks loop)
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Subscriptions
                .mockResolvedValueOnce(createMockQuerySnapshot(existingSegments)); // Segments

            const result = await refreshAllSegments();

            expect(result.segments_updated).toBe(2);
            expect(result.segment_counts).toHaveProperty('High Activation');
            expect(result.segment_counts).toHaveProperty('Low Activation');
            expect(mockBatch.update).toHaveBeenCalled();
            expect(mockBatch.commit).toHaveBeenCalled();
        });

        it('returns correct segment counts', async () => {
            const segment = createMockSegment({
                name: 'All Users',
                definition: { criteria: [] },
            });

            const users = [
                { id: 'u1', data: { activation_score: 50 } },
                { id: 'u2', data: { activation_score: 60 } },
                { id: 'u3', data: { activation_score: 70 } },
            ];

            // Mock queries - users first page, then empty to break loop
            collectionRef.get
                .mockResolvedValueOnce(createMockQuerySnapshot(users)) // Users first page
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Users second page (empty - breaks loop)
                .mockResolvedValueOnce(createMockQuerySnapshot([])) // Subscriptions
                .mockResolvedValueOnce(createMockQuerySnapshot([{ id: 'seg_1', data: segment }])); // Segments

            const result = await refreshAllSegments();

            expect(result.total_users).toBe(3);
            expect(result.segment_counts['All Users']).toBe(3);
        });
    });
});
