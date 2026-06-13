/**
 * Campaign and User Test Fixtures
 */

import {
    CampaignDocument,
    CampaignStatus,
    CampaignType,
    SegmentUserResult,
    DeliveryChannel,
    CampaignEventDocument,
    CampaignEventType,
} from '../../src/types/campaigns';

export const mockTimestamp = {
    toDate: () => new Date('2026-01-30T12:00:00Z'),
    seconds: 1769954400,
    nanoseconds: 0,
};

/**
 * Creates a mock campaign document
 */
export function createMockCampaign(
    overrides: Partial<CampaignDocument> = {}
): CampaignDocument {
    return {
        id: 'campaign-001',
        name: 'Test Campaign',
        type: 'retention' as CampaignType,
        status: 'scheduled' as CampaignStatus,
        description: 'A test campaign',
        created_at: mockTimestamp as any,
        created_by: 'admin-user',
        audience: {
            segment_ids: ['segment-001'],
            total_size: 100,
        },
        content: {
            title: 'Campaign Title',
            body: 'Campaign body text',
            cta_text: 'Click Here',
            cta_deep_link: 'wittykeys://action',
        },
        channels: {
            fcm: { enabled: true, priority: 'high' },
            email: { enabled: false },
            whatsapp: { enabled: false },
        },
        scheduling: {
            send_immediately: true,
        },
        ...overrides,
    };
}

/**
 * Generates a valid FCM token (80+ alphanumeric chars)
 */
export function generateValidFCMToken(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789:_-';
    let token = '';
    for (let i = 0; i < 152; i++) {
        token += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return token;
}

/**
 * Creates a mock user with all contact info
 */
export function createMockUser(
    index: number,
    overrides: Partial<SegmentUserResult> = {}
): SegmentUserResult {
    return {
        user_id: `user-${String(index).padStart(4, '0')}`,
        segment_ids: ['segment-001'],
        email: `user${index}@example.com`,
        phone: `+1555${String(index).padStart(7, '0')}`,
        fcm_token: generateValidFCMToken(),
        ...overrides,
    };
}

/**
 * Creates multiple mock users
 */
export function createMockUsers(count: number): SegmentUserResult[] {
    return Array.from({ length: count }, (_, i) => createMockUser(i));
}

/**
 * Creates users with invalid FCM tokens
 */
export function createUsersWithInvalidTokens(count: number): SegmentUserResult[] {
    return Array.from({ length: count }, (_, i) => createMockUser(i, {
        fcm_token: `short-token-${i}`, // Less than 80 chars
    }));
}

/**
 * Creates users without FCM tokens
 */
export function createUsersWithoutTokens(count: number): SegmentUserResult[] {
    return Array.from({ length: count }, (_, i) => createMockUser(i, {
        fcm_token: undefined,
    }));
}

/**
 * Creates users with invalid emails
 */
export function createUsersWithInvalidEmails(count: number): SegmentUserResult[] {
    const invalidEmails = ['invalid', 'no@domain', 'spaces here@email.com', '', 'missing.at.sign'];
    return Array.from({ length: count }, (_, i) => createMockUser(i, {
        email: invalidEmails[i % invalidEmails.length],
    }));
}

/**
 * Creates users with invalid phone numbers
 */
export function createUsersWithInvalidPhones(count: number): SegmentUserResult[] {
    const invalidPhones = ['123', '0123456789', 'abc123', '+0123456789', ''];
    return Array.from({ length: count }, (_, i) => createMockUser(i, {
        phone: invalidPhones[i % invalidPhones.length],
    }));
}

/**
 * Creates a mock campaign event
 */
export function createMockEvent(
    overrides: Partial<CampaignEventDocument> = {}
): CampaignEventDocument {
    return {
        id: 'event-001',
        campaign_id: 'campaign-001',
        user_id: 'user-0001',
        event_type: 'sent' as CampaignEventType,
        channel: 'fcm' as DeliveryChannel,
        timestamp: mockTimestamp as any,
        delivery: {
            status: 'pending',
        },
        ...overrides,
    };
}

/**
 * Creates multiple events of specified type
 */
export function createMockEvents(
    count: number,
    eventType: CampaignEventType = 'sent'
): CampaignEventDocument[] {
    return Array.from({ length: count }, (_, i) => createMockEvent({
        id: `event-${String(i).padStart(3, '0')}`,
        user_id: `user-${String(i).padStart(4, '0')}`,
        event_type: eventType,
    }));
}

/**
 * Campaign with all channels enabled
 */
export const campaignAllChannels = createMockCampaign({
    id: 'campaign-all-channels',
    channels: {
        fcm: { enabled: true, priority: 'high' },
        email: { enabled: true },
        whatsapp: { enabled: true },
    },
});

/**
 * Campaign with no channels enabled
 */
export const campaignNoChannels = createMockCampaign({
    id: 'campaign-no-channels',
    channels: {
        fcm: { enabled: false },
        email: { enabled: false },
        whatsapp: { enabled: false },
    },
});
