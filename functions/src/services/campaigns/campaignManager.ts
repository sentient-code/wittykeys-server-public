/**
 * WittyKeys Campaign Automation Engine - Campaign Manager
 *
 * Handles campaign CRUD operations:
 * - Create campaigns
 * - Approve campaigns
 * - Execute campaigns (orchestrates delivery)
 */

import * as admin from 'firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import {
    CampaignDocument,
    CampaignStatus,
    CreateCampaignInput,
    CreateCampaignOutput,
    ExecuteCampaignInput,
    ExecuteCampaignOutput,
    CampaignEventDocument
} from '../../types/campaigns';
import { getMultiSegmentUsers } from '../segmentation/segmentEngine';
import { chunk } from '../../helpers';

// Lazy initialization to avoid module-level Firebase access
function getDb(): FirebaseFirestore.Firestore {
    return admin.firestore();
}
function getMessaging() {
    return admin.messaging();
}

// ============================================================================
// CAMPAIGN CREATION
// ============================================================================

/**
 * Create a new campaign
 */
export async function createCampaign(input: CreateCampaignInput, createdBy: string): Promise<CreateCampaignOutput> {
    console.log('[CampaignManager] Creating campaign:', input.name);

    // Validate segments exist
    for (const segmentId of input.segment_ids) {
        const segmentDoc = await getDb().collection('campaign_segments').doc(segmentId).get();
        if (!segmentDoc.exists) {
            throw new Error(`Segment not found: ${segmentId}`);
        }
    }

    // Calculate audience size
    const audienceUsers = await getMultiSegmentUsers(input.segment_ids);
    const audienceSize = audienceUsers.length;

    // Build campaign document
    const now = Timestamp.now();
    const campaign: Omit<CampaignDocument, 'id'> = {
        name: input.name,
        type: input.type,
        status: 'draft',
        created_at: now,
        created_by: createdBy,

        audience: {
            segment_ids: input.segment_ids,
            total_size: audienceSize,
        },

        content: {
            title: input.content.title,
            body: input.content.body,
            cta_text: input.content.cta_text,
            cta_deep_link: input.content.cta_deep_link,
        },

        channels: {
            fcm: input.channels.fcm ? { enabled: input.channels.fcm.enabled } : undefined,
            email: input.channels.email ? {
                enabled: input.channels.email.enabled,
                subject: input.channels.email.subject
            } : undefined,
            whatsapp: input.channels.whatsapp ? {
                enabled: input.channels.whatsapp.enabled,
                template_id: input.channels.whatsapp.template_id
            } : undefined,
        },

        scheduling: {
            send_immediately: input.scheduling?.send_immediately ?? false,
            scheduled_send_time: input.scheduling?.scheduled_send_time
                ? Timestamp.fromDate(new Date(input.scheduling.scheduled_send_time))
                : undefined,
        }
    };

    // Save to Firestore
    const docRef = await getDb().collection('campaigns').add(campaign);

    console.log(`[CampaignManager] Campaign created: ${docRef.id}, audience: ${audienceSize}`);

    return {
        campaign_id: docRef.id,
        status: 'draft',
        audience_size: audienceSize
    };
}

/**
 * Approve a campaign for execution
 */
export async function approveCampaign(campaignId: string, approvedBy: string): Promise<{ status: CampaignStatus }> {
    console.log(`[CampaignManager] Approving campaign: ${campaignId}`);

    const campaignRef = getDb().collection('campaigns').doc(campaignId);
    const campaignDoc = await campaignRef.get();

    if (!campaignDoc.exists) {
        throw new Error(`Campaign not found: ${campaignId}`);
    }

    const campaign = campaignDoc.data() as CampaignDocument;

    if (campaign.status !== 'draft') {
        throw new Error(`Campaign cannot be approved, current status: ${campaign.status}`);
    }

    const newStatus: CampaignStatus = campaign.scheduling.send_immediately ? 'executing' : 'scheduled';

    await campaignRef.update({
        status: newStatus,
        scheduled_at: Timestamp.now()
    });

    // If immediate execution, trigger it
    if (campaign.scheduling.send_immediately) {
        // This would typically be done via Cloud Tasks for reliability
        // For now, we'll execute directly
        console.log(`[CampaignManager] Immediate execution triggered for: ${campaignId}`);
        // executeCampaign will be called separately
    }

    return { status: newStatus };
}

// ============================================================================
// CAMPAIGN EXECUTION
// ============================================================================

/**
 * Execute a campaign - orchestrates delivery across all channels
 */
