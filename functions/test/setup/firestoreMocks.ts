/**
 * Test data factories for creating consistent test fixtures
 */

import { Timestamp } from 'firebase-admin/firestore';
import {
    CampaignDocument,
    CampaignStatus,
    CampaignType,
    SegmentDocument,
    SurveyResponseDocument,
    CampaignEventDocument,
    CampaignEventType,
    CreateCampaignInput,
} from '../../src/types/campaigns';

// ============================================================================
// CAMPAIGN FACTORIES
// ============================================================================

export function createTestCampaign(overrides: Partial<CampaignDocument> = {}): Omit<CampaignDocument, 'id'> {
    return {
        name: 'Test Campaign',
        type: 'marketing' as CampaignType,
        status: 'draft' as CampaignStatus,
        created_at: Timestamp.now(),
        created_by: 'test-admin',
        audience: {
            segment_ids: ['segment-1'],
            total_size: 100,
        },
        content: {
            title: 'Test Notification Title',
            body: 'Test notification body content',
            cta_text: 'Learn More',
            cta_deep_link: 'wittykeys://feature/test',
        },
        channels: {
            fcm: { enabled: true },
        },
        scheduling: {
            send_immediately: true,
        },
        ...overrides,
    };
}

export function createTestCampaignInput(overrides: Partial<CreateCampaignInput> = {}): CreateCampaignInput {
    return {
        name: 'Integration Test Campaign',
        type: 'retention' as CampaignType,
        segment_ids: ['segment-test-1'],
        content: {
            title: 'Come back to WittyKeys!',
            body: 'We miss you! Check out our new features.',
            cta_text: 'Open App',
            cta_deep_link: 'wittykeys://home',
        },
        channels: {
            fcm: { enabled: true },
        },
        scheduling: {
            send_immediately: true,
        },
        ...overrides,
    };
}

// ============================================================================
// SEGMENT FACTORIES
// ============================================================================

export function createTestSegment(overrides: Partial<SegmentDocument> = {}): Omit<SegmentDocument, 'id'> {
    return {
        name: 'Test Segment',
        type: 'retention',
        description: 'Test segment for integration tests',
        definition: {
            criteria: [
                { field: 'activation_score', operator: '>=', value: 50 }
            ],
            recency_filter: {
                last_active_within_days: 30,
            }
        },
        stats: {
            total_users: 100,
            percentage_of_total: 10,
            last_computed_at: Timestamp.now(),
        },
        created_at: Timestamp.now(),
        updated_at: Timestamp.now(),
        is_active: true,
        ...overrides,
    };
}

// ============================================================================
// USER FACTORIES
// ============================================================================

export function createTestUser(userId: string, overrides: Record<string, any> = {}) {
    return {
        name: `Test User ${userId}`,
        obfuscatedAccountId: `obfuscated-${userId}`,
        fcmToken: `fake-fcm-token-${userId}-${'x'.repeat(80)}`,  // FCM tokens are 80+ chars
        tutorial_completed: true,
        activation_score: 75,
        ai_feature_use_count: 10,
        createdAt: Timestamp.fromDate(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)), // 7 days ago
        last_active: Timestamp.now(),
        subscription_status: 'ACTIVE',
        ...overrides,
    };
}

export function createTestUsers(count: number): Array<{ id: string; data: ReturnType<typeof createTestUser> }> {
    return Array.from({ length: count }, (_, i) => ({
        id: `user-${i + 1}`,
        data: createTestUser(`${i + 1}`),
    }));
}

// ============================================================================
// SURVEY FACTORIES
// ============================================================================

export function createTestSurveyResponse(overrides: Partial<SurveyResponseDocument> = {}): Omit<SurveyResponseDocument, 'id'> {
    return {
        user_id: 'test-user-1',
        survey_type: 'nps',
        nps_score: 8,
        sentiment: 'neutral',
        app_version: '1.0.0',
        timestamp: Timestamp.now(),
        days_since_install: 14,
        total_ai_uses: 25,
        subscription_status: 'ACTIVE',
        ...overrides,
    };
}

/**
 * Create NPS survey responses with specific score distribution
 * Returns arrays for promoters (9-10), passives (7-8), detractors (0-6)
 */
export function createNPSSurveySet(promoterCount: number, passiveCount: number, detractorCount: number) {
    const surveys: Omit<SurveyResponseDocument, 'id'>[] = [];

    // Promoters (9-10)
    for (let i = 0; i < promoterCount; i++) {
        surveys.push(createTestSurveyResponse({
            user_id: `promoter-${i}`,
            nps_score: 9 + (i % 2),  // Alternates between 9 and 10
            sentiment: 'positive',
        }));
    }

    // Passives (7-8)
    for (let i = 0; i < passiveCount; i++) {
        surveys.push(createTestSurveyResponse({
            user_id: `passive-${i}`,
            nps_score: 7 + (i % 2),  // Alternates between 7 and 8
            sentiment: 'neutral',
        }));
    }

    // Detractors (0-6)
    for (let i = 0; i < detractorCount; i++) {
        surveys.push(createTestSurveyResponse({
            user_id: `detractor-${i}`,
            nps_score: i % 7,  // 0-6
            sentiment: 'negative',
        }));
    }

    return surveys;
}

// ============================================================================
// CAMPAIGN EVENT FACTORIES
// ============================================================================

export function createTestCampaignEvent(
    campaignId: string,
    userId: string,
    eventType: CampaignEventType,
    overrides: Partial<CampaignEventDocument> = {}
): Omit<CampaignEventDocument, 'id'> {
    return {
        campaign_id: campaignId,
        user_id: userId,
        event_type: eventType,
        channel: 'fcm',
        timestamp: Timestamp.now(),
        delivery: {
            status: eventType === 'sent' ? 'pending' : 'delivered',
        },
        ...overrides,
    };
}
