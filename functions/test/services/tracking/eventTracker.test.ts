/**
 * Unit Tests for EventTracker
 *
 * Tests event recording, interaction tracking, and preference management
 */

import {
    createMockEvent,
    createMockEvents,
    createMockUsers,
} from '../../fixtures/campaigns.fixtures';

// Mock Firestore operations
const mockAdd = jest.fn();
const mockGet = jest.fn();
const mockSet = jest.fn();
const mockUpdate = jest.fn();
const mockBatchSet = jest.fn();
const mockBatchCommit = jest.fn();

const mockDocRef = {
    get: mockGet,
    set: mockSet,
    update: mockUpdate,
};

const mockCollection = {
    doc: jest.fn(() => mockDocRef),
    add: mockAdd,
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    get: mockGet,
};

// Enable chaining for collection queries
mockCollection.where.mockReturnValue(mockCollection);
mockCollection.orderBy.mockReturnValue(mockCollection);
mockCollection.limit.mockReturnValue(mockCollection);

jest.mock('firebase-admin', () => ({
    firestore: jest.fn(() => ({
        collection: jest.fn(() => mockCollection),
        batch: jest.fn(() => ({
            set: mockBatchSet,
            commit: mockBatchCommit.mockResolvedValue(undefined),
        })),
    })),
    initializeApp: jest.fn(),
}));

jest.mock('firebase-admin/firestore', () => ({
    Timestamp: {
        now: jest.fn(() => ({
            toDate: () => new Date('2026-01-30T12:00:00Z'),
            seconds: 1769954400,
            nanoseconds: 0,
        })),
    },
}));

// Import after mocking
import {
    recordEvent,
    recordSentEvents,
    updateDeliveryStatus,
    trackOpened,
    trackClicked,
    trackDismissed,
    trackConversion,
    trackUnsubscribed,
    trackSpamReported,
    getCampaignEvents,
    getCampaignEventCounts,
} from '../../../src/services/tracking/eventTracker';

