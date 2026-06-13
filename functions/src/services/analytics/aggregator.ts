/**
 * WittyKeys Campaign Automation Engine - Analytics Aggregator
 *
 * Computes campaign performance metrics:
 * - Delivery rates
 * - Open/Click/Conversion rates
 * - Segment performance breakdown
 * - A/B test analysis
 */

import * as admin from 'firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import {
    CampaignDocument,
    CampaignAnalysisDocument,
    CampaignEventDocument
} from '../../types/campaigns';

// Lazy initialization to avoid module-level Firebase access
function getDb(): FirebaseFirestore.Firestore {
    return admin.firestore();
}

// ============================================================================
// AGGREGATION FUNCTIONS
// ============================================================================

/**
 * Aggregate metrics for a completed campaign
 */
export async function aggregateCampaignMetrics(
    campaignId: string
): Promise<CampaignAnalysisDocument> {
    console.log(`[Aggregator] Aggregating metrics for campaign: ${campaignId}`);

    // Get campaign details
    const campaignDoc = await getDb().collection('campaigns').doc(campaignId).get();
    if (!campaignDoc.exists) {
        throw new Error(`Campaign not found: ${campaignId}`);
    }
    const campaign = campaignDoc.data() as CampaignDocument;

    // Get all events for this campaign
    const eventsSnapshot = await getDb().collection('campaign_events')
        .where('campaign_id', '==', campaignId)
        .get();

    const events = eventsSnapshot.docs.map(doc => doc.data() as CampaignEventDocument);

    // Count events by type
    const counts = countEventsByType(events);

    // Calculate rates
    const deliveryRate = counts.sent > 0 ? counts.delivered / counts.sent : 0;
    const openRate = counts.delivered > 0 ? counts.opened / counts.delivered : 0;
    const clickRate = counts.delivered > 0 ? counts.clicked / counts.delivered : 0;
    const clickThroughRate = counts.opened > 0 ? counts.clicked / counts.opened : 0;
    const conversionRate = counts.delivered > 0 ? counts.converted / counts.delivered : 0;
    const unsubscribeRate = counts.delivered > 0 ? counts.unsubscribed / counts.delivered : 0;

    // Calculate revenue (sum of conversion values)
    const totalRevenue = events
        .filter(e => e.event_type === 'converted' && e.interaction?.conversion_value)
        .reduce((sum, e) => sum + (e.interaction?.conversion_value || 0), 0);

    // Build segment analysis
    const segmentAnalysis = await analyzeSegmentPerformance(campaignId, events, campaign.audience.segment_ids);

    // Build analysis document
    const analysis: Omit<CampaignAnalysisDocument, 'id'> = {
        campaign_id: campaignId,
        analysis_date: Timestamp.now(),
        metrics: {
            total_sent: counts.sent,
            delivery_rate: round(deliveryRate, 4),
            open_rate: round(openRate, 4),
            click_rate: round(clickRate, 4),
            click_through_rate: round(clickThroughRate, 4),
            conversion_rate: round(conversionRate, 4),
            unsubscribe_rate: round(unsubscribeRate, 4),
            total_revenue: totalRevenue,
            roi_multiple: campaign.analytics?.total_sent
                ? totalRevenue / (campaign.analytics.total_sent * 0.001) // Rough cost estimate
                : undefined
        },
        segment_analysis: segmentAnalysis
    };

    // Save analysis
    const analysisRef = await getDb().collection('campaign_analysis').add(analysis);

    // Update campaign with aggregated analytics
    await getDb().collection('campaigns').doc(campaignId).update({
        analytics: {
            total_sent: counts.sent,
            total_delivered: counts.delivered,
            total_bounced: counts.bounced,
            total_opened: counts.opened,
            total_clicked: counts.clicked,
            total_converted: counts.converted,
            unsubscribe_count: counts.unsubscribed,
            spam_report_count: counts.spam_reported,
            estimated_revenue: totalRevenue,
            last_updated: Timestamp.now()
        }
    });

    console.log(`[Aggregator] Analysis complete for campaign: ${campaignId}`);
    console.log(`[Aggregator] Metrics - Sent: ${counts.sent}, Opened: ${counts.opened} (${(openRate * 100).toFixed(1)}%), Clicked: ${counts.clicked} (${(clickRate * 100).toFixed(1)}%)`);

    return { id: analysisRef.id, ...analysis };
}

/**
 * Count events by type
 */
function countEventsByType(events: CampaignEventDocument[]): Record<string, number> {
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

    return counts;
}

/**
 * Analyze performance by segment
 */
async function analyzeSegmentPerformance(
    campaignId: string,
    events: CampaignEventDocument[],
    segmentIds: string[]
): Promise<CampaignAnalysisDocument['segment_analysis']> {
    const segmentAnalysis: CampaignAnalysisDocument['segment_analysis'] = [];

    for (const segmentId of segmentIds) {
        // Get segment details
        const segmentDoc = await getDb().collection('campaign_segments').doc(segmentId).get();
        const segmentName = segmentDoc.exists
            ? (segmentDoc.data()?.name || 'Unknown')
            : 'Unknown';

        // Filter events for this segment
        const segmentEvents = events.filter(e => e.segment_id === segmentId);
        const counts = countEventsByType(segmentEvents);

        const size = counts.sent;
        const openRate = counts.delivered > 0 ? counts.opened / counts.delivered : 0;
        const clickRate = counts.delivered > 0 ? counts.clicked / counts.delivered : 0;
        const conversionRate = counts.delivered > 0 ? counts.converted / counts.delivered : 0;

        segmentAnalysis.push({
            segment_id: segmentId,
            segment_name: segmentName,
            size: size,
            open_rate: round(openRate, 4),
            click_rate: round(clickRate, 4),
            conversion_rate: round(conversionRate, 4),
            performance_ranking: 0 // Will be calculated after all segments
        });
    }

    // Calculate performance rankings based on click rate
    segmentAnalysis.sort((a, b) => b.click_rate - a.click_rate);
    segmentAnalysis.forEach((seg, idx) => {
        seg.performance_ranking = idx + 1;
    });

    return segmentAnalysis;
}

