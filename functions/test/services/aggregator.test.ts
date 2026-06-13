/**
 * Unit Tests for Analytics Aggregator
 *
 * Tests:
 * - aggregateCampaignMetrics
 * - getCampaignTrends
 * - getSegmentPerformanceComparison
 */

import { Timestamp } from 'firebase-admin/firestore';
import {
    mockAdmin,
    mockFirestore,
    resetMocks,
    setMockDocument,
    setMockQueryResults,
    mockCalls,
    createMockTimestamp
} from '../mocks/firestore.mock';

// Mock firebase-admin before importing the module under test
jest.mock('firebase-admin', () => mockAdmin);

// Import after mocking
import {
    aggregateCampaignMetrics,
    getCampaignTrends,
    getSegmentPerformanceComparison
} from '../../src/services/analytics/aggregator';
import { CampaignDocument, CampaignEventDocument, CampaignAnalysisDocument } from '../../src/types/campaigns';

describe('Analytics Aggregator', () => {
    beforeEach(() => {
        resetMocks();
    });

    describe('aggregateCampaignMetrics', () => {
        const mockCampaign: Partial<CampaignDocument> = {
            name: 'Test Campaign',
            type: 'marketing',
            status: 'completed',
            audience: {
                segment_ids: ['segment-1', 'segment-2'],
                total_size: 1000
            },
            content: {
                title: 'Test Title',
                body: 'Test Body'
            },
            channels: { fcm: { enabled: true } },
            scheduling: { send_immediately: true },
            created_at: createMockTimestamp(),
            created_by: 'test'
        };

        const mockEvents: Partial<CampaignEventDocument>[] = [
            { event_type: 'sent', campaign_id: 'campaign-1', user_id: 'user-1', segment_id: 'segment-1', channel: 'fcm', timestamp: createMockTimestamp() },
            { event_type: 'sent', campaign_id: 'campaign-1', user_id: 'user-2', segment_id: 'segment-1', channel: 'fcm', timestamp: createMockTimestamp() },
            { event_type: 'sent', campaign_id: 'campaign-1', user_id: 'user-3', segment_id: 'segment-2', channel: 'fcm', timestamp: createMockTimestamp() },
            { event_type: 'delivered', campaign_id: 'campaign-1', user_id: 'user-1', segment_id: 'segment-1', channel: 'fcm', timestamp: createMockTimestamp() },
            { event_type: 'delivered', campaign_id: 'campaign-1', user_id: 'user-2', segment_id: 'segment-1', channel: 'fcm', timestamp: createMockTimestamp() },
            { event_type: 'opened', campaign_id: 'campaign-1', user_id: 'user-1', segment_id: 'segment-1', channel: 'fcm', timestamp: createMockTimestamp() },
            { event_type: 'clicked', campaign_id: 'campaign-1', user_id: 'user-1', segment_id: 'segment-1', channel: 'fcm', timestamp: createMockTimestamp() },
            { event_type: 'converted', campaign_id: 'campaign-1', user_id: 'user-1', segment_id: 'segment-1', channel: 'fcm', timestamp: createMockTimestamp(), interaction: { conversion_value: 9.99 } },
        ];

        it('should successfully aggregate metrics for a valid campaign', async () => {
            setMockDocument('campaigns', 'campaign-1', mockCampaign);
            setMockQueryResults('campaign_events', mockEvents);
            setMockDocument('campaign_segments', 'segment-1', { name: 'High Activation' });
            setMockDocument('campaign_segments', 'segment-2', { name: 'Dormant Users' });

            const result = await aggregateCampaignMetrics('campaign-1');

            expect(result).toBeDefined();
            expect(result.campaign_id).toBe('campaign-1');
            expect(result.metrics.total_sent).toBe(3);
            expect(result.id).toBeDefined();
        });

        it('should throw error when campaign not found', async () => {
            // Campaign doesn't exist
            await expect(aggregateCampaignMetrics('non-existent'))
                .rejects.toThrow('Campaign not found: non-existent');
        });

        it('should handle empty events (all rates = 0)', async () => {
            setMockDocument('campaigns', 'campaign-1', mockCampaign);
            setMockQueryResults('campaign_events', []);
            setMockDocument('campaign_segments', 'segment-1', { name: 'Segment 1' });
            setMockDocument('campaign_segments', 'segment-2', { name: 'Segment 2' });

            const result = await aggregateCampaignMetrics('campaign-1');

            expect(result.metrics.total_sent).toBe(0);
            expect(result.metrics.delivery_rate).toBe(0);
            expect(result.metrics.open_rate).toBe(0);
            expect(result.metrics.click_rate).toBe(0);
            expect(result.metrics.conversion_rate).toBe(0);
        });

        it('should correctly calculate delivery, open, click, conversion rates', async () => {
            setMockDocument('campaigns', 'campaign-1', mockCampaign);
            setMockQueryResults('campaign_events', mockEvents);
            setMockDocument('campaign_segments', 'segment-1', { name: 'Segment 1' });
            setMockDocument('campaign_segments', 'segment-2', { name: 'Segment 2' });

            const result = await aggregateCampaignMetrics('campaign-1');

            // 3 sent, 2 delivered = 66.67% delivery rate
            expect(result.metrics.delivery_rate).toBeCloseTo(0.6667, 3);
            // 1 opened / 2 delivered = 50% open rate
            expect(result.metrics.open_rate).toBe(0.5);
            // 1 clicked / 2 delivered = 50% click rate
            expect(result.metrics.click_rate).toBe(0.5);
            // 1 clicked / 1 opened = 100% click-through rate
            expect(result.metrics.click_through_rate).toBe(1);
            // 1 converted / 2 delivered = 50% conversion rate
            expect(result.metrics.conversion_rate).toBe(0.5);
        });

        it('should calculate revenue from conversion events', async () => {
            const eventsWithRevenue: Partial<CampaignEventDocument>[] = [
                { event_type: 'sent', campaign_id: 'campaign-1', user_id: 'user-1', channel: 'fcm', timestamp: createMockTimestamp() },
                { event_type: 'delivered', campaign_id: 'campaign-1', user_id: 'user-1', channel: 'fcm', timestamp: createMockTimestamp() },
                { event_type: 'converted', campaign_id: 'campaign-1', user_id: 'user-1', channel: 'fcm', timestamp: createMockTimestamp(), interaction: { conversion_value: 9.99 } },
                { event_type: 'converted', campaign_id: 'campaign-1', user_id: 'user-2', channel: 'fcm', timestamp: createMockTimestamp(), interaction: { conversion_value: 19.99 } },
            ];

            setMockDocument('campaigns', 'campaign-1', mockCampaign);
            setMockQueryResults('campaign_events', eventsWithRevenue);
            setMockDocument('campaign_segments', 'segment-1', { name: 'Segment 1' });
            setMockDocument('campaign_segments', 'segment-2', { name: 'Segment 2' });

            const result = await aggregateCampaignMetrics('campaign-1');

            expect(result.metrics.total_revenue).toBeCloseTo(29.98, 2);
        });

        it('should build segment analysis with performance rankings', async () => {
            setMockDocument('campaigns', 'campaign-1', mockCampaign);
            setMockQueryResults('campaign_events', mockEvents);
            setMockDocument('campaign_segments', 'segment-1', { name: 'High Activation' });
            setMockDocument('campaign_segments', 'segment-2', { name: 'Dormant Users' });

            const result = await aggregateCampaignMetrics('campaign-1');

            expect(result.segment_analysis).toBeDefined();
            expect(result.segment_analysis!.length).toBe(2);

            // segment-1 has better performance (1 click, 1 open out of 2 delivered)
            const seg1 = result.segment_analysis!.find(s => s.segment_id === 'segment-1');
            expect(seg1).toBeDefined();
            expect(seg1!.segment_name).toBe('High Activation');
            expect(seg1!.performance_ranking).toBeLessThanOrEqual(2);
        });

        it('should save analysis to Firestore and update campaign', async () => {
            setMockDocument('campaigns', 'campaign-1', mockCampaign);
            setMockQueryResults('campaign_events', mockEvents);
            setMockDocument('campaign_segments', 'segment-1', { name: 'Segment 1' });
            setMockDocument('campaign_segments', 'segment-2', { name: 'Segment 2' });

            await aggregateCampaignMetrics('campaign-1');

            // Should have added to campaign_analysis
            expect(mockCalls.add.length).toBeGreaterThan(0);
            // Should have updated the campaign
            expect(mockCalls.update.length).toBeGreaterThan(0);
        });
    });

    describe('getCampaignTrends', () => {
        it('should return empty result when no analysis exists', async () => {
            setMockQueryResults('campaign_analysis', []);

            const result = await getCampaignTrends(30);

            expect(result.total_campaigns).toBe(0);
            expect(result.total_sent).toBe(0);
            expect(result.avg_open_rate).toBe(0);
            expect(result.avg_click_rate).toBe(0);
            expect(result.avg_conversion_rate).toBe(0);
            expect(result.best_performing_type).toBe('none');
        });

        it('should calculate correct averages across multiple campaigns', async () => {
            const mockAnalyses: Partial<CampaignAnalysisDocument>[] = [
                {
                    id: 'analysis-1',
                    campaign_id: 'campaign-1',
                    analysis_date: createMockTimestamp(),
                    metrics: {
                        total_sent: 100,
                        delivery_rate: 0.95,
                        open_rate: 0.30,
                        click_rate: 0.10,
                        click_through_rate: 0.33,
                        conversion_rate: 0.05,
                        unsubscribe_rate: 0.01
                    }
                },
                {
                    id: 'analysis-2',
                    campaign_id: 'campaign-2',
                    analysis_date: createMockTimestamp(),
                    metrics: {
                        total_sent: 200,
                        delivery_rate: 0.90,
                        open_rate: 0.40,
                        click_rate: 0.20,
                        click_through_rate: 0.50,
                        conversion_rate: 0.10,
                        unsubscribe_rate: 0.02
                    }
                }
            ];

            setMockQueryResults('campaign_analysis', mockAnalyses);
            setMockDocument('campaigns', 'campaign-1', { type: 'marketing' });
            setMockDocument('campaigns', 'campaign-2', { type: 'retention' });

            const result = await getCampaignTrends(30);

            expect(result.total_campaigns).toBe(2);
            expect(result.total_sent).toBe(300);
            expect(result.avg_open_rate).toBeCloseTo(0.35, 2); // (0.30 + 0.40) / 2
            expect(result.avg_click_rate).toBeCloseTo(0.15, 2); // (0.10 + 0.20) / 2
            expect(result.avg_conversion_rate).toBeCloseTo(0.075, 3); // (0.05 + 0.10) / 2
        });

        it('should identify best performing campaign type', async () => {
            const mockAnalyses: Partial<CampaignAnalysisDocument>[] = [
                {
                    id: 'analysis-1',
                    campaign_id: 'campaign-1',
                    analysis_date: createMockTimestamp(),
                    metrics: {
                        total_sent: 100,
                        delivery_rate: 0.95,
                        open_rate: 0.30,
                        click_rate: 0.05, // Lower click rate
                        click_through_rate: 0.17,
                        conversion_rate: 0.02,
                        unsubscribe_rate: 0.01
                    }
                },
                {
                    id: 'analysis-2',
                    campaign_id: 'campaign-2',
                    analysis_date: createMockTimestamp(),
                    metrics: {
                        total_sent: 200,
                        delivery_rate: 0.90,
                        open_rate: 0.40,
                        click_rate: 0.25, // Higher click rate
                        click_through_rate: 0.63,
                        conversion_rate: 0.12,
                        unsubscribe_rate: 0.01
                    }
                }
            ];

            setMockQueryResults('campaign_analysis', mockAnalyses);
            setMockDocument('campaigns', 'campaign-1', { type: 'marketing' });
            setMockDocument('campaigns', 'campaign-2', { type: 'retention' });

            const result = await getCampaignTrends(30);

            expect(result.best_performing_type).toBe('retention');
        });

        it('should group campaigns by type correctly', async () => {
            const mockAnalyses: Partial<CampaignAnalysisDocument>[] = [
                { id: 'a1', campaign_id: 'c1', analysis_date: createMockTimestamp(), metrics: { total_sent: 100, delivery_rate: 0.9, open_rate: 0.3, click_rate: 0.1, click_through_rate: 0.33, conversion_rate: 0.05, unsubscribe_rate: 0.01 } },
                { id: 'a2', campaign_id: 'c2', analysis_date: createMockTimestamp(), metrics: { total_sent: 100, delivery_rate: 0.9, open_rate: 0.3, click_rate: 0.1, click_through_rate: 0.33, conversion_rate: 0.05, unsubscribe_rate: 0.01 } },
                { id: 'a3', campaign_id: 'c3', analysis_date: createMockTimestamp(), metrics: { total_sent: 100, delivery_rate: 0.9, open_rate: 0.3, click_rate: 0.1, click_through_rate: 0.33, conversion_rate: 0.05, unsubscribe_rate: 0.01 } },
            ];

            setMockQueryResults('campaign_analysis', mockAnalyses);
            setMockDocument('campaigns', 'c1', { type: 'marketing' });
            setMockDocument('campaigns', 'c2', { type: 'marketing' });
            setMockDocument('campaigns', 'c3', { type: 'retention' });

            const result = await getCampaignTrends(30);

            expect(result.campaigns_by_type['marketing']).toBe(2);
            expect(result.campaigns_by_type['retention']).toBe(1);
        });
    });

    describe('getSegmentPerformanceComparison', () => {
        it('should aggregate segment performance across campaigns', async () => {
            const mockAnalyses: Partial<CampaignAnalysisDocument>[] = [
                {
                    id: 'analysis-1',
                    campaign_id: 'campaign-1',
                    analysis_date: createMockTimestamp(),
                    metrics: { total_sent: 100, delivery_rate: 0.9, open_rate: 0.3, click_rate: 0.1, click_through_rate: 0.33, conversion_rate: 0.05, unsubscribe_rate: 0.01 },
                    segment_analysis: [
                        { segment_id: 'seg-1', segment_name: 'High Activation', size: 50, open_rate: 0.4, click_rate: 0.2, conversion_rate: 0.1, performance_ranking: 1 },
                        { segment_id: 'seg-2', segment_name: 'Low Activation', size: 50, open_rate: 0.2, click_rate: 0.05, conversion_rate: 0.02, performance_ranking: 2 }
                    ]
                },
                {
                    id: 'analysis-2',
                    campaign_id: 'campaign-2',
                    analysis_date: createMockTimestamp(),
                    metrics: { total_sent: 100, delivery_rate: 0.9, open_rate: 0.35, click_rate: 0.15, click_through_rate: 0.43, conversion_rate: 0.08, unsubscribe_rate: 0.01 },
                    segment_analysis: [
                        { segment_id: 'seg-1', segment_name: 'High Activation', size: 60, open_rate: 0.5, click_rate: 0.3, conversion_rate: 0.15, performance_ranking: 1 }
                    ]
                }
            ];

            setMockQueryResults('campaign_analysis', mockAnalyses);

            const result = await getSegmentPerformanceComparison();

            expect(result.length).toBe(2);

            const seg1 = result.find(s => s.segment_id === 'seg-1');
            expect(seg1).toBeDefined();
            expect(seg1!.campaigns_count).toBe(2);
            // Average click rate: (0.2 + 0.3) / 2 = 0.25
            expect(seg1!.avg_click_rate).toBeCloseTo(0.25, 2);
        });

        it('should sort by click rate descending', async () => {
            const mockAnalyses: Partial<CampaignAnalysisDocument>[] = [
                {
                    id: 'analysis-1',
                    campaign_id: 'campaign-1',
                    analysis_date: createMockTimestamp(),
                    metrics: { total_sent: 100, delivery_rate: 0.9, open_rate: 0.3, click_rate: 0.1, click_through_rate: 0.33, conversion_rate: 0.05, unsubscribe_rate: 0.01 },
                    segment_analysis: [
                        { segment_id: 'seg-low', segment_name: 'Low Performer', size: 50, open_rate: 0.2, click_rate: 0.05, conversion_rate: 0.02, performance_ranking: 2 },
                        { segment_id: 'seg-high', segment_name: 'High Performer', size: 50, open_rate: 0.4, click_rate: 0.25, conversion_rate: 0.1, performance_ranking: 1 }
                    ]
                }
            ];

            setMockQueryResults('campaign_analysis', mockAnalyses);

            const result = await getSegmentPerformanceComparison();

            expect(result[0].segment_id).toBe('seg-high');
            expect(result[1].segment_id).toBe('seg-low');
        });

        it('should handle missing segment analysis data', async () => {
            const mockAnalyses: Partial<CampaignAnalysisDocument>[] = [
                {
                    id: 'analysis-1',
                    campaign_id: 'campaign-1',
                    analysis_date: createMockTimestamp(),
                    metrics: { total_sent: 100, delivery_rate: 0.9, open_rate: 0.3, click_rate: 0.1, click_through_rate: 0.33, conversion_rate: 0.05, unsubscribe_rate: 0.01 }
                    // No segment_analysis field
                }
            ];

            setMockQueryResults('campaign_analysis', mockAnalyses);

            const result = await getSegmentPerformanceComparison();

            expect(result).toEqual([]);
        });
    });
});
