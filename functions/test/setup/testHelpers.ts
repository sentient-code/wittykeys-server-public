/**
 * Common test utilities and helper functions
 */

import { db } from './testSetup';
import {
    createTestSegment,
    createTestUser,
} from './firestoreMocks';

/**
 * Seed database with test segment
 */
export async function seedTestSegment(segmentId: string = 'segment-test-1'): Promise<string> {
    const segment = createTestSegment();
    await db.collection('campaign_segments').doc(segmentId).set(segment);
    return segmentId;
}

/**
 * Seed database with test users
 */
export async function seedTestUsers(count: number = 10): Promise<string[]> {
    const batch = db.batch();
    const userIds: string[] = [];

    for (let i = 0; i < count; i++) {
        const userId = `test-user-${i + 1}`;
        const userRef = db.collection('users').doc(userId);
        batch.set(userRef, createTestUser(userId));
        userIds.push(userId);
    }

    await batch.commit();
    return userIds;
}

/**
 * Seed database with complete test data for campaign lifecycle
 */
export async function seedCampaignTestData(): Promise<{
    segmentId: string;
    userIds: string[];
}> {
    const segmentId = await seedTestSegment();
    const userIds = await seedTestUsers(5);

    return { segmentId, userIds };
}

/**
 * Wait for Firestore writes to propagate (for emulator)
 */
export async function waitForFirestore(ms: number = 100): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Get document count in a collection
 */
export async function getCollectionCount(collectionName: string): Promise<number> {
    const snapshot = await db.collection(collectionName).count().get();
    return snapshot.data().count;
}

/**
 * Create mock Express request object for HTTP function tests
 */
export function createMockRequest(body: any = {}, method: string = 'POST', query: any = {}) {
    return {
        method,
        body,
        query,
        headers: {},
        get: (_header: string) => undefined,
    };
}

/**
 * Create mock Express response object for HTTP function tests
 */
export function createMockResponse() {
    const res: any = {
        statusCode: 200,
        data: null,
    };

    res.status = jest.fn().mockImplementation((code: number) => {
        res.statusCode = code;
        return res;
    });

    res.json = jest.fn().mockImplementation((data: any) => {
        res.data = data;
        return res;
    });

    res.send = jest.fn().mockImplementation((data: any) => {
        res.data = data;
        return res;
    });

    return res;
}

/**
 * Assert campaign status in Firestore
 */
export async function assertCampaignStatus(
    campaignId: string,
    expectedStatus: string
): Promise<void> {
    const doc = await db.collection('campaigns').doc(campaignId).get();
    expect(doc.exists).toBe(true);
    expect(doc.data()?.status).toBe(expectedStatus);
}

/**
 * Assert event count for a campaign
 */
export async function assertCampaignEventCount(
    campaignId: string,
    eventType: string,
    expectedCount: number
): Promise<void> {
    const snapshot = await db.collection('campaign_events')
        .where('campaign_id', '==', campaignId)
        .where('event_type', '==', eventType)
        .get();

    expect(snapshot.size).toBe(expectedCount);
}

/**
 * Derive sentiment from NPS score (mirrors logic in submitSurveyHttp)
 */
export function deriveSentimentFromNPS(npsScore: number): 'positive' | 'neutral' | 'negative' {
    if (npsScore >= 9) return 'positive';
    if (npsScore >= 7) return 'neutral';
    return 'negative';
}

/**
 * Derive sentiment from feature rating (mirrors logic in submitSurveyHttp)
 */
export function deriveSentimentFromRating(rating: number): 'positive' | 'neutral' | 'negative' {
    if (rating >= 4) return 'positive';
    if (rating >= 3) return 'neutral';
    return 'negative';
}

/**
 * Calculate NPS score from responses (mirrors logic in getSurveyResponsesHttp)
 */
export function calculateNPS(responses: Array<{ nps_score?: number }>) {
    const npsResponses = responses.filter(r => r.nps_score !== undefined);
    if (npsResponses.length === 0) return null;

    const promoters = npsResponses.filter(r => r.nps_score! >= 9).length;
    const detractors = npsResponses.filter(r => r.nps_score! <= 6).length;
    const passives = npsResponses.length - promoters - detractors;
    const total = npsResponses.length;

    return {
        nps_score: Math.round(((promoters - detractors) / total) * 100),
        promoters_count: promoters,
        passives_count: passives,
        detractors_count: detractors,
        total_responses: total,
        avg_score: npsResponses.reduce((sum, r) => sum + r.nps_score!, 0) / total,
    };
}
