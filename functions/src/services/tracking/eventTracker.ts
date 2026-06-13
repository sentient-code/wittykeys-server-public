/**
 * WittyKeys Campaign Automation Engine - Event Tracker
 *
 * Tracks all campaign-related events:
 * - Message sent/delivered/bounced
 * - User interactions (opened, clicked, dismissed)
 * - Conversions and revenue attribution
 */

import * as admin from 'firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import {
    CampaignEventDocument,
    CampaignEventType,
    DeliveryChannel
} from '../../types/campaigns';

// Lazy initialization to avoid module-level Firebase access
function getDb(): FirebaseFirestore.Firestore {
    return admin.firestore();
}

// ============================================================================
// EVENT RECORDING
// ============================================================================

/**
 * Record a campaign event
 */
export async function recordEvent(
    event: Omit<CampaignEventDocument, 'id' | 'timestamp'>
): Promise<string> {
    const eventDoc: Omit<CampaignEventDocument, 'id'> = {
        ...event,
        timestamp: Timestamp.now()
    };

    const docRef = await getDb().collection('campaign_events').add(eventDoc);
    console.log(`[EventTracker] Event recorded: ${event.event_type} for campaign ${event.campaign_id}`);

    return docRef.id;
}

/**
 * Record batch of sent events (for efficient tracking after delivery)
 */
export async function recordSentEvents(
    campaignId: string,
    users: { user_id: string; segment_id?: string }[],
    channel: DeliveryChannel
): Promise<number> {
    console.log(`[EventTracker] Recording ${users.length} sent events for campaign ${campaignId}`);

    const now = Timestamp.now();
    let recorded = 0;

    // Batch writes in groups of 500
    for (let i = 0; i < users.length; i += 500) {
        const batch = getDb().batch();
        const batchUsers = users.slice(i, i + 500);

        for (const user of batchUsers) {
            const eventDoc: Omit<CampaignEventDocument, 'id'> = {
                campaign_id: campaignId,
                user_id: user.user_id,
                segment_id: user.segment_id,
                event_type: 'sent',
                channel: channel,
                timestamp: now,
                delivery: {
                    status: 'pending'
                }
            };

            const docRef = getDb().collection('campaign_events').doc();
            batch.set(docRef, eventDoc);
        }

        await batch.commit();
        recorded += batchUsers.length;
    }

    console.log(`[EventTracker] Recorded ${recorded} sent events`);
    return recorded;
}

/**
 * Update event with delivery status
 */
export async function updateDeliveryStatus(
    campaignId: string,
    userId: string,
    channel: DeliveryChannel,
    status: 'delivered' | 'bounced' | 'failed',
    errorCode?: string,
    errorMessage?: string
): Promise<void> {
    // Find the most recent sent event for this user/campaign/channel
    const eventQuery = await getDb().collection('campaign_events')
        .where('campaign_id', '==', campaignId)
        .where('user_id', '==', userId)
        .where('channel', '==', channel)
        .where('event_type', '==', 'sent')
        .orderBy('timestamp', 'desc')
        .limit(1)
        .get();

    if (eventQuery.empty) {
        console.warn(`[EventTracker] No sent event found for user ${userId} in campaign ${campaignId}`);
        return;
    }

    const eventRef = eventQuery.docs[0].ref;
    await eventRef.update({
        'delivery.status': status,
        'delivery.error_code': errorCode || null,
        'delivery.error_message': errorMessage || null
    });

    // If delivered, also record a delivered event
    if (status === 'delivered') {
        await recordEvent({
            campaign_id: campaignId,
            user_id: userId,
            event_type: 'delivered',
            channel: channel,
            delivery: { status: 'delivered' }
        });
    }
}

// ============================================================================
// INTERACTION TRACKING
// ============================================================================

/**
 * Track notification opened
 */
export async function trackOpened(
    campaignId: string,
    userId: string,
    channel: DeliveryChannel
): Promise<void> {
    console.log(`[EventTracker] Tracking open: campaign=${campaignId}, user=${userId}`);

    // Find the sent event to calculate time-to-open
    const sentEventQuery = await getDb().collection('campaign_events')
        .where('campaign_id', '==', campaignId)
        .where('user_id', '==', userId)
        .where('channel', '==', channel)
        .where('event_type', '==', 'sent')
        .orderBy('timestamp', 'desc')
        .limit(1)
        .get();

    let timeToOpenSeconds: number | undefined;
    if (!sentEventQuery.empty) {
        const sentEvent = sentEventQuery.docs[0].data() as CampaignEventDocument;
        const sentTime = sentEvent.timestamp.toDate();
        const openTime = new Date();
        timeToOpenSeconds = Math.floor((openTime.getTime() - sentTime.getTime()) / 1000);
    }

    await recordEvent({
        campaign_id: campaignId,
        user_id: userId,
        event_type: 'opened',
        channel: channel,
        interaction: {
            opened_at: Timestamp.now(),
            time_to_open_seconds: timeToOpenSeconds
        }
    });
}

/**
 * Track CTA clicked
 */