describe('EventTracker', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockAdd.mockResolvedValue({ id: 'new-event-id' });
        mockGet.mockResolvedValue({ docs: [], empty: true });
        mockSet.mockResolvedValue(undefined);
        mockUpdate.mockResolvedValue(undefined);
        mockBatchCommit.mockResolvedValue(undefined);
    });

    // =========================================================================
    // recordEvent TESTS
    // =========================================================================

    describe('recordEvent', () => {
        it('should auto-add timestamp to event', async () => {
            await recordEvent({
                campaign_id: 'campaign-001',
                user_id: 'user-001',
                event_type: 'sent',
                channel: 'fcm',
            });

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    timestamp: expect.any(Object),
                })
            );
        });

        it('should store event in campaign_events collection', async () => {
            const event = {
                campaign_id: 'campaign-001',
                user_id: 'user-001',
                event_type: 'sent' as const,
                channel: 'fcm' as const,
            };

            await recordEvent(event);

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    campaign_id: 'campaign-001',
                    user_id: 'user-001',
                    event_type: 'sent',
                    channel: 'fcm',
                })
            );
        });

        it('should return the document ID', async () => {
            mockAdd.mockResolvedValue({ id: 'created-event-id' });

            const result = await recordEvent({
                campaign_id: 'campaign-001',
                user_id: 'user-001',
                event_type: 'sent',
                channel: 'fcm',
            });

            expect(result).toBe('created-event-id');
        });

        it('should preserve all event fields', async () => {
            const event = {
                campaign_id: 'campaign-001',
                user_id: 'user-001',
                event_type: 'clicked' as const,
                channel: 'fcm' as const,
                segment_id: 'segment-001',
                interaction: {
                    clicked_link: 'https://example.com',
                },
            };

            await recordEvent(event);

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    campaign_id: 'campaign-001',
                    user_id: 'user-001',
                    event_type: 'clicked',
                    channel: 'fcm',
                    segment_id: 'segment-001',
                    interaction: {
                        clicked_link: 'https://example.com',
                    },
                })
            );
        });
    });

    // =========================================================================
    // recordSentEvents TESTS
    // =========================================================================

    describe('recordSentEvents', () => {
        describe('batching', () => {
            it('should batch writes in groups of 500', async () => {
                const users = createMockUsers(1200).map(u => ({
                    user_id: u.user_id,
                    segment_id: 'segment-001',
                }));

                await recordSentEvents('campaign-001', users, 'fcm');

                // 1200 users should be 3 batches (500 + 500 + 200)
                expect(mockBatchCommit).toHaveBeenCalledTimes(3);
            });

            it('should process single batch for < 500 users', async () => {
                const users = createMockUsers(100).map(u => ({
                    user_id: u.user_id,
                }));

                await recordSentEvents('campaign-001', users, 'fcm');

                expect(mockBatchCommit).toHaveBeenCalledTimes(1);
            });

            it('should process multiple batches for > 500 users', async () => {
                const users = createMockUsers(501).map(u => ({
                    user_id: u.user_id,
                }));

                await recordSentEvents('campaign-001', users, 'fcm');

                expect(mockBatchCommit).toHaveBeenCalledTimes(2);
            });

            it('should commit each batch separately', async () => {
                const users = createMockUsers(1000).map(u => ({
                    user_id: u.user_id,
                }));

                await recordSentEvents('campaign-001', users, 'fcm');

                expect(mockBatchCommit).toHaveBeenCalledTimes(2);
            });
        });

        describe('event creation', () => {
            it('should set event_type to sent', async () => {
                const users = [{ user_id: 'user-001' }];

                await recordSentEvents('campaign-001', users, 'fcm');

                expect(mockBatchSet).toHaveBeenCalledWith(
                    expect.any(Object),
                    expect.objectContaining({
                        event_type: 'sent',
                    })
                );
            });

            it('should set delivery.status to pending', async () => {
                const users = [{ user_id: 'user-001' }];

                await recordSentEvents('campaign-001', users, 'fcm');

                expect(mockBatchSet).toHaveBeenCalledWith(
                    expect.any(Object),
                    expect.objectContaining({
                        delivery: {
                            status: 'pending',
                        },
                    })
                );
            });

            it('should include campaign_id', async () => {
                const users = [{ user_id: 'user-001' }];

                await recordSentEvents('campaign-123', users, 'fcm');

                expect(mockBatchSet).toHaveBeenCalledWith(
                    expect.any(Object),
                    expect.objectContaining({
                        campaign_id: 'campaign-123',
                    })
                );
            });

            it('should include user_id for each user', async () => {
                const users = [
                    { user_id: 'user-001' },
                    { user_id: 'user-002' },
                    { user_id: 'user-003' },
                ];

                await recordSentEvents('campaign-001', users, 'fcm');

                expect(mockBatchSet).toHaveBeenCalledTimes(3);
                expect(mockBatchSet).toHaveBeenCalledWith(
                    expect.any(Object),
                    expect.objectContaining({ user_id: 'user-001' })
                );
                expect(mockBatchSet).toHaveBeenCalledWith(
                    expect.any(Object),
                    expect.objectContaining({ user_id: 'user-002' })
                );
                expect(mockBatchSet).toHaveBeenCalledWith(
                    expect.any(Object),
                    expect.objectContaining({ user_id: 'user-003' })
                );
            });

            it('should include segment_id if provided', async () => {
                const users = [{ user_id: 'user-001', segment_id: 'segment-abc' }];

                await recordSentEvents('campaign-001', users, 'fcm');

                expect(mockBatchSet).toHaveBeenCalledWith(
                    expect.any(Object),
                    expect.objectContaining({
                        segment_id: 'segment-abc',
                    })
                );
            });

            it('should set same timestamp for all events in batch', async () => {
                const users = [
                    { user_id: 'user-001' },
                    { user_id: 'user-002' },
                ];

                await recordSentEvents('campaign-001', users, 'fcm');

                const calls = mockBatchSet.mock.calls;
                expect(calls[0][1].timestamp).toEqual(calls[1][1].timestamp);
            });
        });

        it('should return total count of recorded events', async () => {
            const users = createMockUsers(250).map(u => ({
                user_id: u.user_id,
            }));

            const result = await recordSentEvents('campaign-001', users, 'fcm');

            expect(result).toBe(250);
        });
    });

    // =========================================================================
    // updateDeliveryStatus TESTS
    // =========================================================================

    describe('updateDeliveryStatus', () => {
        it('should find most recent sent event', async () => {
            mockGet.mockResolvedValue({
                empty: false,
                docs: [{
                    ref: mockDocRef,
                    data: () => ({ event_type: 'sent' }),
                }],
            });

            await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'delivered');

            expect(mockCollection.where).toHaveBeenCalledWith('campaign_id', '==', 'campaign-001');
            expect(mockCollection.where).toHaveBeenCalledWith('user_id', '==', 'user-001');
            expect(mockCollection.where).toHaveBeenCalledWith('channel', '==', 'fcm');
            expect(mockCollection.where).toHaveBeenCalledWith('event_type', '==', 'sent');
            expect(mockCollection.orderBy).toHaveBeenCalledWith('timestamp', 'desc');
            expect(mockCollection.limit).toHaveBeenCalledWith(1);
        });

        it('should update delivery.status field', async () => {
            mockGet.mockResolvedValue({
                empty: false,
                docs: [{
                    ref: mockDocRef,
                    data: () => ({ event_type: 'sent' }),
                }],
            });

            await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'delivered');

            expect(mockUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    'delivery.status': 'delivered',
                })
            );
        });

        it('should set error_code when provided', async () => {
            mockGet.mockResolvedValue({
                empty: false,
                docs: [{
                    ref: mockDocRef,
                    data: () => ({ event_type: 'sent' }),
                }],
            });

            await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'failed', 'INVALID_TOKEN');

            expect(mockUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    'delivery.error_code': 'INVALID_TOKEN',
                })
            );
        });

        it('should set error_message when provided', async () => {
            mockGet.mockResolvedValue({
                empty: false,
                docs: [{
                    ref: mockDocRef,
                    data: () => ({ event_type: 'sent' }),
                }],
            });

            await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'failed', 'ERR001', 'Token expired');

            expect(mockUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    'delivery.error_message': 'Token expired',
                })
            );
        });

        it('should set error fields to null when not provided', async () => {
            mockGet.mockResolvedValue({
                empty: false,
                docs: [{
                    ref: mockDocRef,
                    data: () => ({ event_type: 'sent' }),
                }],
            });

            await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'delivered');

            expect(mockUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    'delivery.error_code': null,
                    'delivery.error_message': null,
                })
            );
        });

        it('should not update when no sent event found', async () => {
            mockGet.mockResolvedValue({
                empty: true,
                docs: [],
            });

            await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'delivered');

            expect(mockUpdate).not.toHaveBeenCalled();
        });

        describe('delivered status', () => {
            it('should create additional delivered event', async () => {
                mockGet.mockResolvedValue({
                    empty: false,
                    docs: [{
                        ref: mockDocRef,
                        data: () => ({ event_type: 'sent' }),
                    }],
                });

                await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'delivered');

                // Should call add for the new delivered event
                expect(mockAdd).toHaveBeenCalledWith(
                    expect.objectContaining({
                        campaign_id: 'campaign-001',
                        user_id: 'user-001',
                        event_type: 'delivered',
                        channel: 'fcm',
                    })
                );
            });
        });

        describe('non-delivered status', () => {
            it('should not create additional event for bounced', async () => {
                mockGet.mockResolvedValue({
                    empty: false,
                    docs: [{
                        ref: mockDocRef,
                        data: () => ({ event_type: 'sent' }),
                    }],
                });

                await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'bounced');

                // Should only update, not add
                expect(mockUpdate).toHaveBeenCalled();
                expect(mockAdd).not.toHaveBeenCalled();
            });

            it('should not create additional event for failed', async () => {
                mockGet.mockResolvedValue({
                    empty: false,
                    docs: [{
                        ref: mockDocRef,
                        data: () => ({ event_type: 'sent' }),
                    }],
                });

                await updateDeliveryStatus('campaign-001', 'user-001', 'fcm', 'failed');

                expect(mockUpdate).toHaveBeenCalled();
                expect(mockAdd).not.toHaveBeenCalled();
            });
        });
    });

    // =========================================================================
    // trackOpened TESTS
    // =========================================================================

    describe('trackOpened', () => {
        describe('time-to-open calculation', () => {
            beforeEach(() => {
                jest.useFakeTimers();
            });

            afterEach(() => {
                jest.useRealTimers();
            });

            it('should calculate time_to_open_seconds from sent timestamp', async () => {
                const sentTime = new Date('2026-01-30T11:55:00Z'); // 5 minutes before
                const openTime = new Date('2026-01-30T12:00:00Z');
                jest.setSystemTime(openTime);

                mockGet.mockResolvedValue({
                    empty: false,
                    docs: [{
                        data: () => ({
                            timestamp: {
                                toDate: () => sentTime,
                            },
                        }),
                    }],
                });

                await trackOpened('campaign-001', 'user-001', 'fcm');

                expect(mockAdd).toHaveBeenCalledWith(
                    expect.objectContaining({
                        interaction: expect.objectContaining({
                            time_to_open_seconds: 300, // 5 minutes = 300 seconds
                        }),
                    })
                );
            });

            it('should set time_to_open_seconds to undefined when no sent event', async () => {
                mockGet.mockResolvedValue({
                    empty: true,
                    docs: [],
                });

                await trackOpened('campaign-001', 'user-001', 'fcm');

                expect(mockAdd).toHaveBeenCalledWith(
                    expect.objectContaining({
                        interaction: expect.objectContaining({
                            time_to_open_seconds: undefined,
                        }),
                    })
                );
            });

            it('should handle time calculation correctly for minutes', async () => {
                const sentTime = new Date('2026-01-30T11:30:00Z'); // 30 minutes before
                const openTime = new Date('2026-01-30T12:00:00Z');
                jest.setSystemTime(openTime);

                mockGet.mockResolvedValue({
                    empty: false,
                    docs: [{
                        data: () => ({
                            timestamp: { toDate: () => sentTime },
                        }),
                    }],
                });

                await trackOpened('campaign-001', 'user-001', 'fcm');

                expect(mockAdd).toHaveBeenCalledWith(
                    expect.objectContaining({
                        interaction: expect.objectContaining({
                            time_to_open_seconds: 1800, // 30 minutes = 1800 seconds
                        }),
                    })
                );
            });

            it('should handle time calculation correctly for hours', async () => {
                const sentTime = new Date('2026-01-30T10:00:00Z'); // 2 hours before
                const openTime = new Date('2026-01-30T12:00:00Z');
                jest.setSystemTime(openTime);

                mockGet.mockResolvedValue({
                    empty: false,
                    docs: [{
                        data: () => ({
                            timestamp: { toDate: () => sentTime },
                        }),
                    }],
                });

                await trackOpened('campaign-001', 'user-001', 'fcm');

                expect(mockAdd).toHaveBeenCalledWith(
                    expect.objectContaining({
                        interaction: expect.objectContaining({
                            time_to_open_seconds: 7200, // 2 hours = 7200 seconds
                        }),
                    })
                );
            });
        });

        it('should create opened event with interaction data', async () => {
            mockGet.mockResolvedValue({ empty: true, docs: [] });

            await trackOpened('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    event_type: 'opened',
                    campaign_id: 'campaign-001',
                    user_id: 'user-001',
                    channel: 'fcm',
                })
            );
        });

        it('should set opened_at timestamp', async () => {
            mockGet.mockResolvedValue({ empty: true, docs: [] });

            await trackOpened('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    interaction: expect.objectContaining({
                        opened_at: expect.any(Object),
                    }),
                })
            );
        });
    });

    // =========================================================================
    // trackClicked TESTS
    // =========================================================================

    describe('trackClicked', () => {
        it('should create clicked event', async () => {
            await trackClicked('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    event_type: 'clicked',
                    campaign_id: 'campaign-001',
                    user_id: 'user-001',
                    channel: 'fcm',
                })
            );
        });

        it('should include clicked_link when provided', async () => {
            await trackClicked('campaign-001', 'user-001', 'fcm', 'https://example.com/offer');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    interaction: expect.objectContaining({
                        clicked_link: 'https://example.com/offer',
                    }),
                })
            );
        });

        it('should set clicked_at timestamp', async () => {
            await trackClicked('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    interaction: expect.objectContaining({
                        clicked_at: expect.any(Object),
                    }),
                })
            );
        });

        it('should handle undefined clicked_link', async () => {
            await trackClicked('campaign-001', 'user-001', 'fcm', undefined);

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    interaction: expect.objectContaining({
                        clicked_link: undefined,
                    }),
                })
            );
        });
    });

    // =========================================================================
    // trackDismissed TESTS
    // =========================================================================

    describe('trackDismissed', () => {
        it('should create dismissed event', async () => {
            await trackDismissed('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    event_type: 'dismissed',
                })
            );
        });

        it('should include campaign_id and user_id', async () => {
            await trackDismissed('campaign-abc', 'user-xyz', 'email');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    campaign_id: 'campaign-abc',
                    user_id: 'user-xyz',
                    channel: 'email',
                })
            );
        });
    });

    // =========================================================================
    // trackConversion TESTS
    // =========================================================================

    describe('trackConversion', () => {
        it('should create converted event', async () => {
            await trackConversion('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    event_type: 'converted',
                })
            );
        });

        it('should include conversion_value when provided', async () => {
            await trackConversion('campaign-001', 'user-001', 'fcm', 99.99);

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    interaction: expect.objectContaining({
                        conversion_value: 99.99,
                    }),
                })
            );
        });

        it('should set converted_at timestamp', async () => {
            await trackConversion('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    interaction: expect.objectContaining({
                        converted_at: expect.any(Object),
                    }),
                })
            );
        });

        it('should handle undefined conversion_value', async () => {
            await trackConversion('campaign-001', 'user-001', 'fcm', undefined);

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    interaction: expect.objectContaining({
                        conversion_value: undefined,
                    }),
                })
            );
        });
    });

    // =========================================================================
    // trackUnsubscribed TESTS
    // =========================================================================

    describe('trackUnsubscribed', () => {
        beforeEach(() => {
            // Mock for preference document
            mockGet.mockResolvedValue({
                exists: false,
            });
        });

        it('should create unsubscribed event', async () => {
            await trackUnsubscribed('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    event_type: 'unsubscribed',
                    campaign_id: 'campaign-001',
                    user_id: 'user-001',
                    channel: 'fcm',
                })
            );
        });

        it('should update user communication preference', async () => {
            await trackUnsubscribed('campaign-001', 'user-001', 'fcm');

            // Should call either set or update on user_communication_preferences
            expect(mockSet).toHaveBeenCalled();
        });

        describe('preference update', () => {
            it('should disable channel in existing preferences', async () => {
                mockGet.mockResolvedValue({
                    exists: true,
                });

                await trackUnsubscribed('campaign-001', 'user-001', 'fcm');

                expect(mockUpdate).toHaveBeenCalledWith(
                    expect.objectContaining({
                        'channel_preferences.fcm_enabled': false,
                    })
                );
            });

            it('should create new preference doc if not exists', async () => {
                mockGet.mockResolvedValue({
                    exists: false,
                });

                await trackUnsubscribed('campaign-001', 'user-001', 'email');

                expect(mockSet).toHaveBeenCalledWith(
                    expect.objectContaining({
                        user_id: 'user-001',
                        channel_preferences: expect.any(Object),
                    })
                );
            });

            it('should set correct channel_enabled to false', async () => {
                mockGet.mockResolvedValue({
                    exists: true,
                });

                await trackUnsubscribed('campaign-001', 'user-001', 'email');

                expect(mockUpdate).toHaveBeenCalledWith(
                    expect.objectContaining({
                        'channel_preferences.email_enabled': false,
                    })
                );
            });
        });
    });

    // =========================================================================
    // trackSpamReported TESTS
    // =========================================================================

    describe('trackSpamReported', () => {
        it('should create spam_reported event', async () => {
            await trackSpamReported('campaign-001', 'user-001', 'fcm');

            expect(mockAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    event_type: 'spam_reported',
                    campaign_id: 'campaign-001',
                    user_id: 'user-001',
                    channel: 'fcm',
                })
            );
        });

        it('should suppress user', async () => {
            await trackSpamReported('campaign-001', 'user-001', 'fcm');

            expect(mockSet).toHaveBeenCalled();
        });

        describe('suppression', () => {
            it('should set is_suppressed to true', async () => {
                await trackSpamReported('campaign-001', 'user-001', 'fcm');

                expect(mockSet).toHaveBeenCalledWith(
                    expect.objectContaining({
                        suppression: expect.objectContaining({
                            is_suppressed: true,
                        }),
                    }),
                    expect.any(Object)
                );
            });

            it('should set reason to spam_complaint', async () => {
                await trackSpamReported('campaign-001', 'user-001', 'fcm');

                expect(mockSet).toHaveBeenCalledWith(
                    expect.objectContaining({
                        suppression: expect.objectContaining({
                            reason: 'spam_complaint',
                        }),
                    }),
                    expect.any(Object)
                );
            });

            it('should set suppressed_at timestamp', async () => {
                await trackSpamReported('campaign-001', 'user-001', 'fcm');

                expect(mockSet).toHaveBeenCalledWith(
                    expect.objectContaining({
                        suppression: expect.objectContaining({
                            suppressed_at: expect.any(Object),
                        }),
                    }),
                    expect.any(Object)
                );
            });
        });
    });

    // =========================================================================
    // getCampaignEvents TESTS
    // =========================================================================

    describe('getCampaignEvents', () => {
        it('should return events for campaign', async () => {
            const mockEvents = createMockEvents(5);
            mockGet.mockResolvedValue({
                docs: mockEvents.map(e => ({
                    id: e.id,
                    data: () => e,
                })),
            });

            const result = await getCampaignEvents('campaign-001');

            expect(result).toHaveLength(5);
            expect(mockCollection.where).toHaveBeenCalledWith('campaign_id', '==', 'campaign-001');
        });

        it('should filter by eventType when provided', async () => {
            mockGet.mockResolvedValue({ docs: [] });

            await getCampaignEvents('campaign-001', 'clicked');

            expect(mockCollection.where).toHaveBeenCalledWith('event_type', '==', 'clicked');
        });

        it('should order by timestamp desc', async () => {
            mockGet.mockResolvedValue({ docs: [] });

            await getCampaignEvents('campaign-001');

            expect(mockCollection.orderBy).toHaveBeenCalledWith('timestamp', 'desc');
        });

        it('should respect limit parameter', async () => {
            mockGet.mockResolvedValue({ docs: [] });

            await getCampaignEvents('campaign-001', undefined, 50);

            expect(mockCollection.limit).toHaveBeenCalledWith(50);
        });

        it('should default to 1000 limit', async () => {
            mockGet.mockResolvedValue({ docs: [] });

            await getCampaignEvents('campaign-001');

            expect(mockCollection.limit).toHaveBeenCalledWith(1000);
        });

        it('should include document ID in returned events', async () => {
            const { id, ...eventWithoutId } = createMockEvent();
            mockGet.mockResolvedValue({
                docs: [{
                    id: 'event-id-123',
                    data: () => eventWithoutId,
                }],
            });

            const result = await getCampaignEvents('campaign-001');

            expect(result[0].id).toBe('event-id-123');
        });
    });

    // =========================================================================
    // getCampaignEventCounts TESTS
    // =========================================================================

    describe('getCampaignEventCounts', () => {
        it('should return counts for all event types', async () => {
            mockGet.mockResolvedValue({ docs: [] });

            const result = await getCampaignEventCounts('campaign-001');

            expect(result).toHaveProperty('sent');
            expect(result).toHaveProperty('delivered');
            expect(result).toHaveProperty('bounced');
            expect(result).toHaveProperty('failed');
            expect(result).toHaveProperty('opened');
            expect(result).toHaveProperty('clicked');
            expect(result).toHaveProperty('dismissed');
            expect(result).toHaveProperty('converted');
            expect(result).toHaveProperty('unsubscribed');
            expect(result).toHaveProperty('spam_reported');
        });

        it('should initialize all counts to 0', async () => {
            mockGet.mockResolvedValue({ docs: [] });

            const result = await getCampaignEventCounts('campaign-001');

            expect(result.sent).toBe(0);
            expect(result.delivered).toBe(0);
            expect(result.opened).toBe(0);
            expect(result.clicked).toBe(0);
        });

        it('should correctly count each event type', async () => {
            const events = [
                createMockEvent({ event_type: 'sent' }),
                createMockEvent({ event_type: 'sent' }),
                createMockEvent({ event_type: 'sent' }),
                createMockEvent({ event_type: 'opened' }),
                createMockEvent({ event_type: 'opened' }),
                createMockEvent({ event_type: 'clicked' }),
            ];
            mockGet.mockResolvedValue({
                docs: events.map(e => ({
                    id: e.id,
                    data: () => e,
                })),
            });

            const result = await getCampaignEventCounts('campaign-001');

            expect(result.sent).toBe(3);
            expect(result.opened).toBe(2);
            expect(result.clicked).toBe(1);
        });

        it('should handle empty events list', async () => {
            mockGet.mockResolvedValue({ docs: [] });

            const result = await getCampaignEventCounts('campaign-001');

            expect(result.sent).toBe(0);
            expect(result.delivered).toBe(0);
        });

        describe('accuracy', () => {
            it('should count multiple events of same type', async () => {
                const events = Array.from({ length: 10 }, () =>
                    createMockEvent({ event_type: 'sent' })
                );
                mockGet.mockResolvedValue({
                    docs: events.map(e => ({
                        id: e.id,
                        data: () => e,
                    })),
                });

                const result = await getCampaignEventCounts('campaign-001');

                expect(result.sent).toBe(10);
            });

            it('should handle mixed event types correctly', async () => {
                const events = [
                    ...Array.from({ length: 100 }, () => createMockEvent({ event_type: 'sent' })),
                    ...Array.from({ length: 85 }, () => createMockEvent({ event_type: 'delivered' })),
                    ...Array.from({ length: 45 }, () => createMockEvent({ event_type: 'opened' })),
                    ...Array.from({ length: 20 }, () => createMockEvent({ event_type: 'clicked' })),
                    ...Array.from({ length: 5 }, () => createMockEvent({ event_type: 'converted' })),
                    ...Array.from({ length: 2 }, () => createMockEvent({ event_type: 'unsubscribed' })),
                ];
                mockGet.mockResolvedValue({
                    docs: events.map((e, i) => ({
                        id: `event-${i}`,
                        data: () => e,
                    })),
                });

                const result = await getCampaignEventCounts('campaign-001');

                expect(result.sent).toBe(100);
                expect(result.delivered).toBe(85);
                expect(result.opened).toBe(45);
                expect(result.clicked).toBe(20);
                expect(result.converted).toBe(5);
                expect(result.unsubscribed).toBe(2);
            });
        });
    });
});
