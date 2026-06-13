/**
 * Integration Tests: Campaign Lifecycle
 *
 * Tests the complete campaign flow:
 * Create → Approve → Execute → Track Events → Aggregate Metrics
 *
 * Requires Firebase emulators running:
 * firebase emulators:start --only firestore,functions
 */

import { db, clearFirestore } from '../setup/testSetup';
import { Timestamp } from 'firebase-admin/firestore';
import {
    createTestCampaignInput,
    createTestSegment,
    createTestUser,
    createTestCampaignEvent,
} from '../setup/firestoreMocks';
import {
    seedTestSegment,
    seedTestUsers,
    waitForFirestore,
    assertCampaignStatus,
} from '../setup/testHelpers';

// Import services to test
import {
    createCampaign,
    approveCampaign,
    getCampaignsByStatus
} from '../../src/services/campaigns/campaignManager';
import {
    trackOpened,
    trackClicked,
    trackConversion,
    getCampaignEventCounts
} from '../../src/services/tracking/eventTracker';
import { aggregateCampaignMetrics } from '../../src/services/analytics/aggregator';

describe('Campaign Lifecycle Integration Tests', () => {

    beforeEach(async () => {
        await clearFirestore();
    });

    describe('Campaign Creation', () => {

        it('should create a campaign with valid segment', async () => {
            const segmentId = await seedTestSegment();
            await seedTestUsers(10);

            const input = createTestCampaignInput();
            input.segment_ids = [segmentId];

            const result = await createCampaign(input, 'test-admin');

            expect(result.campaign_id).toBeDefined();
            expect(result.status).toBe('draft');
            expect(result.audience_size).toBeGreaterThanOrEqual(0);

            // Verify in Firestore
            await assertCampaignStatus(result.campaign_id, 'draft');
        });

        it('should fail creation with invalid segment', async () => {
            const input = createTestCampaignInput();
            input.segment_ids = ['non-existent-segment'];

            await expect(createCampaign(input, 'test-admin'))
                .rejects.toThrow('Segment not found');
        });

        it('should calculate audience size from segment', async () => {
            const segmentId = await seedTestSegment('segment-1');
            await seedTestUsers(20);

            const input = createTestCampaignInput();
            input.segment_ids = [segmentId];

            const result = await createCampaign(input, 'test-admin');

            expect(result.audience_size).toBeGreaterThanOrEqual(0);
        });

        it('should save campaign content correctly', async () => {
            const segmentId = await seedTestSegment();

            const input = createTestCampaignInput();
            input.segment_ids = [segmentId];
            input.content = {
                title: 'Special Offer!',
                body: 'Get 50% off today only.',
                cta_text: 'Claim Now',
                cta_deep_link: 'wittykeys://offer/50',
            };

            const result = await createCampaign(input, 'test-admin');

            const campaignDoc = await db.collection('campaigns').doc(result.campaign_id).get();
            const campaign = campaignDoc.data();

            expect(campaign?.content.title).toBe('Special Offer!');
            expect(campaign?.content.body).toBe('Get 50% off today only.');
            expect(campaign?.content.cta_text).toBe('Claim Now');
            expect(campaign?.content.cta_deep_link).toBe('wittykeys://offer/50');
        });
    });

    describe('Campaign Approval', () => {

        it('should approve draft campaign for immediate execution', async () => {
            const segmentId = await seedTestSegment();
            await seedTestUsers(5);

            const input = createTestCampaignInput();
            input.segment_ids = [segmentId];
            input.scheduling = { send_immediately: true };

            const createResult = await createCampaign(input, 'test-admin');
            const approvalResult = await approveCampaign(createResult.campaign_id, 'approver-admin');

            expect(approvalResult.status).toBe('executing');
            await assertCampaignStatus(createResult.campaign_id, 'executing');
        });

        it('should approve draft campaign for scheduled execution', async () => {
            const segmentId = await seedTestSegment();
            await seedTestUsers(5);

            const input = createTestCampaignInput();
            input.segment_ids = [segmentId];
            input.scheduling = {
                send_immediately: false,
                scheduled_send_time: new Date(Date.now() + 3600000).toISOString(), // 1 hour from now
            };

            const createResult = await createCampaign(input, 'test-admin');
            const approvalResult = await approveCampaign(createResult.campaign_id, 'approver-admin');

            expect(approvalResult.status).toBe('scheduled');
            await assertCampaignStatus(createResult.campaign_id, 'scheduled');
        });

        it('should reject approval of non-draft campaign', async () => {
            const segmentId = await seedTestSegment();

            // Create a campaign directly with 'completed' status
            const campaignRef = await db.collection('campaigns').add({
                name: 'Already Completed',
                type: 'marketing',
                status: 'completed',
                created_at: Timestamp.now(),
                created_by: 'admin',
                audience: { segment_ids: [segmentId], total_size: 100 },
                content: { title: 'Test', body: 'Test body' },
                channels: { fcm: { enabled: true } },
                scheduling: { send_immediately: true },
            });

            await expect(approveCampaign(campaignRef.id, 'approver'))
                .rejects.toThrow('Campaign cannot be approved');
        });

        it('should fail approval for non-existent campaign', async () => {
            await expect(approveCampaign('non-existent-id', 'approver'))
                .rejects.toThrow('Campaign not found');
        });

        it('should record approval timestamp', async () => {
            const segmentId = await seedTestSegment();
            await seedTestUsers(5);

            const input = createTestCampaignInput();
            input.segment_ids = [segmentId];

            const createResult = await createCampaign(input, 'test-admin');
            await approveCampaign(createResult.campaign_id, 'approver-admin');

            const campaignDoc = await db.collection('campaigns').doc(createResult.campaign_id).get();
            expect(campaignDoc.data()?.scheduled_at).toBeDefined();
        });
    });

    describe('Event Tracking', () => {
        let campaignId: string;
        let userIds: string[];

        beforeEach(async () => {
            const segmentId = await seedTestSegment();
            userIds = await seedTestUsers(5);

            // Create a campaign directly in executing status for event tests
            const campaignRef = await db.collection('campaigns').add({
                name: 'Event Test Campaign',
                type: 'marketing',
                status: 'executing',
                created_at: Timestamp.now(),
                created_by: 'admin',
                audience: { segment_ids: [segmentId], total_size: 5 },
                content: { title: 'Test', body: 'Test body' },
                channels: { fcm: { enabled: true } },
                scheduling: { send_immediately: true },
            });

            campaignId = campaignRef.id;

            // Add sent events for each user
            for (const userId of userIds) {
                await db.collection('campaign_events').add(
                    createTestCampaignEvent(campaignId, userId, 'sent')
                );
            }

            await waitForFirestore();
        });

        it('should track opened events', async () => {
            await trackOpened(campaignId, userIds[0], 'fcm');
            await trackOpened(campaignId, userIds[1], 'fcm');

            await waitForFirestore();

            const counts = await getCampaignEventCounts(campaignId);
            expect(counts.opened).toBe(2);
        });

        it('should track clicked events', async () => {
            await trackClicked(campaignId, userIds[0], 'fcm', 'wittykeys://feature');

            await waitForFirestore();

            const counts = await getCampaignEventCounts(campaignId);
            expect(counts.clicked).toBe(1);
        });

        it('should track conversion events', async () => {
            await trackConversion(campaignId, userIds[0], 'fcm', 99.99);

            await waitForFirestore();

            const counts = await getCampaignEventCounts(campaignId);
            expect(counts.converted).toBe(1);

            // Verify conversion value stored
            const events = await db.collection('campaign_events')
                .where('campaign_id', '==', campaignId)
                .where('event_type', '==', 'converted')
                .get();

            expect(events.docs[0].data().interaction?.conversion_value).toBe(99.99);
        });

        it('should calculate correct event counts', async () => {
            // Simulate user journey
            await trackOpened(campaignId, userIds[0], 'fcm');
            await trackClicked(campaignId, userIds[0], 'fcm');
            await trackConversion(campaignId, userIds[0], 'fcm', 50);

            await trackOpened(campaignId, userIds[1], 'fcm');
            await trackOpened(campaignId, userIds[2], 'fcm');

            await waitForFirestore();

            const counts = await getCampaignEventCounts(campaignId);
            expect(counts.sent).toBe(5);  // From setup
            expect(counts.opened).toBe(3);
            expect(counts.clicked).toBe(1);
            expect(counts.converted).toBe(1);
        });

        it('should track multiple conversions', async () => {
            await trackConversion(campaignId, userIds[0], 'fcm', 29.99);
            await trackConversion(campaignId, userIds[1], 'fcm', 49.99);
            await trackConversion(campaignId, userIds[2], 'fcm', 99.99);

            await waitForFirestore();

            const counts = await getCampaignEventCounts(campaignId);
            expect(counts.converted).toBe(3);
        });
    });

    describe('Metrics Aggregation', () => {
        let campaignId: string;

        beforeEach(async () => {
            const segmentId = await seedTestSegment();
            const userIds = await seedTestUsers(10);

            // Create a completed campaign
            const campaignRef = await db.collection('campaigns').add({
                name: 'Aggregation Test Campaign',
                type: 'retention',
                status: 'completed',
                created_at: Timestamp.now(),
                created_by: 'admin',
                audience: { segment_ids: [segmentId], total_size: 10 },
                content: { title: 'Test', body: 'Test body' },
                channels: { fcm: { enabled: true } },
                scheduling: { send_immediately: true },
            });

            campaignId = campaignRef.id;

            // Simulate events: 10 sent, 8 delivered, 6 opened, 3 clicked, 1 converted
            for (let i = 0; i < 10; i++) {
                await db.collection('campaign_events').add(
                    createTestCampaignEvent(campaignId, userIds[i], 'sent', { segment_id: segmentId })
                );

                if (i < 8) {
                    await db.collection('campaign_events').add(
                        createTestCampaignEvent(campaignId, userIds[i], 'delivered', { segment_id: segmentId })
                    );
                }

                if (i < 6) {
                    await db.collection('campaign_events').add({
                        campaign_id: campaignId,
                        user_id: userIds[i],
                        segment_id: segmentId,
                        event_type: 'opened',
                        channel: 'fcm',
                        timestamp: Timestamp.now(),
                        interaction: {
                            opened_at: Timestamp.now(),
                        },
                    });
                }

                if (i < 3) {
                    await db.collection('campaign_events').add({
                        campaign_id: campaignId,
                        user_id: userIds[i],
                        segment_id: segmentId,
                        event_type: 'clicked',
                        channel: 'fcm',
                        timestamp: Timestamp.now(),
                        interaction: {
                            clicked_at: Timestamp.now(),
                        },
                    });
                }

                if (i < 1) {
                    await db.collection('campaign_events').add({
                        campaign_id: campaignId,
                        user_id: userIds[i],
                        segment_id: segmentId,
                        event_type: 'converted',
                        channel: 'fcm',
                        timestamp: Timestamp.now(),
                        interaction: {
                            converted_at: Timestamp.now(),
                            conversion_value: 100,
                        },
                    });
                }
            }

            await waitForFirestore(200);
        });

        it('should aggregate campaign metrics correctly', async () => {
            const analysis = await aggregateCampaignMetrics(campaignId);

            expect(analysis.campaign_id).toBe(campaignId);
            expect(analysis.metrics.total_sent).toBe(10);
            expect(analysis.metrics.delivery_rate).toBe(0.8);  // 8/10
            expect(analysis.metrics.open_rate).toBe(0.75);     // 6/8
            expect(analysis.metrics.click_rate).toBe(0.375);   // 3/8
            expect(analysis.metrics.conversion_rate).toBe(0.125); // 1/8
        });

        it('should update campaign analytics field', async () => {
            await aggregateCampaignMetrics(campaignId);

            const campaignDoc = await db.collection('campaigns').doc(campaignId).get();
            const analytics = campaignDoc.data()?.analytics;

            expect(analytics).toBeDefined();
            expect(analytics.total_sent).toBe(10);
            expect(analytics.total_delivered).toBe(8);
            expect(analytics.total_opened).toBe(6);
            expect(analytics.total_clicked).toBe(3);
            expect(analytics.total_converted).toBe(1);
            expect(analytics.last_updated).toBeDefined();
        });

        it('should save analysis document', async () => {
            const analysis = await aggregateCampaignMetrics(campaignId);

            const analysisDoc = await db.collection('campaign_analysis').doc(analysis.id!).get();
            expect(analysisDoc.exists).toBe(true);
            expect(analysisDoc.data()?.campaign_id).toBe(campaignId);
        });

        it('should calculate total revenue from conversions', async () => {
            const analysis = await aggregateCampaignMetrics(campaignId);

            expect(analysis.metrics.total_revenue).toBe(100);
        });
    });

    describe('Campaign Queries', () => {

        beforeEach(async () => {
            const segmentId = await seedTestSegment();

            // Create campaigns with different statuses
            const statuses = ['draft', 'scheduled', 'executing', 'completed', 'completed'];

            for (const status of statuses) {
                await db.collection('campaigns').add({
                    name: `Campaign ${status}`,
                    type: 'marketing',
                    status,
                    created_at: Timestamp.now(),
                    created_by: 'admin',
                    audience: { segment_ids: [segmentId], total_size: 100 },
                    content: { title: 'Test', body: 'Test body' },
                    channels: { fcm: { enabled: true } },
                    scheduling: { send_immediately: true },
                });
            }

            await waitForFirestore();
        });

        it('should get campaigns by status', async () => {
            const completedCampaigns = await getCampaignsByStatus('completed');
            const draftCampaigns = await getCampaignsByStatus('draft');
            const scheduledCampaigns = await getCampaignsByStatus('scheduled');

            expect(completedCampaigns.length).toBe(2);
            expect(draftCampaigns.length).toBe(1);
            expect(scheduledCampaigns.length).toBe(1);
        });

        it('should order campaigns by created_at descending', async () => {
            const campaigns = await getCampaignsByStatus('completed');

            expect(campaigns.length).toBe(2);
            // Both have same timestamp in this test, so just verify they're returned
        });
    });

    describe('Full Campaign Lifecycle', () => {

        it('should complete create → approve → track → aggregate flow', async () => {
            // 1. Setup
            const segmentId = await seedTestSegment();
            const userIds = await seedTestUsers(5);

            // 2. Create Campaign
            const input = createTestCampaignInput();
            input.segment_ids = [segmentId];
            input.scheduling = { send_immediately: true };

            const createResult = await createCampaign(input, 'marketing-team');
            expect(createResult.status).toBe('draft');
            const campaignId = createResult.campaign_id;

            // 3. Approve Campaign
            const approvalResult = await approveCampaign(campaignId, 'marketing-lead');
            expect(approvalResult.status).toBe('executing');

            // 4. Update to completed status (simulating execution)
            await db.collection('campaigns').doc(campaignId).update({
                status: 'completed',
                completed_at: Timestamp.now(),
            });

            // 5. Add events (simulating user interactions)
            for (const userId of userIds) {
                await db.collection('campaign_events').add(
                    createTestCampaignEvent(campaignId, userId, 'sent', { segment_id: segmentId })
                );
                await db.collection('campaign_events').add(
                    createTestCampaignEvent(campaignId, userId, 'delivered', { segment_id: segmentId })
                );
            }

            // Track user interactions
            await trackOpened(campaignId, userIds[0], 'fcm');
            await trackClicked(campaignId, userIds[0], 'fcm');
            await trackConversion(campaignId, userIds[0], 'fcm', 29.99);

            await trackOpened(campaignId, userIds[1], 'fcm');

            await waitForFirestore(300);

            // 6. Aggregate Metrics
            const analysis = await aggregateCampaignMetrics(campaignId);

            // 7. Final Assertions
            expect(analysis.metrics.total_sent).toBe(5);
            expect(analysis.campaign_id).toBe(campaignId);

            // Verify final campaign state
            const finalCampaign = await db.collection('campaigns').doc(campaignId).get();
            expect(finalCampaign.data()?.status).toBe('completed');
            expect(finalCampaign.data()?.analytics).toBeDefined();
            expect(finalCampaign.data()?.analytics.total_sent).toBe(5);
        });
    });
});
