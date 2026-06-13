/**
 * Unit Tests for CampaignManager
 *
 * Tests campaign operations including:
 * - Campaign creation
 * - Campaign approval
 * - Campaign execution with FCM delivery
 * - Campaign queries
 */

import {
    createMockFirestore,
    createMockMessaging,
    createMockQuerySnapshot,
    createMockDocumentSnapshot,
    createMockUser,
    createMockSegment,
    createMockCampaign,
    mockTimestamp,
} from '../mocks/firestore.mock';

// ============================================================================
// MOCK SETUP - Must be before imports
// ============================================================================

const { firestore: mockFirestore, collectionRef, docRef, batch: mockBatch } = createMockFirestore();
const mockMessaging = createMockMessaging();

// Mock getMultiSegmentUsers from segmentEngine
const mockGetMultiSegmentUsers = jest.fn();

jest.mock('firebase-admin', () => ({
    initializeApp: jest.fn(),
    firestore: jest.fn(() => mockFirestore),
    messaging: jest.fn(() => mockMessaging),
    credential: {
        applicationDefault: jest.fn(),
    },
}));

jest.mock('firebase-admin/firestore', () => ({
    Timestamp: mockTimestamp,
    FieldPath: {
        documentId: jest.fn(() => '__name__'),
    },
}));

// Mock the segmentEngine dependency
jest.mock('../../src/services/segmentation/segmentEngine', () => ({
    getMultiSegmentUsers: (...args: any[]) => mockGetMultiSegmentUsers(...args),
}));

// Now import the module under test
import {
    createCampaign,
    approveCampaign,
    executeCampaign,
    getCampaignsByStatus,
    getScheduledCampaignsReadyToExecute,
} from '../../src/services/campaigns/campaignManager';

// ============================================================================
// TEST DATA
// ============================================================================

function createValidCampaignInput() {
    return {
        name: 'Test Campaign',
        type: 'retention' as const,
        segment_ids: ['segment_123'],
        content: {
            title: 'Hello!',
            body: 'Welcome back to WittyKeys',
            cta_text: 'Open App',
            cta_deep_link: 'wittykeys://home',
        },
        channels: {
            fcm: { enabled: true },
        },
        scheduling: {
            send_immediately: false,
            scheduled_send_time: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        },
    };
}

function createMockUsersWithTokens(count: number) {
    return Array.from({ length: count }, (_, i) => ({
        user_id: `user_${i}`,
        segment_ids: ['segment_123'],
        fcm_token: 'a'.repeat(100), // Valid FCM token
        email: `user${i}@example.com`,
    }));
}

// ============================================================================
// TESTS
// ============================================================================

