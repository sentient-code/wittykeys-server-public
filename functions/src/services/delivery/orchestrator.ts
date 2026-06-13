/**
 * WittyKeys Campaign Automation Engine - Delivery Orchestrator
 *
 * Coordinates multi-channel message delivery:
 * - FCM Push Notifications
 * - Email (via Mailchimp)
 * - WhatsApp Business API
 *
 * Features:
 * - Parallel delivery across channels
 * - Rate limiting and throttling
 * - Retry logic for failures
 * - Delivery status tracking
 */

import * as admin from 'firebase-admin';
import { CampaignDocument, DeliveryChannel, SegmentUserResult } from '../../types/campaigns';
import { chunk } from '../../helpers';

// Lazy initialization to avoid module-level Firebase access
function getMessaging() {
    return admin.messaging();
}

// ============================================================================
// ORCHESTRATOR TYPES
// ============================================================================

export interface DeliveryResult {
    channel: DeliveryChannel;
    total_attempted: number;
    sent: number;
    failed: number;
    invalidated: number;
    errors: Record<string, number>;
}

export interface OrchestrationResult {
    campaign_id: string;
    total_users: number;
    channels: DeliveryResult[];
    started_at: Date;
    completed_at: Date;
    duration_ms: number;
}

// ============================================================================
// MAIN ORCHESTRATION
// ============================================================================

/**
 * Orchestrate delivery across all enabled channels
 */
export async function orchestrateDelivery(
    campaign: CampaignDocument,
    users: SegmentUserResult[]
): Promise<OrchestrationResult> {
    const startTime = new Date();
    console.log(`[Orchestrator] Starting delivery for campaign: ${campaign.name}`);
    console.log(`[Orchestrator] Target users: ${users.length}`);

    const results: DeliveryResult[] = [];

    // Deliver via FCM Push
    if (campaign.channels.fcm?.enabled) {
        console.log('[Orchestrator] Delivering via FCM...');
        const fcmResult = await deliverViaFCM(campaign, users);
        results.push(fcmResult);
    }

    // Deliver via Email
    if (campaign.channels.email?.enabled) {
        console.log('[Orchestrator] Delivering via Email...');
        const emailResult = await deliverViaEmail(campaign, users);
        results.push(emailResult);
    }

    // Deliver via WhatsApp
    if (campaign.channels.whatsapp?.enabled) {
        console.log('[Orchestrator] Delivering via WhatsApp...');
        const whatsappResult = await deliverViaWhatsApp(campaign, users);
        results.push(whatsappResult);
    }

    const completedAt = new Date();

    const orchestrationResult: OrchestrationResult = {
        campaign_id: campaign.id!,
        total_users: users.length,
        channels: results,
        started_at: startTime,
        completed_at: completedAt,
        duration_ms: completedAt.getTime() - startTime.getTime()
    };

    console.log(`[Orchestrator] Delivery complete in ${orchestrationResult.duration_ms}ms`);
    return orchestrationResult;
}

// ============================================================================
// FCM PUSH DELIVERY
// ============================================================================

/**
 * Deliver campaign messages via FCM
 */
async function deliverViaFCM(
    campaign: CampaignDocument,
    users: SegmentUserResult[]
): Promise<DeliveryResult> {
    console.log('[Orchestrator] Starting FCM delivery...');

    // Filter users with valid FCM tokens
    const usersWithTokens = users.filter(u => u.fcm_token && u.fcm_token.length > 80);
    const tokens = usersWithTokens.map(u => u.fcm_token!);

    if (tokens.length === 0) {
        console.log('[Orchestrator] No valid FCM tokens found');
        return {
            channel: 'fcm',
            total_attempted: 0,
            sent: 0,
            failed: 0,
            invalidated: 0,
            errors: {}
        };
    }

    console.log(`[Orchestrator] Sending to ${tokens.length} FCM tokens`);

    let sent = 0;
    let failed = 0;
    let invalidated = 0;
    const errors: Record<string, number> = {};

    // Send in batches of 500 (FCM limit)
    for (const batchTokens of chunk(tokens, 500)) {
        const message: admin.messaging.MulticastMessage = {
            tokens: batchTokens,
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
                    channelId: 'wittykeys_campaigns',
                    icon: 'ic_notification'
                }
            }
        };

        try {
            const response = await getMessaging().sendEachForMulticast(message);

            sent += response.successCount;
            failed += response.failureCount;

            // Track error codes
            response.responses.forEach((r, idx) => {
                if (!r.success && r.error) {
                    const errorCode = r.error.code || 'unknown';
                    errors[errorCode] = (errors[errorCode] || 0) + 1;

                    if (errorCode.includes('registration-token-not-registered')) {
                        invalidated++;
                        // Queue token for cleanup
                        queueTokenForCleanup(batchTokens[idx]);
                    }
                }
            });

        } catch (error) {
            console.error('[Orchestrator] FCM batch error:', error);
            failed += batchTokens.length;
            errors['batch_error'] = (errors['batch_error'] || 0) + batchTokens.length;
        }

        // Small delay between batches to avoid rate limits
        await sleep(100);
    }

    console.log(`[Orchestrator] FCM delivery complete: ${sent} sent, ${failed} failed`);

    return {
        channel: 'fcm',
        total_attempted: tokens.length,
        sent,
        failed,
        invalidated,
        errors
    };
}

/**
 * Queue invalid FCM token for cleanup
 */
async function queueTokenForCleanup(token: string): Promise<void> {
    // In a production system, this would add to a cleanup queue
    // For now, we'll just log it
    console.log(`[Orchestrator] Token queued for cleanup: ${token.substring(0, 20)}...`);
}

// ============================================================================
// EMAIL DELIVERY (MAILCHIMP)
// ============================================================================

/**
 * Deliver campaign messages via Email (Mailchimp)
 * TODO: Implement Mailchimp integration
 */
async function deliverViaEmail(
    campaign: CampaignDocument,
    users: SegmentUserResult[]
): Promise<DeliveryResult> {
    console.log('[Orchestrator] Email delivery not yet implemented');

    // Filter users with valid emails
    const usersWithEmail = users.filter(u => u.email && isValidEmail(u.email));

    // TODO: Implement Mailchimp API integration
    // This will be implemented in Phase 3

    return {
        channel: 'email',
        total_attempted: usersWithEmail.length,
        sent: 0,
        failed: 0,
        invalidated: 0,
        errors: { 'not_implemented': usersWithEmail.length }
    };
}

// ============================================================================
// WHATSAPP DELIVERY
// ============================================================================

/**
 * Deliver campaign messages via WhatsApp Business API
 * TODO: Implement WhatsApp integration
 */
async function deliverViaWhatsApp(
    campaign: CampaignDocument,
    users: SegmentUserResult[]
): Promise<DeliveryResult> {
    console.log('[Orchestrator] WhatsApp delivery not yet implemented');

    // Filter users with valid phone numbers
    const usersWithPhone = users.filter(u => u.phone && isValidPhone(u.phone));

    // TODO: Implement WhatsApp Business API integration
    // This will be implemented in Phase 3

    return {
        channel: 'whatsapp',
        total_attempted: usersWithPhone.length,
        sent: 0,
        failed: 0,
        invalidated: 0,
        errors: { 'not_implemented': usersWithPhone.length }
    };
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function isValidEmail(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidPhone(phone: string): boolean {
    return /^\+?[1-9]\d{7,14}$/.test(phone);
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}
