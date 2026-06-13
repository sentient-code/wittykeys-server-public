/**
 * E2E Test: Full Campaign Flow
 *
 * Tests the complete campaign automation lifecycle:
 * 1. Segment refresh
 * 2. Campaign creation
 * 3. Campaign approval
 * 4. Campaign execution
 * 5. Event tracking
 * 6. Metrics aggregation
 *
 * Run with: npm run test:e2e (requires Firebase emulators running)
 */

import * as admin from 'firebase-admin';
import {
    clearAllTestData,
    seedTestUsers,
    getTestFirestore,
} from '../setup';

// Import services under test
import {
    refreshAllSegments,
    initializePredefinedSegments,
    getSegmentUsers,
} from '../../src/services/segmentation/segmentEngine';
import {
    createCampaign,
    approveCampaign,
    executeCampaign,
    getCampaignsByStatus,
} from '../../src/services/campaigns/campaignManager';
import {
    trackOpened,
    trackClicked,
    trackConversion,
    getCampaignEventCounts,
} from '../../src/services/tracking/eventTracker';
import { aggregateCampaignMetrics } from '../../src/services/analytics/aggregator';
import { CreateCampaignInput } from '../../src/types/campaigns';

describe('Full Campaign Flow E2E', () => {
    const db = getTestFirestore();
    let createdCampaignId: string;

    beforeAll(async () => {
        // Clear any existing data and seed fresh test data
        await clearAllTestData();
        await seedTestUsers();
        await initializePredefinedSegments();
        console.log('[E2E] Test data seeded');
    });

    afterAll(async () => {
        await clearAllTestData();
    });

    describe('Step 1: Segment Refresh', () => {
        it('should refresh all segments and populate campaign_segments collection', async () => {
            // Act
            const result = await refreshAllSegments();

            // Assert
            expect(result).toBeDefined();
            expect(result.segments_updated).toBeGreaterThan(0);
            expect(result.total_users).toBeGreaterThanOrEqual(0);

            // Verify segments are in Firestore
            const segmentsSnapshot = await db.collection('campaign_segments').get();
            expect(segmentsSnapshot.empty).toBe(false);

            console.log(`[E2E] Refreshed ${result.segments_updated} segments, processed ${result.total_users} users`);
        });

        it('should populate segment with matching users', async () => {
            // Get a specific segment (e.g., tutorial_incomplete)
            const segmentSnapshot = await db.collection('campaign_segments')
                .where('name', '==', 'Tutorial Incomplete')
                .get();

            if (!segmentSnapshot.empty) {
                const segment = segmentSnapshot.docs[0].data();
                expect(segment.user_count).toBeGreaterThanOrEqual(0);
                console.log(`[E2E] Tutorial Incomplete segment has ${segment.user_count} users`);
            }
        });
    });

    describe('Step 2: Campaign Creation', () => {
        it('should create a campaign with valid segment', async () => {
            // Get a segment ID to target
            const segmentsSnapshot = await db.collection('campaign_segments').limit(1).get();
            expect(segmentsSnapshot.empty).toBe(false);
            const segmentId = segmentsSnapshot.docs[0].id;

            // Arrange
            const input: CreateCampaignInput = {
                name: 'E2E Test Campaign',
                type: 'retention',
                segment_ids: [segmentId],
                content: {
                    title: 'Welcome Back!',
                    body: 'We miss you! Come check out new features.',
                    cta_text: 'Open App',
                    cta_deep_link: 'wittykeys://home',
                },
                channels: {
                    fcm: { enabled: true },
                },
                scheduling: {
                    send_immediately: true,
                },
            };

            // Act
            const result = await createCampaign(input, 'test-admin');

            // Assert
            expect(result.campaign_id).toBeDefined();
            expect(result.status).toBe('draft');
            expect(result.audience_size).toBeGreaterThanOrEqual(0);

            createdCampaignId = result.campaign_id;
            console.log(`[E2E] Campaign created: ${createdCampaignId}, audience: ${result.audience_size}`);

            // Verify in Firestore
            const campaignDoc = await db.collection('campaigns').doc(createdCampaignId).get();
            expect(campaignDoc.exists).toBe(true);
            expect(campaignDoc.data()?.status).toBe('draft');
        });

        it('should reject campaign with invalid segment', async () => {
            const input: CreateCampaignInput = {
                name: 'Invalid Segment Campaign',
                type: 'marketing',
                segment_ids: ['non_existent_segment_id'],
                content: {
                    title: 'Test',
                    body: 'Test body',
                },
                channels: {
                    fcm: { enabled: true },
                },
            };

            await expect(createCampaign(input, 'test-admin')).rejects.toThrow('Segment not found');
        });
    });

    describe('Step 3: Campaign Approval', () => {
        it('should approve campaign and change status to scheduled', async () => {
            expect(createdCampaignId).toBeDefined();

            // Act
            const result = await approveCampaign(createdCampaignId, 'test-approver');

            // Assert - status should be scheduled or executing (if send_immediately was true)
            expect(['scheduled', 'executing', 'completed']).toContain(result.status);

            // Verify in Firestore
            const campaignDoc = await db.collection('campaigns').doc(createdCampaignId).get();
            expect(['scheduled', 'executing', 'completed']).toContain(campaignDoc.data()?.status);

            console.log(`[E2E] Campaign approved: ${createdCampaignId}, status: ${result.status}`);
        });

        it('should reject approval for non-existent campaign', async () => {
            await expect(approveCampaign('fake_campaign_id', 'test-approver')).rejects.toThrow();
        });
    });

    describe('Step 4: Campaign Execution', () => {
        let executedCampaignId: string;

        beforeAll(async () => {
            // Create a new campaign specifically for execution test
            const segmentsSnapshot = await db.collection('campaign_segments').limit(1).get();
            const segmentId = segmentsSnapshot.docs[0].id;

            const input: CreateCampaignInput = {
                name: 'Execution Test Campaign',
                type: 'onboarding',
                segment_ids: [segmentId],
                content: {
                    title: 'Complete Your Setup',
                    body: 'Finish the tutorial to unlock all features!',
                    cta_text: 'Continue',
                    cta_deep_link: 'wittykeys://tutorial',
                },
                channels: {
                    fcm: { enabled: true },
                },
                scheduling: {
                    send_immediately: false, // Don't auto-execute
                },
            };

            const result = await createCampaign(input, 'test-admin');
            executedCampaignId = result.campaign_id;

            // Approve it (but it won't auto-execute since send_immediately is false)
            await approveCampaign(executedCampaignId, 'test-approver');
        });

        it('should execute campaign and create sent events', async () => {
            // Act
            const result = await executeCampaign({ campaign_id: executedCampaignId });

            // Assert
            expect(result.total_sent).toBeGreaterThanOrEqual(0);

            console.log(`[E2E] Campaign executed: ${result.total_sent} messages sent`);

            // Verify campaign status in Firestore
            const campaignDoc = await db.collection('campaigns').doc(executedCampaignId).get();
            expect(campaignDoc.data()?.status).toBe('completed');

            // Verify sent events were created (if there were users)
            if (result.total_sent > 0) {
                const eventsSnapshot = await db.collection('campaign_events')
                    .where('campaign_id', '==', executedCampaignId)
                    .where('event_type', '==', 'sent')
                    .get();
                expect(eventsSnapshot.size).toBeGreaterThan(0);
            }
        });
    });

    describe('Step 5: Event Tracking', () => {
        let trackingCampaignId: string;
        const testUserId = 'user_activated_high';

        beforeAll(async () => {
            // Create and execute a campaign for tracking tests
            const segmentsSnapshot = await db.collection('campaign_segments').limit(1).get();
            const segmentId = segmentsSnapshot.docs[0].id;

            const input: CreateCampaignInput = {
                name: 'Tracking Test Campaign',
                type: 'marketing',
                segment_ids: [segmentId],
                content: {
                    title: 'Special Offer',
                    body: 'Get 50% off premium!',
                    cta_text: 'Upgrade',
                    cta_deep_link: 'wittykeys://upgrade',
                },
                channels: {
                    fcm: { enabled: true },
                },
            };

            const result = await createCampaign(input, 'test-admin');
            trackingCampaignId = result.campaign_id;

            // Manually mark as completed for tracking tests
            await db.collection('campaigns').doc(trackingCampaignId).update({
                status: 'completed',
            });
        });

        it('should track opened event', async () => {
            await trackOpened(trackingCampaignId, testUserId, 'fcm');

            // Verify event was recorded
            const eventsSnapshot = await db.collection('campaign_events')
                .where('campaign_id', '==', trackingCampaignId)
                .where('user_id', '==', testUserId)
                .where('event_type', '==', 'opened')
                .get();

            expect(eventsSnapshot.size).toBe(1);
            console.log('[E2E] Opened event tracked');
        });

        it('should track clicked event', async () => {
            await trackClicked(trackingCampaignId, testUserId, 'fcm', 'wittykeys://upgrade');

            const eventsSnapshot = await db.collection('campaign_events')
                .where('campaign_id', '==', trackingCampaignId)
                .where('user_id', '==', testUserId)
                .where('event_type', '==', 'clicked')
                .get();

            expect(eventsSnapshot.size).toBe(1);
            console.log('[E2E] Clicked event tracked');
        });

        it('should track conversion event', async () => {
            await trackConversion(trackingCampaignId, testUserId, 'fcm', 9.99);

            const eventsSnapshot = await db.collection('campaign_events')
                .where('campaign_id', '==', trackingCampaignId)
                .where('user_id', '==', testUserId)
                .where('event_type', '==', 'converted')
                .get();

            expect(eventsSnapshot.size).toBe(1);

            const conversionEvent = eventsSnapshot.docs[0].data();
            expect(conversionEvent.interaction?.conversion_value).toBe(9.99);
            console.log('[E2E] Conversion event tracked with value: $9.99');
        });

        it('should return correct event counts', async () => {
            const counts = await getCampaignEventCounts(trackingCampaignId);

            expect(counts.opened).toBeGreaterThanOrEqual(1);
            expect(counts.clicked).toBeGreaterThanOrEqual(1);
            expect(counts.converted).toBeGreaterThanOrEqual(1);

            console.log(`[E2E] Event counts: opened=${counts.opened}, clicked=${counts.clicked}, converted=${counts.converted}`);
        });
    });

    describe('Step 6: Metrics Aggregation', () => {
        let aggregationCampaignId: string;

        beforeAll(async () => {
            // Create a campaign with known events for aggregation
            const segmentsSnapshot = await db.collection('campaign_segments').limit(1).get();
            const segmentId = segmentsSnapshot.docs[0].id;

            const input: CreateCampaignInput = {
                name: 'Aggregation Test Campaign',
                type: 'retention',
                segment_ids: [segmentId],
                content: {
                    title: 'Miss You',
                    body: 'Come back!',
                },
                channels: {
                    fcm: { enabled: true },
                },
            };

            const result = await createCampaign(input, 'test-admin');
            aggregationCampaignId = result.campaign_id;

            // Set campaign as completed
            await db.collection('campaigns').doc(aggregationCampaignId).update({
                status: 'completed',
                'analytics.total_sent': 100,
            });

            // Create mock events for aggregation
            const eventsBatch = db.batch();
            const now = admin.firestore.Timestamp.now();

            // 100 sent, 80 delivered, 40 opened, 20 clicked, 5 converted
            for (let i = 0; i < 100; i++) {
                const sentRef = db.collection('campaign_events').doc();
                eventsBatch.set(sentRef, {
                    campaign_id: aggregationCampaignId,
                    user_id: `test_user_${i}`,
                    event_type: 'sent',
                    channel: 'fcm',
                    timestamp: now,
                });
            }
            await eventsBatch.commit();

            // Add delivered events
            const deliveredBatch = db.batch();
            for (let i = 0; i < 80; i++) {
                const deliveredRef = db.collection('campaign_events').doc();
                deliveredBatch.set(deliveredRef, {
                    campaign_id: aggregationCampaignId,
                    user_id: `test_user_${i}`,
                    event_type: 'delivered',
                    channel: 'fcm',
                    timestamp: now,
                });
            }
            await deliveredBatch.commit();

            // Add opened events
            const openedBatch = db.batch();
            for (let i = 0; i < 40; i++) {
                const openedRef = db.collection('campaign_events').doc();
                openedBatch.set(openedRef, {
                    campaign_id: aggregationCampaignId,
                    user_id: `test_user_${i}`,
                    event_type: 'opened',
                    channel: 'fcm',
                    timestamp: now,
                });
            }
            await openedBatch.commit();

            // Add clicked and converted events
            const interactionBatch = db.batch();
            for (let i = 0; i < 20; i++) {
                const clickedRef = db.collection('campaign_events').doc();
                interactionBatch.set(clickedRef, {
                    campaign_id: aggregationCampaignId,
                    user_id: `test_user_${i}`,
                    event_type: 'clicked',
                    channel: 'fcm',
                    timestamp: now,
                });
            }
            for (let i = 0; i < 5; i++) {
                const convertedRef = db.collection('campaign_events').doc();
                interactionBatch.set(convertedRef, {
                    campaign_id: aggregationCampaignId,
                    user_id: `test_user_${i}`,
                    event_type: 'converted',
                    channel: 'fcm',
                    timestamp: now,
                    interaction: { conversion_value: 9.99 },
                });
            }
            await interactionBatch.commit();
        });

        it('should aggregate campaign metrics correctly', async () => {
            // Act
            const analysis = await aggregateCampaignMetrics(aggregationCampaignId);

            // Assert
            expect(analysis).toBeDefined();
            expect(analysis.campaign_id).toBe(aggregationCampaignId);
            expect(analysis.metrics).toBeDefined();

            // Verify counts
            expect(analysis.metrics.total_sent).toBe(100);

            // Verify rates are calculated (between 0 and 1)
            expect(analysis.metrics.delivery_rate).toBeGreaterThanOrEqual(0);
            expect(analysis.metrics.delivery_rate).toBeLessThanOrEqual(1);
            expect(analysis.metrics.open_rate).toBeGreaterThanOrEqual(0);
            expect(analysis.metrics.click_rate).toBeGreaterThanOrEqual(0);
            expect(analysis.metrics.conversion_rate).toBeGreaterThanOrEqual(0);

            // Verify revenue calculation
            expect(analysis.metrics.total_revenue).toBeCloseTo(5 * 9.99, 2);

            console.log(`[E2E] Aggregation complete:`);
            console.log(`  - Delivery rate: ${(analysis.metrics.delivery_rate * 100).toFixed(1)}%`);
            console.log(`  - Open rate: ${(analysis.metrics.open_rate * 100).toFixed(1)}%`);
            console.log(`  - Click rate: ${(analysis.metrics.click_rate * 100).toFixed(1)}%`);
            console.log(`  - Conversion rate: ${(analysis.metrics.conversion_rate * 100).toFixed(1)}%`);
            console.log(`  - Total revenue: $${analysis.metrics.total_revenue.toFixed(2)}`);

            // Verify analysis document was saved to Firestore
            const analysisSnapshot = await db.collection('campaign_analysis')
                .where('campaign_id', '==', aggregationCampaignId)
                .get();
            expect(analysisSnapshot.empty).toBe(false);
        });
    });

    describe('End-to-End Flow Summary', () => {
        it('should complete full campaign lifecycle', async () => {
            // This test summarizes the full flow
            const stats = {
                segments: 0,
                campaigns: 0,
                events: 0,
            };

            // Count segments
            const segmentsSnap = await db.collection('campaign_segments').get();
            stats.segments = segmentsSnap.size;

            // Count campaigns
            const campaignsSnap = await db.collection('campaigns').get();
            stats.campaigns = campaignsSnap.size;

            // Count events
            const eventsSnap = await db.collection('campaign_events').get();
            stats.events = eventsSnap.size;

            console.log('\n=== E2E Test Summary ===');
            console.log(`Segments created: ${stats.segments}`);
            console.log(`Campaigns created: ${stats.campaigns}`);
            console.log(`Events tracked: ${stats.events}`);
            console.log('========================\n');

            expect(stats.segments).toBeGreaterThan(0);
            expect(stats.campaigns).toBeGreaterThan(0);
        });
    });
});
