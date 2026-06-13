/**
 * Unit Tests for Orchestrator
 *
 * Tests multi-channel delivery coordination, FCM batching, and error handling
 */

import {
    createMockCampaign,
    createMockUsers,
    createMockUser,
    createUsersWithInvalidTokens,
    createUsersWithoutTokens,
    createUsersWithInvalidEmails,
    createUsersWithInvalidPhones,
    campaignAllChannels,
    campaignNoChannels,
    generateValidFCMToken,
} from '../../fixtures/campaigns.fixtures';
import {
    createMockFCMResponse,
    createSuccessFCMResponse,
    createFailedFCMResponse,
    createPartialInvalidFCMResponse,
    FCM_ERROR_CODES,
} from '../../mocks/fcm.mock';

// Mock firebase-admin
const mockSendEachForMulticast = jest.fn();

jest.mock('firebase-admin', () => ({
    firestore: jest.fn(() => ({
        collection: jest.fn(() => ({
            doc: jest.fn(() => ({
                get: jest.fn(),
                set: jest.fn(),
                update: jest.fn(),
            })),
            add: jest.fn(),
        })),
    })),
    messaging: jest.fn(() => ({
        sendEachForMulticast: mockSendEachForMulticast,
    })),
    initializeApp: jest.fn(),
}));

// Import after mocking
import { orchestrateDelivery, DeliveryResult, OrchestrationResult } from '../../../src/services/delivery/orchestrator';