// ============================================================================
// HISTORICAL ANALYSIS
// ============================================================================

/**
 * Get campaign performance trends over time
 */
export async function getCampaignTrends(
    days: number = 30
): Promise<{
    total_campaigns: number;
    total_sent: number;
    avg_open_rate: number;
    avg_click_rate: number;
    avg_conversion_rate: number;
    best_performing_type: string;
    campaigns_by_type: Record<string, number>;
}> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);

    const analysisSnapshot = await getDb().collection('campaign_analysis')
        .where('analysis_date', '>=', Timestamp.fromDate(cutoffDate))
        .get();

    if (analysisSnapshot.empty) {
        return {
            total_campaigns: 0,
            total_sent: 0,
            avg_open_rate: 0,
            avg_click_rate: 0,
            avg_conversion_rate: 0,
            best_performing_type: 'none',
            campaigns_by_type: {}
        };
    }

    const analyses = analysisSnapshot.docs.map(doc => doc.data() as CampaignAnalysisDocument);

    const totalSent = analyses.reduce((sum, a) => sum + a.metrics.total_sent, 0);
    const avgOpenRate = analyses.reduce((sum, a) => sum + a.metrics.open_rate, 0) / analyses.length;
    const avgClickRate = analyses.reduce((sum, a) => sum + a.metrics.click_rate, 0) / analyses.length;
    const avgConversionRate = analyses.reduce((sum, a) => sum + a.metrics.conversion_rate, 0) / analyses.length;

    // Get campaign types
    const campaignsByType: Record<string, { count: number; totalClickRate: number }> = {};

    for (const analysis of analyses) {
        const campaignDoc = await getDb().collection('campaigns').doc(analysis.campaign_id).get();
        if (campaignDoc.exists) {
            const type = campaignDoc.data()?.type || 'unknown';
            if (!campaignsByType[type]) {
                campaignsByType[type] = { count: 0, totalClickRate: 0 };
            }
            campaignsByType[type].count++;
            campaignsByType[type].totalClickRate += analysis.metrics.click_rate;
        }
    }

    // Find best performing type
    let bestType = 'none';
    let bestAvgClickRate = 0;
    for (const [type, data] of Object.entries(campaignsByType)) {
        const avgRate = data.totalClickRate / data.count;
        if (avgRate > bestAvgClickRate) {
            bestAvgClickRate = avgRate;
            bestType = type;
        }
    }

    return {
        total_campaigns: analyses.length,
        total_sent: totalSent,
        avg_open_rate: round(avgOpenRate, 4),
        avg_click_rate: round(avgClickRate, 4),
        avg_conversion_rate: round(avgConversionRate, 4),
        best_performing_type: bestType,
        campaigns_by_type: Object.fromEntries(
            Object.entries(campaignsByType).map(([k, v]) => [k, v.count])
        )
    };
}

/**
 * Get segment performance comparison
 */
export async function getSegmentPerformanceComparison(): Promise<{
    segment_id: string;
    segment_name: string;
    campaigns_count: number;
    avg_open_rate: number;
    avg_click_rate: number;
    avg_conversion_rate: number;
}[]> {
    // Get all segment analyses from recent campaigns
    const analysisSnapshot = await getDb().collection('campaign_analysis')
        .orderBy('analysis_date', 'desc')
        .limit(100)
        .get();

    const segmentPerformance: Record<string, {
        name: string;
        campaigns: number;
        totalOpenRate: number;
        totalClickRate: number;
        totalConversionRate: number;
    }> = {};

    for (const doc of analysisSnapshot.docs) {
        const analysis = doc.data() as CampaignAnalysisDocument;
        if (!analysis.segment_analysis) continue;

        for (const seg of analysis.segment_analysis) {
            if (!segmentPerformance[seg.segment_id]) {
                segmentPerformance[seg.segment_id] = {
                    name: seg.segment_name,
                    campaigns: 0,
                    totalOpenRate: 0,
                    totalClickRate: 0,
                    totalConversionRate: 0
                };
            }

            const sp = segmentPerformance[seg.segment_id];
            sp.campaigns++;
            sp.totalOpenRate += seg.open_rate;
            sp.totalClickRate += seg.click_rate;
            sp.totalConversionRate += seg.conversion_rate;
        }
    }

    return Object.entries(segmentPerformance).map(([id, data]) => ({
        segment_id: id,
        segment_name: data.name,
        campaigns_count: data.campaigns,
        avg_open_rate: round(data.totalOpenRate / data.campaigns, 4),
        avg_click_rate: round(data.totalClickRate / data.campaigns, 4),
        avg_conversion_rate: round(data.totalConversionRate / data.campaigns, 4)
    })).sort((a, b) => b.avg_click_rate - a.avg_click_rate);
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function round(value: number, decimals: number): number {
    const factor = Math.pow(10, decimals);
    return Math.round(value * factor) / factor;
}