export async function trackClicked(
    campaignId: string,
    userId: string,
    channel: DeliveryChannel,
    clickedLink?: string
): Promise<void> {
    console.log(`[EventTracker] Tracking click: campaign=${campaignId}, user=${userId}`);

    await recordEvent({
        campaign_id: campaignId,
        user_id: userId,
        event_type: 'clicked',
        channel: channel,
        interaction: {
            clicked_at: Timestamp.now(),
            clicked_link: clickedLink
        }
    });
}

/**
 * Track notification dismissed
 */
export async function trackDismissed(
    campaignId: string,
    userId: string,
    channel: DeliveryChannel
): Promise<void> {
    console.log(`[EventTracker] Tracking dismiss: campaign=${campaignId}, user=${userId}`);

    await recordEvent({
        campaign_id: campaignId,
        user_id: userId,
        event_type: 'dismissed',
        channel: channel
    });
}

/**
 * Track conversion
 */
export async function trackConversion(
    campaignId: string,
    userId: string,
    channel: DeliveryChannel,
    conversionValue?: number
): Promise<void> {
    console.log(`[EventTracker] Tracking conversion: campaign=${campaignId}, user=${userId}, value=${conversionValue}`);

    await recordEvent({
        campaign_id: campaignId,
        user_id: userId,
        event_type: 'converted',
        channel: channel,
        interaction: {
            converted_at: Timestamp.now(),
            conversion_value: conversionValue
        }
    });
}

/**
 * Track unsubscribe
 */
export async function trackUnsubscribed(
    campaignId: string,
    userId: string,
    channel: DeliveryChannel
): Promise<void> {
    console.log(`[EventTracker] Tracking unsubscribe: campaign=${campaignId}, user=${userId}`);

    await recordEvent({
        campaign_id: campaignId,
        user_id: userId,
        event_type: 'unsubscribed',
        channel: channel
    });

    // Update user communication preferences
    await updateUserCommunicationPreference(userId, channel, false);
}

/**
 * Track spam report
 */
export async function trackSpamReported(
    campaignId: string,
    userId: string,
    channel: DeliveryChannel
): Promise<void> {
    console.log(`[EventTracker] Tracking spam report: campaign=${campaignId}, user=${userId}`);

    await recordEvent({
        campaign_id: campaignId,
        user_id: userId,
        event_type: 'spam_reported',
        channel: channel
    });

    // Suppress user from future campaigns
    await suppressUser(userId, 'spam_complaint');
}

// ============================================================================
// USER PREFERENCE MANAGEMENT
// ============================================================================

/**
 * Update user's communication preference for a channel
 */
async function updateUserCommunicationPreference(
    userId: string,
    channel: DeliveryChannel,
    enabled: boolean
): Promise<void> {
    const prefRef = getDb().collection('user_communication_preferences').doc(userId);
    const prefDoc = await prefRef.get();

    const channelKey = `channel_preferences.${channel}_enabled`;

    if (prefDoc.exists) {
        await prefRef.update({
            [channelKey]: enabled,
            updated_at: Timestamp.now()
        });
    } else {
        await prefRef.set({
            user_id: userId,
            channel_preferences: {
                fcm_enabled: channel === 'fcm' ? enabled : true,
                email_enabled: channel === 'email' ? enabled : true,
                whatsapp_enabled: channel === 'whatsapp' ? enabled : true
            },
            frequency: {},
            history: {
                total_campaigns_received: 0,
                total_opened: 0,
                total_clicked: 0,
                spam_complaints: 0,
                unsubscribe_count: channel === 'fcm' ? 0 : 1,
                engagement_score: 50
            },
            updated_at: Timestamp.now()
        });
    }
}

/**
 * Suppress a user from future campaigns
 */
async function suppressUser(
    userId: string,
    reason: 'spam_complaint' | 'unsubscribe' | 'hard_bounce' | 'manual'
): Promise<void> {
    const prefRef = getDb().collection('user_communication_preferences').doc(userId);

    await prefRef.set({
        suppression: {
            is_suppressed: true,
            reason: reason,
            suppressed_at: Timestamp.now()
        },
        updated_at: Timestamp.now()
    }, { merge: true });

    console.log(`[EventTracker] User ${userId} suppressed: ${reason}`);
}

// ============================================================================
// EVENT QUERIES
// ============================================================================

/**
 * Get all events for a campaign
 */
export async function getCampaignEvents(
    campaignId: string,
    eventType?: CampaignEventType,
    limit: number = 1000
): Promise<CampaignEventDocument[]> {
    let query = getDb().collection('campaign_events')
        .where('campaign_id', '==', campaignId)
        .orderBy('timestamp', 'desc');

    if (eventType) {
        query = query.where('event_type', '==', eventType);
    }

    const snapshot = await query.limit(limit).get();

    return snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
    } as CampaignEventDocument));
}

/**
 * Get event counts for a campaign
 */
export async function getCampaignEventCounts(
    campaignId: string
): Promise<Record<CampaignEventType, number>> {
    const events = await getCampaignEvents(campaignId);

    const counts: Record<string, number> = {
        sent: 0,
        delivered: 0,
        bounced: 0,
        failed: 0,
        opened: 0,
        clicked: 0,
        dismissed: 0,
        converted: 0,
        unsubscribed: 0,
        spam_reported: 0
    };

    for (const event of events) {
        counts[event.event_type] = (counts[event.event_type] || 0) + 1;
    }

    return counts as Record<CampaignEventType, number>;
}