describe('CampaignManager', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetMultiSegmentUsers.mockReset();
    });

    // ========================================================================
    // createCampaign
    // ========================================================================

    describe('createCampaign', () => {
        it('creates a campaign with draft status', async () => {
            // Mock segment exists
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('segment_123', createMockSegment()));

            // Mock audience calculation
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(50));

            // Mock add returns new doc ref
            collectionRef.add.mockResolvedValue({ id: 'new_campaign_id' });

            const input = createValidCampaignInput();
            const result = await createCampaign(input, 'admin@test.com');

            expect(result.campaign_id).toBe('new_campaign_id');
            expect(result.status).toBe('draft');
            expect(result.audience_size).toBe(50);
        });

        it('throws error when segment not found', async () => {
            // Mock segment not found
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('missing', null, false));

            const input = createValidCampaignInput();
            await expect(createCampaign(input, 'admin@test.com')).rejects.toThrow('Segment not found');
        });

        it('calculates correct audience size', async () => {
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('segment_123', createMockSegment()));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(150));
            collectionRef.add.mockResolvedValue({ id: 'campaign_id' });

            const input = createValidCampaignInput();
            const result = await createCampaign(input, 'admin@test.com');

            expect(result.audience_size).toBe(150);
        });

        it('handles multiple segments', async () => {
            // Mock both segments exist
            docRef.get
                .mockResolvedValueOnce(createMockDocumentSnapshot('seg_1', createMockSegment()))
                .mockResolvedValueOnce(createMockDocumentSnapshot('seg_2', createMockSegment()));

            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(200));
            collectionRef.add.mockResolvedValue({ id: 'campaign_id' });

            const input = {
                ...createValidCampaignInput(),
                segment_ids: ['seg_1', 'seg_2'],
            };

            const result = await createCampaign(input, 'admin@test.com');
            expect(result.audience_size).toBe(200);
        });

        it('sets FCM channel config correctly', async () => {
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('segment_123', createMockSegment()));
            mockGetMultiSegmentUsers.mockResolvedValue([]);
            collectionRef.add.mockResolvedValue({ id: 'campaign_id' });

            const input = createValidCampaignInput();
            await createCampaign(input, 'admin@test.com');

            // Verify add was called with FCM config
            expect(collectionRef.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    channels: expect.objectContaining({
                        fcm: { enabled: true },
                    }),
                })
            );
        });

        it('sets email channel config correctly', async () => {
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('segment_123', createMockSegment()));
            mockGetMultiSegmentUsers.mockResolvedValue([]);
            collectionRef.add.mockResolvedValue({ id: 'campaign_id' });

            const input = {
                ...createValidCampaignInput(),
                channels: {
                    email: { enabled: true, subject: 'Test Subject' },
                },
            };

            await createCampaign(input, 'admin@test.com');

            expect(collectionRef.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    channels: expect.objectContaining({
                        email: { enabled: true, subject: 'Test Subject' },
                    }),
                })
            );
        });

        it('handles immediate scheduling', async () => {
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('segment_123', createMockSegment()));
            mockGetMultiSegmentUsers.mockResolvedValue([]);
            collectionRef.add.mockResolvedValue({ id: 'campaign_id' });

            const input = {
                ...createValidCampaignInput(),
                scheduling: { send_immediately: true },
            };

            await createCampaign(input, 'admin@test.com');

            expect(collectionRef.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    scheduling: expect.objectContaining({
                        send_immediately: true,
                    }),
                })
            );
        });
    });

    // ========================================================================
    // approveCampaign
    // ========================================================================

    describe('approveCampaign', () => {
        it('transitions draft campaign to scheduled', async () => {
            const campaign = createMockCampaign({
                status: 'draft',
                scheduling: { send_immediately: false },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));

            const result = await approveCampaign('campaign_123', 'approver@test.com');

            expect(result.status).toBe('scheduled');
            expect(docRef.update).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'scheduled' })
            );
        });

        it('transitions to executing when send_immediately is true', async () => {
            const campaign = createMockCampaign({
                status: 'draft',
                scheduling: { send_immediately: true },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));

            const result = await approveCampaign('campaign_123', 'approver@test.com');

            expect(result.status).toBe('executing');
        });

        it('throws error when campaign not found', async () => {
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('missing', null, false));

            await expect(approveCampaign('missing_campaign', 'approver@test.com'))
                .rejects.toThrow('Campaign not found');
        });

        it('throws error when campaign is not in draft status', async () => {
            const campaign = createMockCampaign({ status: 'completed' });
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));

            await expect(approveCampaign('campaign_123', 'approver@test.com'))
                .rejects.toThrow('Campaign cannot be approved');
        });

        it('throws error for scheduled campaign', async () => {
            const campaign = createMockCampaign({ status: 'scheduled' });
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));

            await expect(approveCampaign('campaign_123', 'approver@test.com'))
                .rejects.toThrow('Campaign cannot be approved');
        });
    });

    // ========================================================================
    // executeCampaign
    // ========================================================================

    describe('executeCampaign', () => {
        it('throws error when campaign not found', async () => {
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('missing', null, false));

            await expect(executeCampaign({ campaign_id: 'missing' }))
                .rejects.toThrow('Campaign not found');
        });

        it('throws error for draft campaign', async () => {
            const campaign = createMockCampaign({ status: 'draft' });
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));

            await expect(executeCampaign({ campaign_id: 'campaign_123' }))
                .rejects.toThrow('Campaign cannot be executed');
        });

        it('throws error for completed campaign', async () => {
            const campaign = createMockCampaign({ status: 'completed' });
            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));

            await expect(executeCampaign({ campaign_id: 'campaign_123' }))
                .rejects.toThrow('Campaign cannot be executed');
        });

        it('executes scheduled campaign successfully', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(10));
            mockMessaging.sendEachForMulticast.mockResolvedValue({
                successCount: 10,
                failureCount: 0,
                responses: Array(10).fill({ success: true }),
            });

            const result = await executeCampaign({ campaign_id: 'campaign_123' });

            expect(result.total_sent).toBe(10);
            expect(result.channel_results.fcm).toEqual({ sent: 10, failed: 0, invalidated: 0 });
        });

        it('executes executing campaign successfully', async () => {
            const campaign = createMockCampaign({
                status: 'executing',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(5));
            mockMessaging.sendEachForMulticast.mockResolvedValue({
                successCount: 5,
                failureCount: 0,
                responses: Array(5).fill({ success: true }),
            });

            const result = await executeCampaign({ campaign_id: 'campaign_123' });
            expect(result.total_sent).toBe(5);
        });

        it('returns 0 sent when no users have FCM tokens', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));

            // Users without valid FCM tokens
            mockGetMultiSegmentUsers.mockResolvedValue([
                { user_id: 'user_1', segment_ids: ['seg_1'], fcm_token: 'short' }, // Too short
                { user_id: 'user_2', segment_ids: ['seg_1'] }, // No token
            ]);

            const result = await executeCampaign({ campaign_id: 'campaign_123' });

            expect(result.channel_results.fcm).toEqual({ sent: 0, failed: 0, invalidated: 0 });
        });

        it('filters out invalid FCM tokens (< 80 chars)', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));

            mockGetMultiSegmentUsers.mockResolvedValue([
                { user_id: 'user_1', segment_ids: ['seg_1'], fcm_token: 'a'.repeat(100) }, // Valid
                { user_id: 'user_2', segment_ids: ['seg_1'], fcm_token: 'a'.repeat(50) },  // Invalid
                { user_id: 'user_3', segment_ids: ['seg_1'], fcm_token: 'a'.repeat(100) }, // Valid
            ]);

            mockMessaging.sendEachForMulticast.mockResolvedValue({
                successCount: 2,
                failureCount: 0,
                responses: [{ success: true }, { success: true }],
            });

            const result = await executeCampaign({ campaign_id: 'campaign_123' });

            // Should only send to 2 valid tokens
            expect(mockMessaging.sendEachForMulticast).toHaveBeenCalledWith(
                expect.objectContaining({
                    tokens: expect.arrayContaining(['a'.repeat(100)]),
                })
            );
            expect(result.channel_results.fcm?.sent).toBe(2);
        });

        it('handles partial FCM failures', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(10));

            mockMessaging.sendEachForMulticast.mockResolvedValue({
                successCount: 7,
                failureCount: 3,
                responses: [
                    ...Array(7).fill({ success: true }),
                    { success: false, error: { code: 'messaging/internal-error' } },
                    { success: false, error: { code: 'messaging/internal-error' } },
                    { success: false, error: { code: 'messaging/internal-error' } },
                ],
            });

            const result = await executeCampaign({ campaign_id: 'campaign_123' });

            expect(result.channel_results.fcm?.sent).toBe(7);
            expect(result.channel_results.fcm?.failed).toBe(3);
        });

        it('tracks invalidated tokens', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(5));

            mockMessaging.sendEachForMulticast.mockResolvedValue({
                successCount: 3,
                failureCount: 2,
                responses: [
                    { success: true },
                    { success: true },
                    { success: true },
                    { success: false, error: { code: 'messaging/registration-token-not-registered' } },
                    { success: false, error: { code: 'messaging/registration-token-not-registered' } },
                ],
            });

            const result = await executeCampaign({ campaign_id: 'campaign_123' });

            expect(result.channel_results.fcm?.invalidated).toBe(2);
        });

        it('handles FCM batch errors gracefully', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(100));

            mockMessaging.sendEachForMulticast.mockRejectedValue(new Error('FCM service unavailable'));

            const result = await executeCampaign({ campaign_id: 'campaign_123' });

            // Should count all as failed
            expect(result.channel_results.fcm?.failed).toBe(100);
        });

        it('batches large audiences at 500', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(1200));

            mockMessaging.sendEachForMulticast.mockResolvedValue({
                successCount: 500,
                failureCount: 0,
                responses: Array(500).fill({ success: true }),
            });

            await executeCampaign({ campaign_id: 'campaign_123' });

            // Should be called 3 times (500 + 500 + 200)
            expect(mockMessaging.sendEachForMulticast).toHaveBeenCalledTimes(3);
        });

        it('updates campaign status to completed', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(5));
            mockMessaging.sendEachForMulticast.mockResolvedValue({
                successCount: 5,
                failureCount: 0,
                responses: Array(5).fill({ success: true }),
            });

            await executeCampaign({ campaign_id: 'campaign_123' });

            // Verify status update to completed
            expect(docRef.update).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'completed' })
            );
        });

        it('records campaign events', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { fcm: { enabled: true } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(5));
            mockMessaging.sendEachForMulticast.mockResolvedValue({
                successCount: 5,
                failureCount: 0,
                responses: Array(5).fill({ success: true }),
            });

            await executeCampaign({ campaign_id: 'campaign_123' });

            // Verify batch operations for event recording
            expect(mockBatch.set).toHaveBeenCalled();
            expect(mockBatch.commit).toHaveBeenCalled();
        });

        it('handles email channel (not implemented yet)', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { email: { enabled: true, subject: 'Test' } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(10));

            const result = await executeCampaign({ campaign_id: 'campaign_123' });

            expect(result.channel_results.email).toEqual({ sent: 0, failed: 0 });
        });

        it('handles whatsapp channel (not implemented yet)', async () => {
            const campaign = createMockCampaign({
                status: 'scheduled',
                channels: { whatsapp: { enabled: true, template_id: 'test_template' } },
            });

            docRef.get.mockResolvedValue(createMockDocumentSnapshot('campaign_123', campaign));
            mockGetMultiSegmentUsers.mockResolvedValue(createMockUsersWithTokens(10));

            const result = await executeCampaign({ campaign_id: 'campaign_123' });

            expect(result.channel_results.whatsapp).toEqual({ sent: 0, failed: 0 });
        });
    });

    // ========================================================================
    // getCampaignsByStatus
    // ========================================================================

    describe('getCampaignsByStatus', () => {
        it('returns campaigns filtered by status', async () => {
            const campaigns = [
                { id: 'c1', data: createMockCampaign({ name: 'Campaign 1', status: 'draft' }) },
                { id: 'c2', data: createMockCampaign({ name: 'Campaign 2', status: 'draft' }) },
            ];

            collectionRef.get.mockResolvedValue(createMockQuerySnapshot(campaigns));

            const result = await getCampaignsByStatus('draft');

            expect(result).toHaveLength(2);
            expect(result[0].name).toBe('Campaign 1');
            expect(result[1].name).toBe('Campaign 2');
        });

        it('returns empty array when no campaigns match', async () => {
            collectionRef.get.mockResolvedValue(createMockQuerySnapshot([]));

            const result = await getCampaignsByStatus('completed');

            expect(result).toEqual([]);
        });

        it('orders by created_at descending', async () => {
            collectionRef.get.mockResolvedValue(createMockQuerySnapshot([]));

            await getCampaignsByStatus('draft');

            expect(collectionRef.orderBy).toHaveBeenCalledWith('created_at', 'desc');
        });

        it('limits results to 50', async () => {
            collectionRef.get.mockResolvedValue(createMockQuerySnapshot([]));

            await getCampaignsByStatus('draft');

            expect(collectionRef.limit).toHaveBeenCalledWith(50);
        });
    });

    // ========================================================================
    // getScheduledCampaignsReadyToExecute
    // ========================================================================

    describe('getScheduledCampaignsReadyToExecute', () => {
        it('returns campaigns with past scheduled time', async () => {
            const campaigns = [
                { id: 'c1', data: createMockCampaign({ status: 'scheduled' }) },
            ];

            collectionRef.get.mockResolvedValue(createMockQuerySnapshot(campaigns));

            const result = await getScheduledCampaignsReadyToExecute();

            expect(result).toHaveLength(1);
        });

        it('returns empty array when no scheduled campaigns', async () => {
            collectionRef.get.mockResolvedValue(createMockQuerySnapshot([]));

            const result = await getScheduledCampaignsReadyToExecute();

            expect(result).toEqual([]);
        });

        it('queries for scheduled status', async () => {
            collectionRef.get.mockResolvedValue(createMockQuerySnapshot([]));

            await getScheduledCampaignsReadyToExecute();

            expect(collectionRef.where).toHaveBeenCalledWith('status', '==', 'scheduled');
        });
    });
});
