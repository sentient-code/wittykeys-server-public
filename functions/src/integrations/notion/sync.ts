/**
 * WittyKeys Campaign Automation Engine - Notion Sync Integration
 *
 * Syncs campaign data and analysis to Notion databases:
 * - Campaigns Database: Campaign records with metrics
 * - Segments Database: User segment stats
 * - Analysis Database: AI insights and recommendations
 */

import * as admin from 'firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import {
    CampaignDocument,
    CampaignAnalysisDocument,
    SegmentDocument
} from '../../types/campaigns';

// Lazy initialization to avoid module-level Firebase access
function getDb(): FirebaseFirestore.Firestore {
    return admin.firestore();
}

// Notion API Configuration
const NOTION_API_URL = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

// ============================================================================
// NOTION CLIENT HELPERS
// ============================================================================

interface NotionConfig {
    apiKey: string;
    campaignsDatabaseId: string;
    segmentsDatabaseId: string;
    analysisDatabaseId: string;
}

/**
 * Make a Notion API request
 */
async function notionRequest(
    endpoint: string,
    method: 'GET' | 'POST' | 'PATCH',
    apiKey: string,
    body?: object
): Promise<any> {
    const response = await fetch(`${NOTION_API_URL}${endpoint}`, {
        method,
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Notion-Version': NOTION_VERSION,
            'Content-Type': 'application/json'
        },
        body: body ? JSON.stringify(body) : undefined
    });

    if (!response.ok) {
        const errorText = await response.text();
        console.error(`[NotionSync] API error: ${response.status}`, errorText);
        throw new Error(`Notion API error: ${response.status}`);
    }

    return response.json();
}

// ============================================================================
// CAMPAIGN SYNC
// ============================================================================

/**
 * Sync a campaign to Notion
 */
export async function syncCampaignToNotion(
    campaign: CampaignDocument,
    config: NotionConfig
): Promise<string> {
    console.log(`[NotionSync] Syncing campaign: ${campaign.name}`);

    const analytics = campaign.analytics;

    // Build Notion page properties
    const properties: Record<string, any> = {
        'Campaign Name': {
            title: [{ text: { content: campaign.name } }]
        },
        'Type': {
            select: { name: formatCampaignType(campaign.type) }
        },
        'Status': {
            select: { name: formatStatus(campaign.status) }
        },
        'Send Date': {
            date: campaign.executed_at
                ? { start: campaign.executed_at.toDate().toISOString().split('T')[0] }
                : null
        },
        'Audience Size': {
            number: campaign.audience.total_size
        }
    };

    // Add analytics if available
    if (analytics) {
        properties['Total Sent'] = { number: analytics.total_sent };
        properties['Open Rate'] = { number: analytics.total_sent > 0
            ? Math.round((analytics.total_opened / analytics.total_sent) * 1000) / 10
            : 0 };
        properties['Click Rate'] = { number: analytics.total_sent > 0
            ? Math.round((analytics.total_clicked / analytics.total_sent) * 1000) / 10
            : 0 };
        properties['Conversion Rate'] = { number: analytics.total_sent > 0
            ? Math.round((analytics.total_converted / analytics.total_sent) * 1000) / 10
            : 0 };
        if (analytics.estimated_revenue) {
            properties['Revenue'] = { number: analytics.estimated_revenue };
        }
    }

    // Check if campaign already exists in Notion
    const existingPage = await findNotionPage(
        config.campaignsDatabaseId,
        'Campaign Name',
        campaign.name,
        config.apiKey
    );

    let notionPageId: string;

    if (existingPage) {
        // Update existing page
        await notionRequest(
            `/pages/${existingPage.id}`,
            'PATCH',
            config.apiKey,
            { properties }
        );
        notionPageId = existingPage.id;
        console.log(`[NotionSync] Updated existing campaign page: ${notionPageId}`);
    } else {
        // Create new page
        const result = await notionRequest(
            '/pages',
            'POST',
            config.apiKey,
            {
                parent: { database_id: config.campaignsDatabaseId },
                properties
            }
        );
        notionPageId = result.id;
        console.log(`[NotionSync] Created new campaign page: ${notionPageId}`);
    }

    // Update Firestore with Notion page ID
    if (campaign.id) {
        await getDb().collection('campaigns').doc(campaign.id).update({
            'notion_page_id': notionPageId,
            'notion_synced_at': Timestamp.now()
        });
    }

    return notionPageId;
}