export async function executeCampaign(input: ExecuteCampaignInput): Promise<ExecuteCampaignOutput> {
    const { campaign_id } = input;
    console.log(`[CampaignManager] Executing campaign: ${campaign_id}`);

    const campaignRef = getDb().collection('campaigns').doc(campaign_id);
    const campaignDoc = await campaignRef.get();

    if (!campaignDoc.exists) {
        throw new Error(`Campaign not found: ${campaign_id}`);
    }

    const campaign = { id: campaignDoc.id, ...campaignDoc.data() } as CampaignDocument;

    if (!['scheduled', 'executing'].includes(campaign.status)) {
        throw new Error(`Campaign cannot be executed, current status: ${campaign.status}`);
    }

    // Update status to executing
    await campaignRef.update({
        status: 'executing',
        executed_at: Timestamp.now()
    });

    // Get target users
    const users = await getMultiSegmentUsers(campaign.audience.segment_ids);
    console.log(`[CampaignManager] Target audience: ${users.length} users`);

    // Execute each channel
    const results: ExecuteCampaignOutput = {
        total_sent: 0,
        channel_results: {}
    };

    // FCM Push Notifications
    if (campaign.channels.fcm?.enabled) {
        const fcmResult = await executeFCMDelivery(campaign, users);
        results.channel_results.fcm = fcmResult;
        results.total_sent += fcmResult.sent;
    }

    // Email (Mailchimp) - TODO: Implement
    if (campaign.channels.email?.enabled) {
        console.log('[CampaignManager] Email delivery not yet implemented');
        results.channel_results.email = { sent: 0, failed: 0 };
    }

    // WhatsApp - TODO: Implement
    if (campaign.channels.whatsapp?.enabled) {
        console.log('[CampaignManager] WhatsApp delivery not yet implemented');
        results.channel_results.whatsapp = { sent: 0, failed: 0 };
    }

    // Update campaign analytics
    await campaignRef.update({
        status: 'completed',
        completed_at: Timestamp.now(),
        'analytics.total_sent': results.total_sent,
        'analytics.total_delivered': results.channel_results.fcm?.sent ?? 0,
        'analytics.last_updated': Timestamp.now()
    });

    console.log(`[CampaignManager] Campaign execution complete: ${results.total_sent} sent`);
    return results;
}

// ============================================================================
// FCM DELIVERY
// ============================================================================

interface FCMDeliveryResult {
    sent: number;
    failed: number;
    invalidated: number;
}

/**
 * Execute FCM delivery for a campaign
 */
async function executeFCMDelivery(
    campaign: CampaignDocument,
    users: { user_id: string; fcm_token?: string; segment_ids: string[] }[]
): Promise<FCMDeliveryResult> {
    console.log(`[CampaignManager] Starting FCM delivery for: ${campaign.name}`);

    // Filter users with valid FCM tokens
    const usersWithTokens = users.filter(u => u.fcm_token && u.fcm_token.length > 80);
    const tokens = usersWithTokens.map(u => u.fcm_token!);

    if (tokens.length === 0) {
        console.log('[CampaignManager] No valid FCM tokens found');
        return { sent: 0, failed: 0, invalidated: 0 };
    }

    console.log(`[CampaignManager] Sending to ${tokens.length} FCM tokens`);

    let sent = 0;
    let failed = 0;
    let invalidated = 0;

    // Send in batches of 500
    for (const batch of chunk(tokens, 500)) {
        const message: admin.messaging.MulticastMessage = {
            tokens: batch,
            notification: {
                title: campaign.content.title,
                body: campaign.content.body
            },
            data: {
                campaign_id: campaign.id || '',
                cta_deep_link: campaign.content.cta_deep_link || '',
                campaign_type: campaign.type
            },
            android: {
                priority: campaign.channels.fcm?.priority === 'high' ? 'high' : 'normal',
                notification: {
                    channelId: 'wittykeys_campaigns'
                }
            }
        };

        try {
            const response = await getMessaging().sendEachForMulticast(message);

            sent += response.successCount;
            failed += response.failureCount;

            // Track invalid tokens
            response.responses.forEach((r, idx) => {
                if (!r.success) {
                    const errorCode = r.error?.code || '';
                    if (errorCode.includes('registration-token-not-registered')) {
                        invalidated++;
                    }
                }
            });

            // Record events for successful sends
            await recordCampaignEvents(campaign.id!, usersWithTokens.slice(0, batch.length), 'sent', 'fcm');

        } catch (error) {
            console.error('[CampaignManager] FCM batch error:', error);
            failed += batch.length;
        }
    }

    console.log(`[CampaignManager] FCM delivery complete: ${sent} sent, ${failed} failed, ${invalidated} invalidated`);

    return { sent, failed, invalidated };
}

// ============================================================================
// EVENT TRACKING
// ============================================================================

/**
 * Record campaign events in Firestore
 */
async function recordCampaignEvents(
    campaignId: string,
    users: { user_id: string; segment_ids: string[] }[],
    eventType: 'sent' | 'delivered' | 'opened' | 'clicked' | 'converted',
    channel: 'fcm' | 'email' | 'whatsapp'
): Promise<void> {
    const batch = getDb().batch();
    const now = Timestamp.now();

    for (const user of users.slice(0, 500)) { // Batch limit
        const eventDoc: Omit<CampaignEventDocument, 'id'> = {
            campaign_id: campaignId,
            user_id: user.user_id,
            segment_id: user.segment_ids[0],
            event_type: eventType,
            channel: channel,
            timestamp: now,
            delivery: {
                status: eventType === 'sent' ? 'pending' : 'delivered'
            }
        };

        const docRef = getDb().collection('campaign_events').doc();
        batch.set(docRef, eventDoc);
    }

    await batch.commit();
}

// ============================================================================
// CAMPAIGN QUERIES
// ============================================================================

/**
 * Get campaigns by status
 */
export async function getCampaignsByStatus(status: CampaignStatus): Promise<CampaignDocument[]> {
    const snapshot = await getDb().collection('campaigns')
        .where('status', '==', status)
        .orderBy('created_at', 'desc')
        .limit(50)
        .get();

    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CampaignDocument));
}

/**
 * Get scheduled campaigns ready for execution
 */
export async function getScheduledCampaignsReadyToExecute(): Promise<CampaignDocument[]> {
    const now = Timestamp.now();

    const snapshot = await getDb().collection('campaigns')
        .where('status', '==', 'scheduled')
        .where('scheduling.scheduled_send_time', '<=', now)
        .get();

    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CampaignDocument));
}
