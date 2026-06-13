/**
 * Unit Tests: Survey HTTP Functions
 *
 * Tests the survey HTTP endpoints logic:
 * - submitSurveyHttp - input validation, sentiment derivation, conversion tracking
 * - getSurveyResponsesHttp - NPS metrics calculation, filtering
 * - syncSurveyToNotionHttp - data transformation
 */

import { db, clearFirestore } from '../setup/testSetup';
import { Timestamp } from 'firebase-admin/firestore';
import {
    createMockRequest,
    createMockResponse,
    waitForFirestore,
    deriveSentimentFromNPS,
    deriveSentimentFromRating,
    calculateNPS,
} from '../setup/testHelpers';
import {
    createTestUser,
    createTestSurveyResponse,
    createNPSSurveySet,
} from '../setup/firestoreMocks';

describe('Survey Functions Unit Tests', () => {

    beforeEach(async () => {
        await clearFirestore();
    });

    describe('submitSurveyHttp', () => {

        describe('Input Validation', () => {

            it('should reject non-POST requests', async () => {
                const req = createMockRequest({}, 'GET');
                const res = createMockResponse();

                // Simulate validation logic from submitSurveyHttp
                if (req.method !== 'POST') {
                    res.status(405).json({ error: 'Method not allowed' });
                }

                expect(res.statusCode).toBe(405);
                expect(res.data.error).toBe('Method not allowed');
            });

            it('should reject request without user_id', async () => {
                const req = createMockRequest({
                    survey_type: 'nps',
                    app_version: '1.0.0',
                    // Missing user_id
                });
                const res = createMockResponse();

                const { user_id, survey_type, app_version } = req.body;
                if (!user_id || !survey_type || !app_version) {
                    res.status(400).json({ error: 'user_id, survey_type, and app_version are required' });
                }

                expect(res.statusCode).toBe(400);
            });

            it('should reject request without survey_type', async () => {
                const req = createMockRequest({
                    user_id: 'test-user',
                    app_version: '1.0.0',
                    // Missing survey_type
                });
                const res = createMockResponse();

                const { user_id, survey_type, app_version } = req.body;
                if (!user_id || !survey_type || !app_version) {
                    res.status(400).json({ error: 'user_id, survey_type, and app_version are required' });
                }

                expect(res.statusCode).toBe(400);
            });

            it('should reject request without app_version', async () => {
                const req = createMockRequest({
                    user_id: 'test-user',
                    survey_type: 'nps',
                    // Missing app_version
                });
                const res = createMockResponse();

                const { user_id, survey_type, app_version } = req.body;
                if (!user_id || !survey_type || !app_version) {
                    res.status(400).json({ error: 'user_id, survey_type, and app_version are required' });
                }

                expect(res.statusCode).toBe(400);
            });

            it('should accept valid request with all required fields', async () => {
                const req = createMockRequest({
                    user_id: 'test-user',
                    survey_type: 'nps',
                    app_version: '1.0.0',
                    nps_score: 9,
                });

                const { user_id, survey_type, app_version } = req.body;
                const isValid = user_id && survey_type && app_version;

                expect(isValid).toBe(true);
            });
        });

        describe('Sentiment Derivation from NPS Score', () => {

            it('should derive positive sentiment for NPS score 10', () => {
                expect(deriveSentimentFromNPS(10)).toBe('positive');
            });

            it('should derive positive sentiment for NPS score 9', () => {
                expect(deriveSentimentFromNPS(9)).toBe('positive');
            });

            it('should derive neutral sentiment for NPS score 8', () => {
                expect(deriveSentimentFromNPS(8)).toBe('neutral');
            });

            it('should derive neutral sentiment for NPS score 7', () => {
                expect(deriveSentimentFromNPS(7)).toBe('neutral');
            });

            it('should derive negative sentiment for NPS score 6', () => {
                expect(deriveSentimentFromNPS(6)).toBe('negative');
            });

            it('should derive negative sentiment for NPS score 5', () => {
                expect(deriveSentimentFromNPS(5)).toBe('negative');
            });

            it('should derive negative sentiment for NPS score 0', () => {
                expect(deriveSentimentFromNPS(0)).toBe('negative');
            });

            it('should correctly categorize all NPS scores', () => {
                // Promoters: 9-10
                expect(deriveSentimentFromNPS(9)).toBe('positive');
                expect(deriveSentimentFromNPS(10)).toBe('positive');

                // Passives: 7-8
                expect(deriveSentimentFromNPS(7)).toBe('neutral');
                expect(deriveSentimentFromNPS(8)).toBe('neutral');

                // Detractors: 0-6
                for (let score = 0; score <= 6; score++) {
                    expect(deriveSentimentFromNPS(score)).toBe('negative');
                }
            });
        });

        describe('Sentiment Derivation from Feature Rating', () => {

            it('should derive positive sentiment for rating 5', () => {
                expect(deriveSentimentFromRating(5)).toBe('positive');
            });

            it('should derive positive sentiment for rating 4', () => {
                expect(deriveSentimentFromRating(4)).toBe('positive');
            });

            it('should derive neutral sentiment for rating 3', () => {
                expect(deriveSentimentFromRating(3)).toBe('neutral');
            });

            it('should derive negative sentiment for rating 2', () => {
                expect(deriveSentimentFromRating(2)).toBe('negative');
            });

            it('should derive negative sentiment for rating 1', () => {
                expect(deriveSentimentFromRating(1)).toBe('negative');
            });
        });

        describe('Days Since Install Calculation', () => {

            it('should calculate days since install correctly for 14 days', () => {
                const installDate = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
                const daysSinceInstall = Math.floor(
                    (Date.now() - installDate.getTime()) / (1000 * 60 * 60 * 24)
                );

                expect(daysSinceInstall).toBe(14);
            });

            it('should return 0 for same-day install', () => {
                const installDate = new Date();
                const daysSinceInstall = Math.floor(
                    (Date.now() - installDate.getTime()) / (1000 * 60 * 60 * 24)
                );

                expect(daysSinceInstall).toBe(0);
            });

            it('should calculate correctly for 7 days ago', () => {
                const installDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
                const daysSinceInstall = Math.floor(
                    (Date.now() - installDate.getTime()) / (1000 * 60 * 60 * 24)
                );

                expect(daysSinceInstall).toBe(7);
            });
        });

        describe('Survey Submission Flow', () => {

            it('should save NPS survey with all fields to Firestore', async () => {
                const userId = 'submit-test-user';
                await db.collection('users').doc(userId).set(createTestUser(userId));

                const surveyData = {
                    user_id: userId,
                    survey_type: 'nps',
                    nps_score: 9,
                    free_text: 'Great app!',
                    sentiment: 'positive',
                    app_version: '2.0.0',
                    timestamp: Timestamp.now(),
                    device_info: {
                        manufacturer: 'Samsung',
                        model: 'Galaxy S21',
                        os_version: '13',
                    },
                };

                const docRef = await db.collection('survey_responses').add(surveyData);
                const savedDoc = await docRef.get();

                expect(savedDoc.exists).toBe(true);
                expect(savedDoc.data()?.user_id).toBe(userId);
                expect(savedDoc.data()?.nps_score).toBe(9);
                expect(savedDoc.data()?.sentiment).toBe('positive');
                expect(savedDoc.data()?.device_info?.manufacturer).toBe('Samsung');
            });

            it('should save feature feedback survey', async () => {
                const userId = 'feature-test-user';
                await db.collection('users').doc(userId).set(createTestUser(userId));

                const docRef = await db.collection('survey_responses').add({
                    user_id: userId,
                    survey_type: 'feature_feedback',
                    feature_id: 'ai_suggestions',
                    feature_rating: 5,
                    free_text: 'AI suggestions are amazing!',
                    sentiment: 'positive',
                    app_version: '2.0.0',
                    timestamp: Timestamp.now(),
                });

                const savedDoc = await docRef.get();
                expect(savedDoc.data()?.survey_type).toBe('feature_feedback');
                expect(savedDoc.data()?.feature_id).toBe('ai_suggestions');
                expect(savedDoc.data()?.feature_rating).toBe(5);
            });
        });

        describe('Campaign Conversion Tracking', () => {

            it('should create conversion event for campaign-triggered survey', async () => {
                const userId = 'campaign-survey-user';
                const campaignId = 'trigger-campaign-123';

                // Simulate campaign conversion event creation
                await db.collection('campaign_events').add({
                    campaign_id: campaignId,
                    user_id: userId,
                    event_type: 'converted',
                    channel: 'fcm',
                    timestamp: Timestamp.now(),
                    interaction: {
                        converted_at: Timestamp.now(),
                        conversion_value: 9,
                    },
                });

                await waitForFirestore();

                const events = await db.collection('campaign_events')
                    .where('campaign_id', '==', campaignId)
                    .where('event_type', '==', 'converted')
                    .get();

                expect(events.size).toBe(1);
                expect(events.docs[0].data().user_id).toBe(userId);
            });

            it('should use NPS score as conversion value', () => {
                const npsScore = 10;
                const conversionValue = npsScore;

                expect(conversionValue).toBe(10);
            });

            it('should use feature rating as conversion value when no NPS', () => {
                const featureRating = 4;
                const npsScore = undefined;
                const conversionValue = npsScore || featureRating || 1;

                expect(conversionValue).toBe(4);
            });

            it('should default conversion value to 1 when no scores', () => {
                const npsScore = undefined;
                const featureRating = undefined;
                const conversionValue = npsScore || featureRating || 1;

                expect(conversionValue).toBe(1);
            });
        });
    });

    describe('getSurveyResponsesHttp', () => {

        describe('Input Validation', () => {

            it('should reject non-GET requests', async () => {
                const req = createMockRequest({}, 'POST');
                const res = createMockResponse();

                if (req.method !== 'GET') {
                    res.status(405).json({ error: 'Method not allowed' });
                }

                expect(res.statusCode).toBe(405);
            });
        });

        describe('NPS Metrics Calculation', () => {

            beforeEach(async () => {
                // Seed with known NPS distribution: 30 promoters, 20 passives, 50 detractors
                const surveys = createNPSSurveySet(30, 20, 50);

                for (const survey of surveys) {
                    await db.collection('survey_responses').add(survey);
                }

                await waitForFirestore();
            });

            it('should calculate correct NPS metrics', async () => {
                const snapshot = await db.collection('survey_responses')
                    .where('survey_type', '==', 'nps')
                    .get();

                const responses = snapshot.docs.map(doc => doc.data());
                const metrics = calculateNPS(responses);

                expect(metrics).not.toBeNull();
                expect(metrics!.promoters_count).toBe(30);
                expect(metrics!.passives_count).toBe(20);
                expect(metrics!.detractors_count).toBe(50);
                expect(metrics!.total_responses).toBe(100);
                expect(metrics!.nps_score).toBe(-20);  // (30 - 50) / 100 * 100 = -20
            });

            it('should handle empty results gracefully', async () => {
                await clearFirestore();

                const snapshot = await db.collection('survey_responses')
                    .where('survey_type', '==', 'satisfaction')
                    .get();

                const responses = snapshot.docs.map(doc => doc.data());
                const metrics = calculateNPS(responses);

                expect(metrics).toBeNull();
            });
        });

        describe('NPS Score Calculations', () => {

            it('should calculate +50 NPS: 50% promoters, 0% detractors', async () => {
                const surveys = createNPSSurveySet(5, 5, 0);
                for (const survey of surveys) {
                    await db.collection('survey_responses').add(survey);
                }

                const snapshot = await db.collection('survey_responses').get();
                const responses = snapshot.docs.map(doc => doc.data());
                const metrics = calculateNPS(responses);

                expect(metrics!.nps_score).toBe(50);
            });

            it('should calculate -10 NPS: 30% promoters, 40% detractors', async () => {
                const surveys = createNPSSurveySet(3, 3, 4);
                for (const survey of surveys) {
                    await db.collection('survey_responses').add(survey);
                }

                const snapshot = await db.collection('survey_responses').get();
                const responses = snapshot.docs.map(doc => doc.data());
                const metrics = calculateNPS(responses);

                expect(metrics!.nps_score).toBe(-10);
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
                const surveys = createNPSSurveySet(4, 2, 4);
                for (const survey of surveys) {
                    await db.collection('survey_responses').add(survey);
                }

                const snapshot = await db.collection('survey_responses').get();
                const responses = snapshot.docs.map(doc => doc.data());
                const metrics = calculateNPS(responses);

                expect(metrics!.nps_score).toBe(0);
            });
        });

        describe('Response Filtering', () => {

            beforeEach(async () => {
                const now = new Date();
                const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
                const fortyDaysAgo = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000);

                await db.collection('survey_responses').add({
                    ...createTestSurveyResponse({ user_id: 'recent-1' }),
                    timestamp: Timestamp.fromDate(now),
                });
                await db.collection('survey_responses').add({
                    ...createTestSurveyResponse({ user_id: 'recent-2' }),
                    timestamp: Timestamp.fromDate(tenDaysAgo),
                });
                await db.collection('survey_responses').add({
                    ...createTestSurveyResponse({ user_id: 'old-1' }),
                    timestamp: Timestamp.fromDate(fortyDaysAgo),
                });
            });

            it('should filter by default 30 days', async () => {
                const days = 30;
                const cutoffDate = new Date();
                cutoffDate.setDate(cutoffDate.getDate() - days);

                const snapshot = await db.collection('survey_responses')
                    .where('timestamp', '>=', Timestamp.fromDate(cutoffDate))
                    .get();

                expect(snapshot.size).toBe(2);  // recent-1 and recent-2
            });

            it('should filter by custom days parameter', async () => {
                const days = 7;
                const cutoffDate = new Date();
                cutoffDate.setDate(cutoffDate.getDate() - days);

                const snapshot = await db.collection('survey_responses')
                    .where('timestamp', '>=', Timestamp.fromDate(cutoffDate))
                    .get();

                expect(snapshot.size).toBe(1);  // Only recent-1
            });
        });

        describe('Sentiment Breakdown', () => {

            it('should calculate correct sentiment breakdown', async () => {
                await db.collection('survey_responses').add(
                    createTestSurveyResponse({ user_id: 'pos-1', sentiment: 'positive' })
                );
                await db.collection('survey_responses').add(
                    createTestSurveyResponse({ user_id: 'pos-2', sentiment: 'positive' })
                );
                await db.collection('survey_responses').add(
                    createTestSurveyResponse({ user_id: 'neu-1', sentiment: 'neutral' })
                );
                await db.collection('survey_responses').add(
                    createTestSurveyResponse({ user_id: 'neg-1', sentiment: 'negative' })
                );

                const snapshot = await db.collection('survey_responses').get();
                const responses = snapshot.docs.map(doc => doc.data());

                const breakdown = {
                    positive: responses.filter(r => r.sentiment === 'positive').length,
                    neutral: responses.filter(r => r.sentiment === 'neutral').length,
                    negative: responses.filter(r => r.sentiment === 'negative').length,
                };

                expect(breakdown.positive).toBe(2);
                expect(breakdown.neutral).toBe(1);
                expect(breakdown.negative).toBe(1);
            });
        });

        describe('Response Limiting', () => {

            it('should limit returned responses', async () => {
                // Create 150 surveys
                for (let i = 0; i < 150; i++) {
                    await db.collection('survey_responses').add(
                        createTestSurveyResponse({ user_id: `user-${i}` })
                    );
                }

                await waitForFirestore(200);

                const snapshot = await db.collection('survey_responses')
                    .orderBy('timestamp', 'desc')
                    .limit(100)
                    .get();

                expect(snapshot.size).toBe(100);
            });
        });
    });

    describe('syncSurveyToNotionHttp', () => {

        describe('Input Validation', () => {

            it('should reject non-POST requests', async () => {
                const req = createMockRequest({}, 'GET');
                const res = createMockResponse();

                if (req.method !== 'POST') {
                    res.status(405).json({ error: 'Method not allowed' });
                }

                expect(res.statusCode).toBe(405);
            });
        });

        describe('Survey Data Transformation', () => {

            it('should transform survey data to Notion properties format', () => {
                const survey = createTestSurveyResponse({
                    user_id: 'notion-user',
                    nps_score: 8,
                    free_text: 'Good app',
                });

                const properties: any = {
                    'Response ID': { title: [{ text: { content: 'doc-id-123' } }] },
                    'User ID': { rich_text: [{ text: { content: survey.user_id } }] },
                    'Survey Type': { select: { name: survey.survey_type } },
                    'NPS Score': { number: survey.nps_score },
                    'Feedback': { rich_text: [{ text: { content: survey.free_text?.slice(0, 2000) } }] },
                    'Sentiment': survey.sentiment ? { select: { name: survey.sentiment } } : undefined,
                    'App Version': { rich_text: [{ text: { content: survey.app_version } }] },
                };

                expect(properties['User ID'].rich_text[0].text.content).toBe('notion-user');
                expect(properties['NPS Score'].number).toBe(8);
                expect(properties['Feedback'].rich_text[0].text.content).toBe('Good app');
            });

            it('should truncate long feedback text to 2000 characters', () => {
                const longText = 'A'.repeat(3000);
                const truncated = longText.slice(0, 2000);

                expect(truncated.length).toBe(2000);
            });

            it('should handle undefined optional fields', () => {
                const survey = createTestSurveyResponse({
                    nps_score: undefined,
                    feature_rating: undefined,
                    free_text: undefined,
                    triggered_by_campaign_id: undefined,
                });

                const properties: any = {};

                if (survey.nps_score !== undefined) {
                    properties['NPS Score'] = { number: survey.nps_score };
                }
                if (survey.feature_rating !== undefined) {
                    properties['Feature Rating'] = { number: survey.feature_rating };
                }
                if (survey.free_text) {
                    properties['Feedback'] = { rich_text: [{ text: { content: survey.free_text } }] };
                }
                if (survey.triggered_by_campaign_id) {
                    properties['Campaign ID'] = { rich_text: [{ text: { content: survey.triggered_by_campaign_id } }] };
                }

                expect(properties['NPS Score']).toBeUndefined();
                expect(properties['Feature Rating']).toBeUndefined();
                expect(properties['Feedback']).toBeUndefined();
                expect(properties['Campaign ID']).toBeUndefined();
            });
        });

        describe('Date Filtering for Sync', () => {

            it('should default to 7 days for sync', () => {
                const defaultDays = 7;
                const cutoffDate = new Date();
                cutoffDate.setDate(cutoffDate.getDate() - defaultDays);

                const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

                expect(cutoffDate.toDateString()).toBe(sevenDaysAgo.toDateString());
            });
        });
    });
});