// ============================================================================
// ANALYSIS SYNC
// ============================================================================

/**
 * Sync campaign analysis to Notion
 */
export async function syncAnalysisToNotion(
    analysis: CampaignAnalysisDocument,
    campaign: CampaignDocument,
    config: NotionConfig
): Promise<string> {
    console.log(`[NotionSync] Syncing analysis for campaign: ${campaign.name}`);

    const insights = analysis.ai_insights;

    // Build Notion page properties
    const properties: Record<string, any> = {
        'Analysis Title': {
            title: [{ text: { content: `Analysis: ${campaign.name}` } }]
        },
        'Campaign': {
            rich_text: [{ text: { content: campaign.name } }]
        },
        'Analysis Date': {
            date: { start: analysis.analysis_date.toDate().toISOString().split('T')[0] }
        },
        'Open Rate': {
            number: Math.round(analysis.metrics.open_rate * 1000) / 10
        },
        'Click Rate': {
            number: Math.round(analysis.metrics.click_rate * 1000) / 10
        },
        'Conversion Rate': {
            number: Math.round(analysis.metrics.conversion_rate * 1000) / 10
        }
    };

    // Create page with content blocks
    const children: any[] = [];

    // Add executive summary
    if (insights?.executive_summary) {
        children.push({
            object: 'block',
            type: 'heading_2',
            heading_2: {
                rich_text: [{ type: 'text', text: { content: 'Executive Summary' } }]
            }
        });
        children.push({
            object: 'block',
            type: 'paragraph',
            paragraph: {
                rich_text: [{ type: 'text', text: { content: insights.executive_summary } }]
            }
        });
    }

    // Add key findings
    if (insights?.key_findings && insights.key_findings.length > 0) {
        children.push({
            object: 'block',
            type: 'heading_2',
            heading_2: {
                rich_text: [{ type: 'text', text: { content: 'Key Findings' } }]
            }
        });
        for (const finding of insights.key_findings) {
            children.push({
                object: 'block',
                type: 'bulleted_list_item',
                bulleted_list_item: {
                    rich_text: [{ type: 'text', text: { content: finding } }]
                }
            });
        }
    }

    // Add what worked / didn't work
    if (insights?.what_worked) {
        children.push({
            object: 'block',
            type: 'heading_2',
            heading_2: {
                rich_text: [{ type: 'text', text: { content: 'What Worked' } }]
            }
        });
        children.push({
            object: 'block',
            type: 'paragraph',
            paragraph: {
                rich_text: [{ type: 'text', text: { content: insights.what_worked } }]
            }
        });
    }

    if (insights?.what_didnt_work) {
        children.push({
            object: 'block',
            type: 'heading_2',
            heading_2: {
                rich_text: [{ type: 'text', text: { content: "What Didn't Work" } }]
            }
        });
        children.push({
            object: 'block',
            type: 'paragraph',
            paragraph: {
                rich_text: [{ type: 'text', text: { content: insights.what_didnt_work } }]
            }
        });
    }

    // Add recommendations
    if (insights?.recommendations && insights.recommendations.length > 0) {
        children.push({
            object: 'block',
            type: 'heading_2',
            heading_2: {
                rich_text: [{ type: 'text', text: { content: 'Recommendations' } }]
            }
        });
        for (const rec of insights.recommendations) {
            children.push({
                object: 'block',
                type: 'numbered_list_item',
                numbered_list_item: {
                    rich_text: [{ type: 'text', text: { content: rec } }]
                }
            });
        }
    }

    // Add next campaign hypothesis
    if (insights?.next_campaign_hypothesis) {
        children.push({
            object: 'block',
            type: 'heading_2',
            heading_2: {
                rich_text: [{ type: 'text', text: { content: 'Next Campaign Hypothesis' } }]
            }
        });
        children.push({
            object: 'block',
            type: 'callout',
            callout: {
                rich_text: [{ type: 'text', text: { content: insights.next_campaign_hypothesis } }],
                icon: { emoji: '💡' }
            }
        });
    }

    // Create page in Notion
    const result = await notionRequest(
        '/pages',
        'POST',
        config.apiKey,
        {
            parent: { database_id: config.analysisDatabaseId },
            properties,
            children: children.length > 0 ? children : undefined
        }
    );

    const notionPageId = result.id;
    console.log(`[NotionSync] Created analysis page: ${notionPageId}`);

    // Update Firestore
    if (analysis.id) {
        await getDb().collection('campaign_analysis').doc(analysis.id).update({
            notion_synced_at: Timestamp.now()
        });
    }

    return notionPageId;
}

