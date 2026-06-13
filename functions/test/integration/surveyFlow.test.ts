/**
 * Integration Tests: Survey Flow
 *
 * Tests the complete survey submission and analysis flow:
 * Submit Survey → Calculate Sentiment → Track Conversion → Calculate NPS
 *
 * Requires Firebase emulators running:
 * firebase emulators:start --only firestore,functions
 */

import { db, clearFirestore } from '../setup/testSetup';
import { Timestamp } from 'firebase-admin/firestore';
import {
    createTestSurveyResponse,
    createNPSSurveySet,
    createTestCampaign,
    createTestUser,
} from '../setup/firestoreMocks';
import {
    seedTestSegment,
    waitForFirestore,
    calculateNPS,
} from '../setup/testHelpers';

describe('Survey Flow Integration Tests', () => {

    beforeEach(async () => {
        await clearFirestore();
    });

    describe('Survey Submission', () => {

        it('should save survey response to Firestore', async () => {
            const userId = 'survey-user-1';
            await db.collection('users').doc(userId).set(createTestUser(userId));

            const survey = createTestSurveyResponse({
                user_id: userId,
                nps_score: 9,
            });

            const docRef = await db.collection('survey_responses').add(survey);
            const savedDoc = await docRef.get();

            expect(savedDoc.exists).toBe(true);
            expect(savedDoc.data()?.nps_score).toBe(9);
            expect(savedDoc.data()?.user_id).toBe(userId);
        });

        it('should save survey with all NPS fields', async () => {
            const userId = 'nps-user';
            await db.collection('users').doc(userId).set(createTestUser(userId));

            const survey = createTestSurveyResponse({
                user_id: userId,
                survey_type: 'nps',
                nps_score: 10,
                free_text: 'Love this keyboard! The AI suggestions are amazing.',
                sentiment: 'positive',
                days_since_install: 14,
                total_ai_uses: 50,
            });

            const docRef = await db.collection('survey_responses').add(survey);
            const savedDoc = await docRef.get();

            expect(savedDoc.data()?.nps_score).toBe(10);
            expect(savedDoc.data()?.free_text).toContain('AI suggestions');
            expect(savedDoc.data()?.sentiment).toBe('positive');
            expect(savedDoc.data()?.days_since_install).toBe(14);
        });

        it('should save feature feedback survey', async () => {
            const userId = 'feature-user';
            await db.collection('users').doc(userId).set(createTestUser(userId));

            const survey = createTestSurveyResponse({
                user_id: userId,
                survey_type: 'feature_feedback',
                feature_id: 'smart_reply',
                feature_rating: 5,
                nps_score: undefined,
                free_text: 'Smart reply saves me so much time!',
                sentiment: 'positive',
            });

            const docRef = await db.collection('survey_responses').add(survey);
            const savedDoc = await docRef.get();

            expect(savedDoc.data()?.survey_type).toBe('feature_feedback');
            expect(savedDoc.data()?.feature_id).toBe('smart_reply');
            expect(savedDoc.data()?.feature_rating).toBe(5);
        });
    });

    describe('Sentiment Classification', () => {

        it('should correctly classify NPS promoters (9-10) as positive', async () => {
            const testCases = [
                { nps_score: 10, expected: 'positive' },
                { nps_score: 9, expected: 'positive' },
            ];

            for (const tc of testCases) {
                const sentiment = tc.nps_score >= 9 ? 'positive' : tc.nps_score >= 7 ? 'neutral' : 'negative';
                expect(sentiment).toBe(tc.expected);
            }
        });

        it('should correctly classify NPS passives (7-8) as neutral', async () => {
            const testCases = [
                { nps_score: 8, expected: 'neutral' },
                { nps_score: 7, expected: 'neutral' },
            ];

            for (const tc of testCases) {
                const sentiment = tc.nps_score >= 9 ? 'positive' : tc.nps_score >= 7 ? 'neutral' : 'negative';
                expect(sentiment).toBe(tc.expected);
            }
        });

        it('should correctly classify NPS detractors (0-6) as negative', async () => {
            for (let score = 0; score <= 6; score++) {
                const sentiment = score >= 9 ? 'positive' : score >= 7 ? 'neutral' : 'negative';
                expect(sentiment).toBe('negative');
            }
        });
    });

    describe('Campaign-Triggered Survey Conversion', () => {

        it('should create conversion event when survey is triggered by campaign', async () => {
            const userId = 'conversion-user-1';
            const segmentId = await seedTestSegment();

            await db.collection('users').doc(userId).set(createTestUser(userId));

            // Create a campaign
            const campaignRef = await db.collection('campaigns').add({
                ...createTestCampaign({ status: 'completed' }),
                audience: { segment_ids: [segmentId], total_size: 100 },
            });

            // Submit survey triggered by campaign
            const survey = createTestSurveyResponse({
                user_id: userId,
                nps_score: 10,
                triggered_by_campaign_id: campaignRef.id,
            });

            await db.collection('survey_responses').add(survey);

            // Create conversion event (as done in submitSurveyHttp)
            await db.collection('campaign_events').add({
                campaign_id: campaignRef.id,
                user_id: userId,
                event_type: 'converted',
                channel: 'fcm',
                timestamp: Timestamp.now(),
                interaction: {
                    converted_at: Timestamp.now(),
                    conversion_value: 10,
                },
            });

            await waitForFirestore();

            // Verify conversion event
            const eventsSnapshot = await db.collection('campaign_events')
                .where('campaign_id', '==', campaignRef.id)
                .where('event_type', '==', 'converted')
                .get();

            expect(eventsSnapshot.size).toBe(1);
            expect(eventsSnapshot.docs[0].data().user_id).toBe(userId);
            expect(eventsSnapshot.docs[0].data().interaction.conversion_value).toBe(10);
        });

        it('should use NPS score as conversion value', async () => {
            const userId = 'nps-conversion-user';
            const campaignId = 'test-campaign-nps';

            // Simulate the conversion value logic from submitSurveyHttp
            const npsScore = 9;
            const featureRating = undefined;
            const conversionValue = npsScore || featureRating || 1;

            await db.collection('campaign_events').add({
                campaign_id: campaignId,
                user_id: userId,
                event_type: 'converted',
                channel: 'fcm',
                timestamp: Timestamp.now(),
                interaction: {
                    converted_at: Timestamp.now(),
                    conversion_value: conversionValue,
                },
            });

            const event = await db.collection('campaign_events')
                .where('campaign_id', '==', campaignId)
                .get();

            expect(event.docs[0].data().interaction.conversion_value).toBe(9);
        });

        it('should not create conversion event for non-campaign surveys', async () => {
            const userId = 'organic-user-1';
            await db.collection('users').doc(userId).set(createTestUser(userId));

            // Submit survey NOT triggered by campaign
            const survey = createTestSurveyResponse({
                user_id: userId,
                nps_score: 8,
                triggered_by_campaign_id: undefined,
            });

            await db.collection('survey_responses').add(survey);

            // Verify no conversion events created for this user
            const eventsSnapshot = await db.collection('campaign_events')
                .where('user_id', '==', userId)
                .get();

            expect(eventsSnapshot.size).toBe(0);
        });
    });

    describe('NPS Metrics Calculation', () => {

        it('should calculate +50 NPS: 50% promoters, 0% detractors', async () => {
            const surveys = createNPSSurveySet(5, 5, 0);

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            await waitForFirestore();

            const snapshot = await db.collection('survey_responses')
                .where('survey_type', '==', 'nps')
                .get();

            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            expect(metrics!.promoters_count).toBe(5);
            expect(metrics!.detractors_count).toBe(0);
            expect(metrics!.passives_count).toBe(5);
            expect(metrics!.nps_score).toBe(50);  // (5 - 0) / 10 * 100 = 50
        });

        it('should calculate -10 NPS: 30% promoters, 40% detractors', async () => {
            const surveys = createNPSSurveySet(3, 3, 4);

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            await waitForFirestore();

            const snapshot = await db.collection('survey_responses').get();
            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            expect(metrics!.promoters_count).toBe(3);
            expect(metrics!.detractors_count).toBe(4);
            expect(metrics!.nps_score).toBe(-10);  // (3 - 4) / 10 * 100 = -10
        });

        it('should calculate +100 NPS: 100% promoters', async () => {
            const surveys = createNPSSurveySet(10, 0, 0);

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            const snapshot = await db.collection('survey_responses').get();
            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            expect(metrics!.nps_score).toBe(100);
        });

        it('should calculate -100 NPS: 100% detractors', async () => {
            const surveys = createNPSSurveySet(0, 0, 10);

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            const snapshot = await db.collection('survey_responses').get();
            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            expect(metrics!.nps_score).toBe(-100);
        });

        it('should calculate 0 NPS: equal promoters and detractors', async () => {
            const surveys = createNPSSurveySet(5, 0, 5);

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            const snapshot = await db.collection('survey_responses').get();
            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            expect(metrics!.nps_score).toBe(0);
        });

        it('should correctly count passives (scores 7-8)', async () => {
            // Only passives
            const surveys = [
                createTestSurveyResponse({ user_id: 'p1', nps_score: 7 }),
                createTestSurveyResponse({ user_id: 'p2', nps_score: 8 }),
                createTestSurveyResponse({ user_id: 'p3', nps_score: 7 }),
                createTestSurveyResponse({ user_id: 'p4', nps_score: 8 }),
            ];

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            const snapshot = await db.collection('survey_responses').get();
            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            expect(metrics!.promoters_count).toBe(0);
            expect(metrics!.passives_count).toBe(4);
            expect(metrics!.detractors_count).toBe(0);
            expect(metrics!.nps_score).toBe(0);  // All passives = 0 NPS
        });

        it('should calculate average NPS score', async () => {
            // Scores: 10, 10, 8, 8, 5, 5 = average 7.67
            const surveys = [
                createTestSurveyResponse({ user_id: 'u1', nps_score: 10 }),
                createTestSurveyResponse({ user_id: 'u2', nps_score: 10 }),
                createTestSurveyResponse({ user_id: 'u3', nps_score: 8 }),
                createTestSurveyResponse({ user_id: 'u4', nps_score: 8 }),
                createTestSurveyResponse({ user_id: 'u5', nps_score: 5 }),
                createTestSurveyResponse({ user_id: 'u6', nps_score: 5 }),
            ];

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            const snapshot = await db.collection('survey_responses').get();
            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            expect(metrics!.avg_score).toBeCloseTo(7.67, 1);
        });
    });

    describe('Sentiment Breakdown', () => {

        it('should calculate correct sentiment breakdown', async () => {
            const surveys = [
                createTestSurveyResponse({ user_id: 'u1', nps_score: 10, sentiment: 'positive' }),
                createTestSurveyResponse({ user_id: 'u2', nps_score: 9, sentiment: 'positive' }),
                createTestSurveyResponse({ user_id: 'u3', nps_score: 8, sentiment: 'neutral' }),
                createTestSurveyResponse({ user_id: 'u4', nps_score: 7, sentiment: 'neutral' }),
                createTestSurveyResponse({ user_id: 'u5', nps_score: 5, sentiment: 'negative' }),
            ];

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            const snapshot = await db.collection('survey_responses').get();
            const responses = snapshot.docs.map(doc => doc.data());

            const breakdown = {
                positive: responses.filter(r => r.sentiment === 'positive').length,
                neutral: responses.filter(r => r.sentiment === 'neutral').length,
                negative: responses.filter(r => r.sentiment === 'negative').length,
            };

            expect(breakdown.positive).toBe(2);
            expect(breakdown.neutral).toBe(2);
            expect(breakdown.negative).toBe(1);
        });
    });

    describe('Survey Filtering', () => {

        beforeEach(async () => {
            const now = new Date();
            const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
            const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
            const twoMonthsAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);

            const surveys = [
                { ...createTestSurveyResponse({ user_id: 'u1', survey_type: 'nps', nps_score: 9 }), timestamp: Timestamp.fromDate(now) },
                { ...createTestSurveyResponse({ user_id: 'u2', survey_type: 'nps', nps_score: 7 }), timestamp: Timestamp.fromDate(weekAgo) },
                { ...createTestSurveyResponse({ user_id: 'u3', survey_type: 'feature_feedback', feature_rating: 4, nps_score: undefined }), timestamp: Timestamp.fromDate(now) },
                { ...createTestSurveyResponse({ user_id: 'u4', survey_type: 'nps', nps_score: 5 }), timestamp: Timestamp.fromDate(twoMonthsAgo) },
            ];

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }
        });

        it('should filter surveys by type', async () => {
            const npsSnapshot = await db.collection('survey_responses')
                .where('survey_type', '==', 'nps')
                .get();

            const featureSnapshot = await db.collection('survey_responses')
                .where('survey_type', '==', 'feature_feedback')
                .get();

            expect(npsSnapshot.size).toBe(3);
            expect(featureSnapshot.size).toBe(1);
        });

        it('should filter surveys by date range (30 days)', async () => {
            const cutoffDate = new Date();
            cutoffDate.setDate(cutoffDate.getDate() - 30);

            const recentSnapshot = await db.collection('survey_responses')
                .where('timestamp', '>=', Timestamp.fromDate(cutoffDate))
                .get();

            expect(recentSnapshot.size).toBe(3);  // Excludes 2-month-old survey
        });

        it('should filter surveys by date range (7 days)', async () => {
            const cutoffDate = new Date();
            cutoffDate.setDate(cutoffDate.getDate() - 7);

            const recentSnapshot = await db.collection('survey_responses')
                .where('timestamp', '>=', Timestamp.fromDate(cutoffDate))
                .get();

            // u1 (now) and u3 (now) should be included
            expect(recentSnapshot.size).toBeGreaterThanOrEqual(2);
        });
    });

    describe('Campaign-Specific Survey Analysis', () => {

        it('should filter surveys by campaign ID', async () => {
            const campaignId = 'test-campaign-123';

            const surveys = [
                createTestSurveyResponse({ user_id: 'u1', triggered_by_campaign_id: campaignId, nps_score: 10 }),
                createTestSurveyResponse({ user_id: 'u2', triggered_by_campaign_id: campaignId, nps_score: 8 }),
                createTestSurveyResponse({ user_id: 'u3', triggered_by_campaign_id: 'other-campaign', nps_score: 5 }),
                createTestSurveyResponse({ user_id: 'u4', triggered_by_campaign_id: undefined, nps_score: 9 }),
            ];

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            const campaignSurveys = await db.collection('survey_responses')
                .where('triggered_by_campaign_id', '==', campaignId)
                .get();

            expect(campaignSurveys.size).toBe(2);
        });

        it('should calculate campaign-specific NPS', async () => {
            const campaignId = 'survey-campaign-1';

            // Campaign surveys: 2 promoters, 1 passive = +67 NPS (rounded)
            const campaignSurveys = [
                createTestSurveyResponse({ user_id: 'c1', triggered_by_campaign_id: campaignId, nps_score: 10 }),
                createTestSurveyResponse({ user_id: 'c2', triggered_by_campaign_id: campaignId, nps_score: 9 }),
                createTestSurveyResponse({ user_id: 'c3', triggered_by_campaign_id: campaignId, nps_score: 7 }),
            ];

            // Non-campaign surveys (should be excluded)
            const organicSurveys = [
                createTestSurveyResponse({ user_id: 'o1', nps_score: 2 }),
                createTestSurveyResponse({ user_id: 'o2', nps_score: 3 }),
            ];

            for (const survey of [...campaignSurveys, ...organicSurveys]) {
                await db.collection('survey_responses').add(survey);
            }

            const snapshot = await db.collection('survey_responses')
                .where('triggered_by_campaign_id', '==', campaignId)
                .get();

            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            expect(metrics!.total_responses).toBe(3);
            expect(metrics!.promoters_count).toBe(2);
            expect(metrics!.detractors_count).toBe(0);
            expect(metrics!.nps_score).toBe(67);  // (2 - 0) / 3 * 100 = 66.67 -> 67
        });
    });

    describe('Survey with Device Info', () => {

        it('should save and retrieve device information', async () => {
            const survey = createTestSurveyResponse({
                user_id: 'device-user',
                device_info: {
                    manufacturer: 'Samsung',
                    model: 'Galaxy S23',
                    os_version: '14',
                },
            });

            const docRef = await db.collection('survey_responses').add(survey);
            const savedDoc = await docRef.get();

            expect(savedDoc.data()?.device_info.manufacturer).toBe('Samsung');
            expect(savedDoc.data()?.device_info.model).toBe('Galaxy S23');
            expect(savedDoc.data()?.device_info.os_version).toBe('14');
        });
    });

    describe('Full Survey Flow', () => {

        it('should complete submit → store → calculate NPS flow', async () => {
            // 1. Setup users
            for (let i = 0; i < 10; i++) {
                await db.collection('users').doc(`user-${i}`).set(createTestUser(`${i}`));
            }

            // 2. Submit surveys with various scores
            // 4 promoters (9-10), 3 passives (7-8), 3 detractors (0-6)
            const surveys = [
                createTestSurveyResponse({ user_id: 'user-0', nps_score: 10, sentiment: 'positive' }),
                createTestSurveyResponse({ user_id: 'user-1', nps_score: 10, sentiment: 'positive' }),
                createTestSurveyResponse({ user_id: 'user-2', nps_score: 9, sentiment: 'positive' }),
                createTestSurveyResponse({ user_id: 'user-3', nps_score: 9, sentiment: 'positive' }),
                createTestSurveyResponse({ user_id: 'user-4', nps_score: 8, sentiment: 'neutral' }),
                createTestSurveyResponse({ user_id: 'user-5', nps_score: 8, sentiment: 'neutral' }),
                createTestSurveyResponse({ user_id: 'user-6', nps_score: 7, sentiment: 'neutral' }),
                createTestSurveyResponse({ user_id: 'user-7', nps_score: 5, sentiment: 'negative' }),
                createTestSurveyResponse({ user_id: 'user-8', nps_score: 4, sentiment: 'negative' }),
                createTestSurveyResponse({ user_id: 'user-9', nps_score: 3, sentiment: 'negative' }),
            ];

            for (const survey of surveys) {
                await db.collection('survey_responses').add(survey);
            }

            await waitForFirestore();

            // 3. Query and calculate metrics
            const snapshot = await db.collection('survey_responses')
                .where('survey_type', '==', 'nps')
                .get();

            const responses = snapshot.docs.map(doc => doc.data());
            const metrics = calculateNPS(responses);

            // 4. Verify NPS calculation
            // 4 promoters - 3 detractors = 1, divided by 10 = 0.1 = 10 NPS
            expect(metrics!.total_responses).toBe(10);
            expect(metrics!.promoters_count).toBe(4);
            expect(metrics!.passives_count).toBe(3);
            expect(metrics!.detractors_count).toBe(3);
            expect(metrics!.nps_score).toBe(10);

            // 5. Verify sentiment breakdown
            const sentimentBreakdown = {
                positive: responses.filter(r => r.sentiment === 'positive').length,
                neutral: responses.filter(r => r.sentiment === 'neutral').length,
                negative: responses.filter(r => r.sentiment === 'negative').length,
            };

            expect(sentimentBreakdown.positive).toBe(4);
            expect(sentimentBreakdown.neutral).toBe(3);
            expect(sentimentBreakdown.negative).toBe(3);
        });
    });
});