describe('Orchestrator', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // Default to successful FCM responses
        mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(100));
    });

    // =========================================================================
    // CHANNEL ROUTING TESTS
    // =========================================================================

    describe('orchestrateDelivery', () => {
        describe('channel routing', () => {
            it('should only deliver via enabled channels', async () => {
                const campaign = createMockCampaign({
                    channels: {
                        fcm: { enabled: true },
                        email: { enabled: false },
                        whatsapp: { enabled: false },
                    },
                });
                const users = createMockUsers(10);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(10));

                const result = await orchestrateDelivery(campaign, users);

                expect(result.channels).toHaveLength(1);
                expect(result.channels[0].channel).toBe('fcm');
            });

            it('should skip disabled FCM channel', async () => {
                const campaign = createMockCampaign({
                    channels: {
                        fcm: { enabled: false },
                        email: { enabled: false },
                        whatsapp: { enabled: false },
                    },
                });
                const users = createMockUsers(10);

                const result = await orchestrateDelivery(campaign, users);

                expect(result.channels).toHaveLength(0);
                expect(mockSendEachForMulticast).not.toHaveBeenCalled();
            });

            it('should handle all channels enabled', async () => {
                const users = createMockUsers(10);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(10));

                const result = await orchestrateDelivery(campaignAllChannels, users);

                // FCM + Email + WhatsApp
                expect(result.channels).toHaveLength(3);
                expect(result.channels.map(c => c.channel)).toContain('fcm');
                expect(result.channels.map(c => c.channel)).toContain('email');
                expect(result.channels.map(c => c.channel)).toContain('whatsapp');
            });

            it('should handle no channels enabled', async () => {
                const users = createMockUsers(10);

                const result = await orchestrateDelivery(campaignNoChannels, users);

                expect(result.channels).toHaveLength(0);
            });
        });

        describe('result structure', () => {
            it('should return campaign_id', async () => {
                const campaign = createMockCampaign({ id: 'test-campaign-123' });
                const users = createMockUsers(5);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(5));

                const result = await orchestrateDelivery(campaign, users);

                expect(result.campaign_id).toBe('test-campaign-123');
            });

            it('should return total_users count', async () => {
                const campaign = createMockCampaign();
                const users = createMockUsers(25);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(25));

                const result = await orchestrateDelivery(campaign, users);

                expect(result.total_users).toBe(25);
            });

            it('should include started_at timestamp', async () => {
                const campaign = createMockCampaign();
                const users = createMockUsers(5);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(5));

                const result = await orchestrateDelivery(campaign, users);

                expect(result.started_at).toBeInstanceOf(Date);
            });

            it('should include completed_at timestamp', async () => {
                const campaign = createMockCampaign();
                const users = createMockUsers(5);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(5));

                const result = await orchestrateDelivery(campaign, users);

                expect(result.completed_at).toBeInstanceOf(Date);
            });

            it('should calculate duration_ms correctly', async () => {
                const campaign = createMockCampaign();
                const users = createMockUsers(5);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(5));

                const result = await orchestrateDelivery(campaign, users);

                expect(result.duration_ms).toBeGreaterThanOrEqual(0);
                expect(result.completed_at.getTime() - result.started_at.getTime()).toBe(result.duration_ms);
            });

            it('should include results for each enabled channel', async () => {
                const campaign = createMockCampaign({
                    channels: {
                        fcm: { enabled: true },
                        email: { enabled: true },
                        whatsapp: { enabled: false },
                    },
                });
                const users = createMockUsers(5);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(5));

                const result = await orchestrateDelivery(campaign, users);

                expect(result.channels).toHaveLength(2);
            });
        });
    });

    // =========================================================================
    // FCM DELIVERY TESTS
    // =========================================================================

    describe('FCM Delivery (via orchestrateDelivery)', () => {
        const fcmCampaign = createMockCampaign({
            channels: {
                fcm: { enabled: true, priority: 'high' },
                email: { enabled: false },
                whatsapp: { enabled: false },
            },
        });

        describe('token filtering', () => {
            it('should filter out users without fcm_token', async () => {
                const usersWithTokens = createMockUsers(5);
                const usersWithoutTokens = createUsersWithoutTokens(5);
                const allUsers = [...usersWithTokens, ...usersWithoutTokens];
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(5));

                const result = await orchestrateDelivery(fcmCampaign, allUsers);

                // Should only attempt 5 (those with tokens)
                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.total_attempted).toBe(5);
            });

            it('should filter out tokens shorter than 80 characters', async () => {
                const validUsers = createMockUsers(5);
                const invalidUsers = createUsersWithInvalidTokens(5);
                const allUsers = [...validUsers, ...invalidUsers];
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(5));

                const result = await orchestrateDelivery(fcmCampaign, allUsers);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.total_attempted).toBe(5);
            });

            it('should filter out null/undefined tokens', async () => {
                const users = [
                    createMockUser(0),
                    createMockUser(1, { fcm_token: undefined }),
                    createMockUser(2, { fcm_token: null as any }),
                    createMockUser(3),
                ];
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(2));

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.total_attempted).toBe(2);
            });
        });

        describe('batching', () => {
            it('should batch tokens in groups of 500', async () => {
                const users = createMockUsers(1200);
                mockSendEachForMulticast
                    .mockResolvedValueOnce(createSuccessFCMResponse(500))
                    .mockResolvedValueOnce(createSuccessFCMResponse(500))
                    .mockResolvedValueOnce(createSuccessFCMResponse(200));

                await orchestrateDelivery(fcmCampaign, users);

                // 1200 tokens should be 3 batches: 500 + 500 + 200
                expect(mockSendEachForMulticast).toHaveBeenCalledTimes(3);
            });

            it('should process single batch for < 500 tokens', async () => {
                const users = createMockUsers(499);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(499));

                await orchestrateDelivery(fcmCampaign, users);

                expect(mockSendEachForMulticast).toHaveBeenCalledTimes(1);
                expect(mockSendEachForMulticast.mock.calls[0][0].tokens).toHaveLength(499);
            });

            it('should process single batch for exactly 500 tokens', async () => {
                const users = createMockUsers(500);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(500));

                await orchestrateDelivery(fcmCampaign, users);

                expect(mockSendEachForMulticast).toHaveBeenCalledTimes(1);
                expect(mockSendEachForMulticast.mock.calls[0][0].tokens).toHaveLength(500);
            });

            it('should process exactly 2 batches for 501 tokens', async () => {
                const users = createMockUsers(501);
                mockSendEachForMulticast
                    .mockResolvedValueOnce(createSuccessFCMResponse(500))
                    .mockResolvedValueOnce(createSuccessFCMResponse(1));

                await orchestrateDelivery(fcmCampaign, users);

                expect(mockSendEachForMulticast).toHaveBeenCalledTimes(2);
                expect(mockSendEachForMulticast.mock.calls[0][0].tokens).toHaveLength(500);
                expect(mockSendEachForMulticast.mock.calls[1][0].tokens).toHaveLength(1);
            });

            it('should process exactly 3 batches for 1001 tokens', async () => {
                const users = createMockUsers(1001);
                mockSendEachForMulticast
                    .mockResolvedValueOnce(createSuccessFCMResponse(500))
                    .mockResolvedValueOnce(createSuccessFCMResponse(500))
                    .mockResolvedValueOnce(createSuccessFCMResponse(1));

                await orchestrateDelivery(fcmCampaign, users);

                expect(mockSendEachForMulticast).toHaveBeenCalledTimes(3);
            });
        });

        describe('empty user handling', () => {
            it('should return zero counts for empty user list', async () => {
                const result = await orchestrateDelivery(fcmCampaign, []);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.total_attempted).toBe(0);
                expect(fcmResult.sent).toBe(0);
                expect(fcmResult.failed).toBe(0);
                expect(mockSendEachForMulticast).not.toHaveBeenCalled();
            });

            it('should return zero counts when no users have valid tokens', async () => {
                const users = createUsersWithoutTokens(10);

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.total_attempted).toBe(0);
                expect(fcmResult.sent).toBe(0);
                expect(mockSendEachForMulticast).not.toHaveBeenCalled();
            });
        });

        describe('success tracking', () => {
            it('should count successful deliveries', async () => {
                const users = createMockUsers(100);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(100));

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.sent).toBe(100);
                expect(fcmResult.failed).toBe(0);
            });

            it('should track partial success (some fail, some succeed)', async () => {
                const users = createMockUsers(100);
                mockSendEachForMulticast.mockResolvedValue(
                    createMockFCMResponse({ total: 100, successCount: 80, failureCount: 20 })
                );

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.sent).toBe(80);
                expect(fcmResult.failed).toBe(20);
            });
        });

        describe('error handling', () => {
            it('should count failed deliveries', async () => {
                const users = createMockUsers(50);
                mockSendEachForMulticast.mockResolvedValue(createFailedFCMResponse(50));

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.failed).toBe(50);
                expect(fcmResult.sent).toBe(0);
            });

            it('should aggregate error codes', async () => {
                const users = createMockUsers(10);
                mockSendEachForMulticast.mockResolvedValue({
                    successCount: 5,
                    failureCount: 5,
                    responses: [
                        { success: true, messageId: 'msg-0' },
                        { success: true, messageId: 'msg-1' },
                        { success: true, messageId: 'msg-2' },
                        { success: true, messageId: 'msg-3' },
                        { success: true, messageId: 'msg-4' },
                        { success: false, error: { code: 'messaging/quota-exceeded', message: 'Quota exceeded' } },
                        { success: false, error: { code: 'messaging/quota-exceeded', message: 'Quota exceeded' } },
                        { success: false, error: { code: 'messaging/internal-error', message: 'Internal error' } },
                        { success: false, error: { code: 'messaging/internal-error', message: 'Internal error' } },
                        { success: false, error: { code: 'messaging/internal-error', message: 'Internal error' } },
                    ],
                });

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.errors['messaging/quota-exceeded']).toBe(2);
                expect(fcmResult.errors['messaging/internal-error']).toBe(3);
            });

            it('should handle batch_error on exception', async () => {
                const users = createMockUsers(10);
                mockSendEachForMulticast.mockRejectedValue(new Error('Network error'));

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.failed).toBe(10);
                expect(fcmResult.errors['batch_error']).toBe(10);
            });
        });

        describe('token invalidation', () => {
            it('should count invalidated tokens', async () => {
                const users = createMockUsers(10);
                mockSendEachForMulticast.mockResolvedValue(
                    createPartialInvalidFCMResponse(10, [2, 5, 7])
                );

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.invalidated).toBe(3);
            });

            it('should detect registration-token-not-registered error', async () => {
                const users = createMockUsers(5);
                mockSendEachForMulticast.mockResolvedValue({
                    successCount: 4,
                    failureCount: 1,
                    responses: [
                        { success: true, messageId: 'msg-0' },
                        { success: true, messageId: 'msg-1' },
                        { success: false, error: { code: 'messaging/registration-token-not-registered', message: 'Token invalid' } },
                        { success: true, messageId: 'msg-3' },
                        { success: true, messageId: 'msg-4' },
                    ],
                });

                const result = await orchestrateDelivery(fcmCampaign, users);

                const fcmResult = result.channels.find(c => c.channel === 'fcm')!;
                expect(fcmResult.invalidated).toBe(1);
                expect(fcmResult.errors['messaging/registration-token-not-registered']).toBe(1);
            });
        });

        describe('message construction', () => {
            it('should include notification title and body', async () => {
                const campaign = createMockCampaign({
                    content: {
                        title: 'Test Title',
                        body: 'Test Body',
                    },
                    channels: { fcm: { enabled: true } },
                });
                const users = createMockUsers(1);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(1));

                await orchestrateDelivery(campaign, users);

                const sentMessage = mockSendEachForMulticast.mock.calls[0][0];
                expect(sentMessage.notification.title).toBe('Test Title');
                expect(sentMessage.notification.body).toBe('Test Body');
            });

            it('should include campaign data payload', async () => {
                const campaign = createMockCampaign({
                    id: 'camp-123',
                    type: 'retention',
                    content: {
                        title: 'Title',
                        body: 'Body',
                        cta_deep_link: 'wittykeys://action',
                    },
                    channels: { fcm: { enabled: true } },
                });
                const users = createMockUsers(1);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(1));

                await orchestrateDelivery(campaign, users);

                const sentMessage = mockSendEachForMulticast.mock.calls[0][0];
                expect(sentMessage.data.campaign_id).toBe('camp-123');
                expect(sentMessage.data.cta_deep_link).toBe('wittykeys://action');
                expect(sentMessage.data.campaign_type).toBe('retention');
            });

            it('should set Android priority from channel config', async () => {
                const highPriorityCampaign = createMockCampaign({
                    channels: { fcm: { enabled: true, priority: 'high' } },
                });
                const normalPriorityCampaign = createMockCampaign({
                    channels: { fcm: { enabled: true, priority: 'normal' } },
                });
                const users = createMockUsers(1);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(1));

                await orchestrateDelivery(highPriorityCampaign, users);
                expect(mockSendEachForMulticast.mock.calls[0][0].android.priority).toBe('high');

                mockSendEachForMulticast.mockClear();

                await orchestrateDelivery(normalPriorityCampaign, users);
                expect(mockSendEachForMulticast.mock.calls[0][0].android.priority).toBe('normal');
            });

            it('should set Android notification channel', async () => {
                const campaign = createMockCampaign();
                const users = createMockUsers(1);
                mockSendEachForMulticast.mockResolvedValue(createSuccessFCMResponse(1));

                await orchestrateDelivery(campaign, users);

                const sentMessage = mockSendEachForMulticast.mock.calls[0][0];
                expect(sentMessage.android.notification.channelId).toBe('wittykeys_campaigns');
            });
        });
    });

    // =========================================================================
    // EMAIL DELIVERY TESTS
    // =========================================================================

    describe('Email Delivery (via orchestrateDelivery)', () => {
        const emailCampaign = createMockCampaign({
            channels: {
                fcm: { enabled: false },
                email: { enabled: true },
                whatsapp: { enabled: false },
            },
        });

        describe('email validation', () => {
            it('should filter users with valid emails', async () => {
                const validUsers = createMockUsers(5);
                const invalidUsers = createUsersWithInvalidEmails(5);
                const allUsers = [...validUsers, ...invalidUsers];

                const result = await orchestrateDelivery(emailCampaign, allUsers);

                const emailResult = result.channels.find(c => c.channel === 'email')!;
                expect(emailResult.total_attempted).toBe(5);
            });

            it('should accept standard email format', async () => {
                const users = [
                    createMockUser(0, { email: 'test@example.com' }),
                    createMockUser(1, { email: 'user.name@domain.co.uk' }),
                    createMockUser(2, { email: 'user+tag@example.org' }),
                ];

                const result = await orchestrateDelivery(emailCampaign, users);

                const emailResult = result.channels.find(c => c.channel === 'email')!;
                expect(emailResult.total_attempted).toBe(3);
            });
        });

        describe('not implemented behavior', () => {
            it('should return not_implemented error for all valid users', async () => {
                const users = createMockUsers(10);

                const result = await orchestrateDelivery(emailCampaign, users);

                const emailResult = result.channels.find(c => c.channel === 'email')!;
                expect(emailResult.errors['not_implemented']).toBe(10);
            });

            it('should return zero sent count', async () => {
                const users = createMockUsers(10);

                const result = await orchestrateDelivery(emailCampaign, users);

                const emailResult = result.channels.find(c => c.channel === 'email')!;
                expect(emailResult.sent).toBe(0);
            });

            it('should set total_attempted to valid email count', async () => {
                const users = createMockUsers(10);

                const result = await orchestrateDelivery(emailCampaign, users);

                const emailResult = result.channels.find(c => c.channel === 'email')!;
                expect(emailResult.total_attempted).toBe(10);
            });
        });
    });

    // =========================================================================
    // WHATSAPP DELIVERY TESTS
    // =========================================================================

    describe('WhatsApp Delivery (via orchestrateDelivery)', () => {
        const whatsappCampaign = createMockCampaign({
            channels: {
                fcm: { enabled: false },
                email: { enabled: false },
                whatsapp: { enabled: true },
            },
        });

        describe('phone validation', () => {
            it('should filter users with valid phone numbers', async () => {
                const validUsers = createMockUsers(5);
                const invalidUsers = createUsersWithInvalidPhones(5);
                const allUsers = [...validUsers, ...invalidUsers];

                const result = await orchestrateDelivery(whatsappCampaign, allUsers);

                const whatsappResult = result.channels.find(c => c.channel === 'whatsapp')!;
                expect(whatsappResult.total_attempted).toBe(5);
            });

            it('should accept E.164 format with country code', async () => {
                const users = [
                    createMockUser(0, { phone: '+12025551234' }),
                    createMockUser(1, { phone: '+919876543210' }),
                    createMockUser(2, { phone: '+4412345678901' }),
                ];

                const result = await orchestrateDelivery(whatsappCampaign, users);

                const whatsappResult = result.channels.find(c => c.channel === 'whatsapp')!;
                expect(whatsappResult.total_attempted).toBe(3);
            });

            it('should accept phone without + prefix', async () => {
                const users = [
                    createMockUser(0, { phone: '12025551234' }),
                    createMockUser(1, { phone: '919876543210' }),
                ];

                const result = await orchestrateDelivery(whatsappCampaign, users);

                const whatsappResult = result.channels.find(c => c.channel === 'whatsapp')!;
                expect(whatsappResult.total_attempted).toBe(2);
            });
        });

        describe('not implemented behavior', () => {
            it('should return not_implemented error for all valid users', async () => {
                const users = createMockUsers(10);

                const result = await orchestrateDelivery(whatsappCampaign, users);

                const whatsappResult = result.channels.find(c => c.channel === 'whatsapp')!;
                expect(whatsappResult.errors['not_implemented']).toBe(10);
            });

            it('should return zero sent count', async () => {
                const users = createMockUsers(10);

                const result = await orchestrateDelivery(whatsappCampaign, users);

                const whatsappResult = result.channels.find(c => c.channel === 'whatsapp')!;
                expect(whatsappResult.sent).toBe(0);
            });
        });
    });

    // =========================================================================
    // VALIDATION HELPER TESTS (tested indirectly via delivery)
    // =========================================================================

    describe('validation helpers (via delivery filtering)', () => {
        describe('isValidEmail behavior', () => {
            it('should accept valid@email.com', async () => {
                const emailCampaign = createMockCampaign({
                    channels: { fcm: { enabled: false }, email: { enabled: true }, whatsapp: { enabled: false } },
                });
                const users = [createMockUser(0, { email: 'valid@email.com' })];

                const result = await orchestrateDelivery(emailCampaign, users);

                expect(result.channels[0].total_attempted).toBe(1);
            });

            it('should accept user.name@domain.co.uk', async () => {
                const emailCampaign = createMockCampaign({
                    channels: { fcm: { enabled: false }, email: { enabled: true }, whatsapp: { enabled: false } },
                });
                const users = [createMockUser(0, { email: 'user.name@domain.co.uk' })];

                const result = await orchestrateDelivery(emailCampaign, users);

                expect(result.channels[0].total_attempted).toBe(1);
            });

            it('should reject missing @', async () => {
                const emailCampaign = createMockCampaign({
                    channels: { fcm: { enabled: false }, email: { enabled: true }, whatsapp: { enabled: false } },
                });
                const users = [createMockUser(0, { email: 'invalidemail.com' })];

                const result = await orchestrateDelivery(emailCampaign, users);

                expect(result.channels[0].total_attempted).toBe(0);
            });

            it('should reject spaces', async () => {
                const emailCampaign = createMockCampaign({
                    channels: { fcm: { enabled: false }, email: { enabled: true }, whatsapp: { enabled: false } },
                });
                const users = [createMockUser(0, { email: 'invalid email@test.com' })];

                const result = await orchestrateDelivery(emailCampaign, users);

                expect(result.channels[0].total_attempted).toBe(0);
            });
        });

        describe('isValidPhone behavior', () => {
            it('should accept +12345678901', async () => {
                const whatsappCampaign = createMockCampaign({
                    channels: { fcm: { enabled: false }, email: { enabled: false }, whatsapp: { enabled: true } },
                });
                const users = [createMockUser(0, { phone: '+12345678901' })];

                const result = await orchestrateDelivery(whatsappCampaign, users);

                expect(result.channels[0].total_attempted).toBe(1);
            });

            it('should accept 12345678901', async () => {
                const whatsappCampaign = createMockCampaign({
                    channels: { fcm: { enabled: false }, email: { enabled: false }, whatsapp: { enabled: true } },
                });
                const users = [createMockUser(0, { phone: '12345678901' })];

                const result = await orchestrateDelivery(whatsappCampaign, users);

                expect(result.channels[0].total_attempted).toBe(1);
            });

            it('should reject too short numbers', async () => {
                const whatsappCampaign = createMockCampaign({
                    channels: { fcm: { enabled: false }, email: { enabled: false }, whatsapp: { enabled: true } },
                });
                const users = [createMockUser(0, { phone: '123456' })];

                const result = await orchestrateDelivery(whatsappCampaign, users);

                expect(result.channels[0].total_attempted).toBe(0);
            });

            it('should reject numbers starting with 0', async () => {
                const whatsappCampaign = createMockCampaign({
                    channels: { fcm: { enabled: false }, email: { enabled: false }, whatsapp: { enabled: true } },
                });
                const users = [createMockUser(0, { phone: '01234567890' })];

                const result = await orchestrateDelivery(whatsappCampaign, users);

                expect(result.channels[0].total_attempted).toBe(0);
            });
        });
    });
});