// ============================================================================
// SEGMENT SYNC
// ============================================================================

/**
 * Sync all segments to Notion
 */
export async function syncAllSegmentsToNotion(
    config: NotionConfig
): Promise<number> {
    console.log('[NotionSync] Syncing all segments to Notion...');

    const segmentsSnapshot = await getDb().collection('campaign_segments')
        .where('is_active', '==', true)
        .get();

    let synced = 0;

    for (const doc of segmentsSnapshot.docs) {
        const segment = { id: doc.id, ...doc.data() } as SegmentDocument;

        try {
            await syncSegmentToNotion(segment, config);
            synced++;
        } catch (error) {
            console.error(`[NotionSync] Failed to sync segment ${segment.name}:`, error);
        }
    }

    console.log(`[NotionSync] Synced ${synced}/${segmentsSnapshot.size} segments`);
    return synced;
}

/**
 * Sync a single segment to Notion
 */
async function syncSegmentToNotion(
    segment: SegmentDocument,
    config: NotionConfig
): Promise<string> {
    const properties: Record<string, any> = {
        'Segment Name': {
            title: [{ text: { content: segment.name } }]
        },
        'Type': {
            select: { name: formatSegmentType(segment.type) }
        },
        'User Count': {
            number: segment.stats.total_users
        },
        'Percentage': {
            number: Math.round(segment.stats.percentage_of_total * 10) / 10
        },
        'Avg Activation Score': {
            number: segment.stats.avg_activation_score || 0
        },
        'Avg AI Usage': {
            number: segment.stats.avg_ai_feature_usage || 0
        }
    };

    // Check if segment exists
    const existingPage = await findNotionPage(
        config.segmentsDatabaseId,
        'Segment Name',
        segment.name,
        config.apiKey
    );

    if (existingPage) {
        await notionRequest(
            `/pages/${existingPage.id}`,
            'PATCH',
            config.apiKey,
            { properties }
        );
        return existingPage.id;
    } else {
        const result = await notionRequest(
            '/pages',
            'POST',
            config.apiKey,
            {
                parent: { database_id: config.segmentsDatabaseId },
                properties
            }
        );
        return result.id;
    }
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Find an existing Notion page by title
 */
async function findNotionPage(
    databaseId: string,
    titleProperty: string,
    title: string,
    apiKey: string
): Promise<{ id: string } | null> {
    try {
        const result = await notionRequest(
            `/databases/${databaseId}/query`,
            'POST',
            apiKey,
            {
                filter: {
                    property: titleProperty,
                    title: { equals: title }
                },
                page_size: 1
            }
        );

        if (result.results && result.results.length > 0) {
            return { id: result.results[0].id };
        }

        return null;
    } catch (error) {
        console.error('[NotionSync] Error finding page:', error);
        return null;
    }
}

function formatCampaignType(type: string): string {
    const types: Record<string, string> = {
        'retention': 'Retention',
        'marketing': 'Marketing',
        'survey': 'Survey',
        'onboarding': 'Onboarding',
        'reactivation': 'Reactivation'
    };
    return types[type] || type;
}

function formatStatus(status: string): string {
    const statuses: Record<string, string> = {
        'draft': 'Draft',
        'scheduled': 'Scheduled',
        'executing': 'Active',
        'completed': 'Completed',
        'paused': 'Paused',
        'cancelled': 'Cancelled'
    };
    return statuses[status] || status;
}

function formatSegmentType(type: string): string {
    const types: Record<string, string> = {
        'activation': 'Activation',
        'retention': 'Retention',
        'monetization': 'Monetization',
        'engagement': 'Engagement'
    };
    return types[type] || type;
}

// ============================================================================
// NOTION → FIREBASE SYNC (Button Triggered)
// ============================================================================

export type NotionSyncAction = 'create' | 'approve' | 'pause' | 'resume' | 'sync' | 'cancel';

export interface NotionSyncResult {
    success: boolean;
    action: NotionSyncAction;
    campaign_id?: string;
    firebase_id?: string;
    message: string;
    error?: string;
}

/**
 * Sync from Notion to Firebase - triggered by Notion button clicks
 *
 * Button URL format: /syncFromNotionHttp?page_id=xxx&action=create
 */
export async function syncFromNotion(
    pageId: string,
    action: NotionSyncAction,
    config: NotionConfig
): Promise<NotionSyncResult> {
    console.log(`[NotionSync] syncFromNotion: page=${pageId}, action=${action}`);

    try {
        // 1. Fetch page data from Notion
        const pageData = await fetchNotionPage(pageId, config.apiKey);

        if (!pageData) {
            return {
                success: false,
                action,
                message: 'Failed to fetch Notion page',
                error: 'Page not found or access denied'
            };
        }

        console.log(`[NotionSync] Fetched page: ${pageData.campaignName}`);

        // 2. Execute action
        let result: NotionSyncResult;

        switch (action) {
            case 'create':
                result = await handleCreateAction(pageData, pageId, config);
                break;
            case 'approve':
                result = await handleApproveAction(pageData, pageId, config);
                break;
            case 'pause':
                result = await handleStatusAction(pageData, 'paused', config);
                break;
            case 'resume':
                result = await handleStatusAction(pageData, 'scheduled', config);
                break;
            case 'cancel':
                result = await handleStatusAction(pageData, 'cancelled', config);
                break;
            case 'sync':
                result = await handleSyncAction(pageData, pageId, config);
                break;
            default:
                result = {
                    success: false,
                    action,
                    message: `Unknown action: ${action}`,
                    error: 'Invalid action'
                };
        }

        return result;

    } catch (error) {
        console.error(`[NotionSync] syncFromNotion error:`, error);
        return {
            success: false,
            action,
            message: 'Sync failed',
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

/**
 * Fetch and parse Notion page properties
 */
interface NotionPageData {
    campaignName: string;
    type: string;
    status: string;
    segments: string[];
    title: string;
    body: string;
    ctaText: string;
    ctaLink: string;
    sendImmediately: boolean;
    scheduledTime: Date | null;
    firebaseId: string | null;
    priority: string;
}

async function fetchNotionPage(pageId: string, apiKey: string): Promise<NotionPageData | null> {
    try {
        const page = await notionRequest(`/pages/${pageId}`, 'GET', apiKey);
        const props = page.properties;

        // Parse properties - handle different Notion property types
        const campaignName = extractTitle(props['Name'] || props['Campaign Name']);
        const type = extractSelect(props['Type']) || 'marketing';
        const status = extractSelect(props['Status']) || 'Draft';
        const segments = extractMultiSelect(props['Segments'] || props['Target Segments']);
        const title = extractRichText(props['Notification Title'] || props['Title']);
        const body = extractRichText(props['Notification Body'] || props['Body'] || props['Message']);
        const ctaText = extractRichText(props['CTA Text'] || props['Button Text']);
        const ctaLink = extractUrl(props['CTA Link'] || props['Deep Link'] || props['Link']);
        const sendImmediately = extractCheckbox(props['Send Immediately']);
        const scheduledTime = extractDate(props['Scheduled Time'] || props['Send Date']);
        const firebaseId = extractRichText(props['Firebase ID'] || props['firebase_id']);
        const priority = extractSelect(props['Priority']) || 'normal';

        return {
            campaignName,
            type: type.toLowerCase().replace(/\s+/g, '_'),
            status: status.toLowerCase(),
            segments,
            title,
            body,
            ctaText,
            ctaLink,
            sendImmediately,
            scheduledTime,
            firebaseId,
            priority
        };
    } catch (error) {
        console.error(`[NotionSync] fetchNotionPage error:`, error);
        return null;
    }
}

// Property extraction helpers
function extractTitle(prop: any): string {
    if (!prop || prop.type !== 'title') return '';
    return prop.title?.[0]?.plain_text || '';
}

function extractRichText(prop: any): string {
    if (!prop || prop.type !== 'rich_text') return '';
    return prop.rich_text?.[0]?.plain_text || '';
}

function extractSelect(prop: any): string {
    if (!prop || prop.type !== 'select') return '';
    return prop.select?.name || '';
}

function extractMultiSelect(prop: any): string[] {
    if (!prop || prop.type !== 'multi_select') return [];
    return prop.multi_select?.map((s: any) => s.name) || [];
}

function extractCheckbox(prop: any): boolean {
    if (!prop || prop.type !== 'checkbox') return false;
    return prop.checkbox || false;
}

function extractDate(prop: any): Date | null {
    if (!prop || prop.type !== 'date' || !prop.date?.start) return null;
    return new Date(prop.date.start);
}

function extractUrl(prop: any): string {
    if (!prop) return '';
    if (prop.type === 'url') return prop.url || '';
    if (prop.type === 'rich_text') return prop.rich_text?.[0]?.plain_text || '';
    return '';
}

/**
 * Handle CREATE action - create new campaign in Firebase
 */
async function handleCreateAction(
    pageData: NotionPageData,
    notionPageId: string,
    config: NotionConfig
): Promise<NotionSyncResult> {
    console.log(`[NotionSync] Creating campaign: ${pageData.campaignName}`);

    // Check if already created
    if (pageData.firebaseId) {
        return {
            success: false,
            action: 'create',
            firebase_id: pageData.firebaseId,
            message: 'Campaign already exists in Firebase',
            error: 'Duplicate campaign'
        };
    }

    // Validate required fields
    if (!pageData.campaignName) {
        return {
            success: false,
            action: 'create',
            message: 'Campaign name is required',
            error: 'Missing campaign name'
        };
    }

    if (!pageData.title || !pageData.body) {
        return {
            success: false,
            action: 'create',
            message: 'Notification title and body are required',
            error: 'Missing content'
        };
    }

    // Map segments to segment IDs
    const segmentIds = await mapSegmentNamesToIds(pageData.segments);

    // Create campaign document
    const campaignData: Partial<CampaignDocument> = {
        name: pageData.campaignName,
        type: pageData.type as any,
        status: 'draft',
        audience: {
            segment_ids: segmentIds,
            total_size: 0, // Will be calculated
            filters: {}
        },
        content: {
            title: pageData.title,
            body: pageData.body,
            cta_text: pageData.ctaText || undefined,
            cta_deep_link: pageData.ctaLink || undefined
        },
        channels: {
            fcm: {
                enabled: true,
                priority: 'high'
            }
        },
        scheduling: {
            send_immediately: pageData.sendImmediately,
            scheduled_send_time: pageData.scheduledTime
                ? Timestamp.fromDate(pageData.scheduledTime)
                : undefined,
            timezone: 'UTC'
        },
        notion_page_id: notionPageId,
        created_at: Timestamp.now(),
        updated_at: Timestamp.now(),
        created_by: 'notion_sync'
    };

    // Calculate audience size
    let totalSize = 0;
    for (const segmentId of segmentIds) {
        const segmentDoc = await getDb().collection('campaign_segments').doc(segmentId).get();
        if (segmentDoc.exists) {
            const segData = segmentDoc.data();
            totalSize += segData?.stats?.total_users || 0;
        }
    }
    campaignData.audience!.total_size = totalSize;

    // Save to Firestore
    const docRef = await getDb().collection('campaigns').add(campaignData);
    const firebaseId = docRef.id;

    console.log(`[NotionSync] Created campaign in Firebase: ${firebaseId}`);

    // Update Notion page with Firebase ID and status
    await updateNotionPageStatus(notionPageId, config.apiKey, {
        'Firebase ID': { rich_text: [{ text: { content: firebaseId } }] },
        'Status': { select: { name: 'Draft' } },
        'Audience Size': { number: totalSize }
    });

    return {
        success: true,
        action: 'create',
        campaign_id: pageData.campaignName,
        firebase_id: firebaseId,
        message: `Campaign created successfully. Audience: ${totalSize} users`
    };
}

/**
 * Handle APPROVE action - approve and schedule campaign
 */
async function handleApproveAction(
    pageData: NotionPageData,
    notionPageId: string,
    config: NotionConfig
): Promise<NotionSyncResult> {
    console.log(`[NotionSync] Approving campaign: ${pageData.campaignName}`);

    if (!pageData.firebaseId) {
        return {
            success: false,
            action: 'approve',
            message: 'Campaign not found in Firebase. Create it first.',
            error: 'Missing Firebase ID'
        };
    }

    // Get campaign from Firestore
    const campaignRef = getDb().collection('campaigns').doc(pageData.firebaseId);
    const campaignDoc = await campaignRef.get();

    if (!campaignDoc.exists) {
        return {
            success: false,
            action: 'approve',
            firebase_id: pageData.firebaseId,
            message: 'Campaign not found in Firebase',
            error: 'Campaign deleted'
        };
    }

    const campaign = campaignDoc.data() as CampaignDocument;

    // Validate campaign can be approved
    if (campaign.status !== 'draft' && campaign.status !== 'paused') {
        return {
            success: false,
            action: 'approve',
            firebase_id: pageData.firebaseId,
            message: `Cannot approve campaign with status: ${campaign.status}`,
            error: 'Invalid status transition'
        };
    }

    // Determine new status
    const newStatus = pageData.sendImmediately ? 'executing' : 'scheduled';

    // Update campaign
    await campaignRef.update({
        status: newStatus,
        approved_at: Timestamp.now(),
        approved_by: 'notion_sync',
        updated_at: Timestamp.now(),
        'scheduling.send_immediately': pageData.sendImmediately,
        'scheduling.scheduled_send_time': pageData.scheduledTime
            ? Timestamp.fromDate(pageData.scheduledTime)
            : null
    });

    // Update Notion status
    const notionStatus = pageData.sendImmediately ? 'Active' : 'Scheduled';
    await updateNotionPageStatus(notionPageId, config.apiKey, {
        'Status': { select: { name: notionStatus } }
    });

    const message = pageData.sendImmediately
        ? 'Campaign approved and will execute in next scheduler run'
        : `Campaign scheduled for ${pageData.scheduledTime?.toISOString() || 'later'}`;

    return {
        success: true,
        action: 'approve',
        campaign_id: pageData.campaignName,
        firebase_id: pageData.firebaseId,
        message
    };
}

/**
 * Handle status change actions (pause, resume, cancel)
 */
async function handleStatusAction(
    pageData: NotionPageData,
    newStatus: 'paused' | 'scheduled' | 'cancelled',
    config: NotionConfig
): Promise<NotionSyncResult> {
    const action = newStatus === 'paused' ? 'pause' :
                   newStatus === 'scheduled' ? 'resume' : 'cancel';

    console.log(`[NotionSync] ${action} campaign: ${pageData.campaignName}`);

    if (!pageData.firebaseId) {
        return {
            success: false,
            action,
            message: 'Campaign not found in Firebase',
            error: 'Missing Firebase ID'
        };
    }

    const campaignRef = getDb().collection('campaigns').doc(pageData.firebaseId);
    const campaignDoc = await campaignRef.get();

    if (!campaignDoc.exists) {
        return {
            success: false,
            action,
            firebase_id: pageData.firebaseId,
            message: 'Campaign not found in Firebase',
            error: 'Campaign deleted'
        };
    }

    // Update status
    await campaignRef.update({
        status: newStatus,
        updated_at: Timestamp.now()
    });

    // Map to Notion status
    const notionStatusMap: Record<string, string> = {
        'paused': 'Paused',
        'scheduled': 'Scheduled',
        'cancelled': 'Cancelled'
    };

    await updateNotionPageStatus(pageData.firebaseId, config.apiKey, {
        'Status': { select: { name: notionStatusMap[newStatus] } }
    });

    return {
        success: true,
        action,
        campaign_id: pageData.campaignName,
        firebase_id: pageData.firebaseId,
        message: `Campaign ${action}d successfully`
    };
}

/**
 * Handle SYNC action - pull latest metrics from Firebase to Notion
 */
async function handleSyncAction(
    pageData: NotionPageData,
    notionPageId: string,
    config: NotionConfig
): Promise<NotionSyncResult> {
    console.log(`[NotionSync] Syncing metrics for: ${pageData.campaignName}`);

    if (!pageData.firebaseId) {
        return {
            success: false,
            action: 'sync',
            message: 'Campaign not found in Firebase',
            error: 'Missing Firebase ID'
        };
    }

    const campaignDoc = await getDb().collection('campaigns').doc(pageData.firebaseId).get();

    if (!campaignDoc.exists) {
        return {
            success: false,
            action: 'sync',
            firebase_id: pageData.firebaseId,
            message: 'Campaign not found in Firebase',
            error: 'Campaign deleted'
        };
    }

    const campaign = { id: campaignDoc.id, ...campaignDoc.data() } as CampaignDocument;

    // Sync to Notion (this updates all metrics)
    await syncCampaignToNotion(campaign, config);

    return {
        success: true,
        action: 'sync',
        campaign_id: pageData.campaignName,
        firebase_id: pageData.firebaseId,
        message: 'Metrics synced successfully'
    };
}

/**
 * Update Notion page properties
 */
async function updateNotionPageStatus(
    pageId: string,
    apiKey: string,
    properties: Record<string, any>
): Promise<void> {
    await notionRequest(`/pages/${pageId}`, 'PATCH', apiKey, { properties });
}

/**
 * Map segment names to Firebase IDs
 */
async function mapSegmentNamesToIds(segmentNames: string[]): Promise<string[]> {
    if (!segmentNames || segmentNames.length === 0) {
        return [];
    }

    const segmentIds: string[] = [];

    for (const name of segmentNames) {
        // Try to find segment by name
        const snapshot = await getDb().collection('campaign_segments')
            .where('name', '==', name)
            .limit(1)
            .get();

        if (!snapshot.empty) {
            segmentIds.push(snapshot.docs[0].id);
        } else {
            // Try normalized name match
            const normalizedName = name.toLowerCase().replace(/\s+/g, '_');
            const snapshot2 = await getDb().collection('campaign_segments')
                .where('name', '==', normalizedName)
                .limit(1)
                .get();

            if (!snapshot2.empty) {
                segmentIds.push(snapshot2.docs[0].id);
            } else {
                console.warn(`[NotionSync] Segment not found: ${name}`);
            }
        }
    }

    return segmentIds;
}

// ============================================================================
// GENERATE BUTTON URLS
// ============================================================================

/**
 * Generate Notion button URL for a specific action
 */
export function generateNotionButtonUrl(
    baseUrl: string,
    pageId: string,
    action: NotionSyncAction
): string {
    return `${baseUrl}/syncFromNotionHttp?page_id=${pageId}&action=${action}`;
}

/**
 * Generate all button URLs for a campaign
 */
export function generateAllButtonUrls(
    baseUrl: string,
    pageId: string
): Record<NotionSyncAction, string> {
    const actions: NotionSyncAction[] = ['create', 'approve', 'pause', 'resume', 'sync', 'cancel'];
    const urls: Record<string, string> = {};

    for (const action of actions) {
        urls[action] = generateNotionButtonUrl(baseUrl, pageId, action);
    }

    return urls as Record<NotionSyncAction, string>;
}
