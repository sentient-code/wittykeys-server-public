/**
 * Unit Tests for Notion Sync Integration
 *
 * Tests:
 * - syncCampaignToNotion
 * - syncAnalysisToNotion
 * - syncAllSegmentsToNotion
 * - syncFromNotion (bidirectional sync)
 * - mapPropertiesToNotion (via sync functions)
 * - generateNotionButtonUrl
 * - generateAllButtonUrls
 */

import { Timestamp } from 'firebase-admin/firestore';
import {
    mockAdmin,
    resetMocks as resetFirestoreMocks,
    setMockDocument,
    setMockQueryResults,
    mockCalls,
    createMockTimestamp
} from '../mocks/firestore.mock';
import {
    resetNotionMock,
    setNotionPageQueryResponse,
    setNotionPageNotFound,
    setNotionCreatePageResponse,
    setNotionUpdatePageResponse,
    setNotionGetPageResponse,
    setNotionErrorResponse,
    createNotionFetchMock,
    notionApiCalls,
    findNotionApiCall,
    countNotionApiCalls,
    createMockNotionProperties
} from '../mocks/notion.mock';

// Mock firebase-admin
jest.mock('firebase-admin', () => mockAdmin);

// Store original fetch
const originalFetch = global.fetch;

// Import after mocking
import {
    syncCampaignToNotion,
    syncAnalysisToNotion,
    syncAllSegmentsToNotion,
    syncFromNotion,
    generateNotionButtonUrl,
    generateAllButtonUrls
} from '../../src/integrations/notion/sync';
import { CampaignDocument, CampaignAnalysisDocument, SegmentDocument } from '../../src/types/campaigns';

describe('Notion Sync Integration', () => {
    const mockConfig = {
        apiKey: 'test-notion-api-key',
        campaignsDatabaseId: 'campaigns-db-id',
        segmentsDatabaseId: 'segments-db-id',
        analysisDatabaseId: 'analysis-db-id'
    };

    beforeEach(() => {
        resetFirestoreMocks();
        resetNotionMock();
        global.fetch = createNotionFetchMock() as typeof fetch;
    });

    afterEach(() => {
        global.fetch = originalFetch;
    });

    // Helper to create mock campaign
    const createMockCampaign = (overrides: Partial<CampaignDocument> = {}): CampaignDocument => ({
        id: 'campaign-1',
        name: 'Test Campaign',
        type: 'marketing',
        status: 'completed',
        audience: {
            segment_ids: ['segment-1'],
            total_size: 1000
        },
        content: {
            title: 'Test Title',
            body: 'Test Body',
            cta_text: 'Click Here'
        },
        channels: { fcm: { enabled: true } },
        scheduling: { send_immediately: true },
        created_at: createMockTimestamp(),
        created_by: 'test',
        executed_at: createMockTimestamp(),
        analytics: {
            total_sent: 1000,
            total_delivered: 950,
            total_bounced: 50,
            total_opened: 350,
            total_clicked: 120,
            total_converted: 50,
            unsubscribe_count: 5,
            spam_report_count: 1,
            estimated_revenue: 499.50,
            last_updated: createMockTimestamp()
        },
        ...overrides
    });

    // Helper to create mock analysis
    const createMockAnalysis = (overrides: Partial<CampaignAnalysisDocument> = {}): CampaignAnalysisDocument => ({
        id: 'analysis-1',
        campaign_id: 'campaign-1',
        analysis_date: createMockTimestamp(),
        metrics: {
            total_sent: 1000,
            delivery_rate: 0.95,
            open_rate: 0.35,
            click_rate: 0.12,
            click_through_rate: 0.34,
            conversion_rate: 0.05,
            unsubscribe_rate: 0.005
        },
        ai_insights: {
            executive_summary: 'Campaign performed well.',
            key_findings: ['Finding 1', 'Finding 2'],
            what_worked: 'Good CTA',
            what_didnt_work: 'Low reach',
            recommendations: ['Rec 1', 'Rec 2'],
            next_campaign_hypothesis: 'Test hypothesis',
            analyzed_at: createMockTimestamp()
        },
        ...overrides
    });

    describe('syncCampaignToNotion', () => {
        it('should create new page when campaign does not exist in Notion', async () => {
            const campaign = createMockCampaign();

            setNotionPageNotFound();
            setNotionCreatePageResponse('new-page-123');

            const result = await syncCampaignToNotion(campaign, mockConfig);

            expect(result).toBe('new-page-123');

            // Verify POST was called to create page
            const createCall = findNotionApiCall('POST', '/pages');
            expect(createCall).toBeDefined();
            expect(createCall!.body.parent.database_id).toBe('campaigns-db-id');
        });

        it('should update existing page when campaign already exists', async () => {
            const campaign = createMockCampaign();

            setNotionPageQueryResponse([{ id: 'existing-page-456' }]);
            setNotionUpdatePageResponse('existing-page-456');

            const result = await syncCampaignToNotion(campaign, mockConfig);

            expect(result).toBe('existing-page-456');

            // Verify PATCH was called to update page
            const updateCall = findNotionApiCall('PATCH');
            expect(updateCall).toBeDefined();
            expect(updateCall!.url).toContain('existing-page-456');
        });

        it('should map campaign properties correctly', async () => {
            const campaign = createMockCampaign({
                name: 'Spring Promo 2026',
                type: 'retention',
                status: 'scheduled'
            });

            setNotionPageNotFound();
            setNotionCreatePageResponse('new-page-id');

            await syncCampaignToNotion(campaign, mockConfig);

            const createCall = findNotionApiCall('POST', '/pages');
            const properties = createCall!.body.properties;

            expect(properties['Campaign Name'].title[0].text.content).toBe('Spring Promo 2026');
            expect(properties['Type'].select.name).toBe('Retention');
            expect(properties['Status'].select.name).toBe('Scheduled');
        });

        it('should include analytics metrics when available', async () => {
            const campaign = createMockCampaign();

            setNotionPageNotFound();
            setNotionCreatePageResponse('new-page-id');

            await syncCampaignToNotion(campaign, mockConfig);

            const createCall = findNotionApiCall('POST', '/pages');
            const properties = createCall!.body.properties;

            expect(properties['Total Sent'].number).toBe(1000);
            expect(properties['Open Rate'].number).toBeCloseTo(35, 0); // 350/1000 * 100
            expect(properties['Click Rate'].number).toBeCloseTo(12, 0); // 120/1000 * 100
            expect(properties['Revenue'].number).toBe(499.50);
        });

        it('should update Firestore with Notion page ID after sync', async () => {
            const campaign = createMockCampaign();

            setNotionPageNotFound();
            setNotionCreatePageResponse('new-page-id');
            setMockDocument('campaigns', 'campaign-1', campaign);

            await syncCampaignToNotion(campaign, mockConfig);

            // Verify Firestore update
            expect(mockCalls.update.length).toBeGreaterThan(0);
            const updateCall = mockCalls.update.find(u => u.data.notion_page_id);
            expect(updateCall).toBeDefined();
            expect(updateCall!.data.notion_page_id).toBe('new-page-id');
        });

        it('should handle Notion API errors', async () => {
            const campaign = createMockCampaign();

            setNotionErrorResponse(401, 'Invalid API key');

            await expect(syncCampaignToNotion(campaign, mockConfig))
                .rejects.toThrow('Notion API error: 401');
        });
    });

    describe('syncAnalysisToNotion', () => {
        it('should create analysis page with metrics', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setNotionCreatePageResponse('analysis-page-123');
            setMockDocument('campaign_analysis', 'analysis-1', analysis);

            const result = await syncAnalysisToNotion(analysis, campaign, mockConfig);

            expect(result).toBe('analysis-page-123');

            const createCall = findNotionApiCall('POST', '/pages');
            expect(createCall).toBeDefined();
            expect(createCall!.body.parent.database_id).toBe('analysis-db-id');

            const properties = createCall!.body.properties;
            expect(properties['Open Rate'].number).toBeCloseTo(35, 0);
            expect(properties['Click Rate'].number).toBeCloseTo(12, 0);
        });

        it('should include AI insights content blocks', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setNotionCreatePageResponse('analysis-page-123');
            setMockDocument('campaign_analysis', 'analysis-1', analysis);

            await syncAnalysisToNotion(analysis, campaign, mockConfig);

            const createCall = findNotionApiCall('POST', '/pages');
            const children = createCall!.body.children;

            expect(children).toBeDefined();
            expect(children.length).toBeGreaterThan(0);

            // Should have heading blocks
            const headings = children.filter((c: any) => c.type === 'heading_2');
            expect(headings.length).toBeGreaterThan(0);

            // Should have Executive Summary
            const summaryHeading = headings.find((h: any) =>
                h.heading_2.rich_text[0].text.content === 'Executive Summary'
            );
            expect(summaryHeading).toBeDefined();
        });

        it('should update Firestore with sync timestamp', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setNotionCreatePageResponse('analysis-page-123');
            setMockDocument('campaign_analysis', 'analysis-1', analysis);

            await syncAnalysisToNotion(analysis, campaign, mockConfig);

            expect(mockCalls.update.length).toBeGreaterThan(0);
            const updateCall = mockCalls.update.find(u => u.data.notion_synced_at);
            expect(updateCall).toBeDefined();
        });
    });

    describe('syncAllSegmentsToNotion', () => {
        it('should sync all active segments', async () => {
            const mockSegments: Partial<SegmentDocument>[] = [
                {
                    id: 'seg-1',
                    name: 'High Activation',
                    type: 'activation',
                    is_active: true,
                    stats: { total_users: 500, percentage_of_total: 25, last_computed_at: createMockTimestamp() }
                },
                {
                    id: 'seg-2',
                    name: 'Dormant Users',
                    type: 'retention',
                    is_active: true,
                    stats: { total_users: 200, percentage_of_total: 10, last_computed_at: createMockTimestamp() }
                }
            ];

            setMockQueryResults('campaign_segments', mockSegments);
            setNotionPageNotFound();
            setNotionCreatePageResponse('new-segment-page');

            const result = await syncAllSegmentsToNotion(mockConfig);

            expect(result).toBe(2);
        });

        it('should count successful syncs', async () => {
            const mockSegments: Partial<SegmentDocument>[] = [
                { id: 'seg-1', name: 'Segment 1', type: 'activation', is_active: true, stats: { total_users: 100, percentage_of_total: 10, last_computed_at: createMockTimestamp() } },
                { id: 'seg-2', name: 'Segment 2', type: 'retention', is_active: true, stats: { total_users: 200, percentage_of_total: 20, last_computed_at: createMockTimestamp() } },
            ];

            setMockQueryResults('campaign_segments', mockSegments);
            setNotionPageNotFound();
            setNotionCreatePageResponse('page-id');

            const result = await syncAllSegmentsToNotion(mockConfig);

            expect(result).toBe(2);
        });

        it('should continue on individual segment errors', async () => {
            const mockSegments: Partial<SegmentDocument>[] = [
                { id: 'seg-1', name: 'Good Segment', type: 'activation', is_active: true, stats: { total_users: 100, percentage_of_total: 10, last_computed_at: createMockTimestamp() } },
            ];

            setMockQueryResults('campaign_segments', mockSegments);
            // First call fails, but function should continue
            setNotionErrorResponse(500, 'Server error');

            const result = await syncAllSegmentsToNotion(mockConfig);

            // Should return 0 because the one segment failed
            expect(result).toBe(0);
        });
    });

    describe('syncFromNotion', () => {
        beforeEach(() => {
            // Reset to allow multiple response configurations
            resetNotionMock();
            global.fetch = createNotionFetchMock() as typeof fetch;
        });

        it('should handle create action - creates new campaign', async () => {
            const mockProperties = createMockNotionProperties({
                name: 'New Campaign',
                type: 'Marketing',
                status: 'Draft',
                title: 'Notification Title',
                body: 'Notification Body',
                segments: ['High Activation'],
                sendImmediately: true
            });

            setNotionGetPageResponse(mockProperties);
            setMockQueryResults('campaign_segments', [
                { id: 'seg-1', name: 'High Activation', stats: { total_users: 500 } }
            ]);

            const result = await syncFromNotion('notion-page-id', 'create', mockConfig);

            expect(result.success).toBe(true);
            expect(result.action).toBe('create');
            expect(result.firebase_id).toBeDefined();
            expect(result.message).toContain('created successfully');
        });

        it('should handle approve action - updates status', async () => {
            const mockProperties = createMockNotionProperties({
                name: 'Test Campaign',
                firebaseId: 'existing-campaign-id',
                sendImmediately: false,
                scheduledTime: '2026-02-01T10:00:00Z'
            });

            setNotionGetPageResponse(mockProperties);
            setMockDocument('campaigns', 'existing-campaign-id', {
                status: 'draft',
                name: 'Test Campaign'
            });

            const result = await syncFromNotion('notion-page-id', 'approve', mockConfig);

            expect(result.success).toBe(true);
            expect(result.action).toBe('approve');

            // Verify status was updated
            const updateCall = mockCalls.update.find(u => u.data.status);
            expect(updateCall).toBeDefined();
            expect(updateCall!.data.status).toBe('scheduled');
        });

        it('should handle pause action', async () => {
            const mockProperties = createMockNotionProperties({
                name: 'Running Campaign',
                firebaseId: 'campaign-id'
            });

            setNotionGetPageResponse(mockProperties);
            setMockDocument('campaigns', 'campaign-id', {
                status: 'scheduled',
                name: 'Running Campaign'
            });

            const result = await syncFromNotion('notion-page-id', 'pause', mockConfig);

            expect(result.success).toBe(true);
            expect(result.action).toBe('pause');
            expect(result.message).toContain('paused');
        });

        it('should handle resume action', async () => {
            const mockProperties = createMockNotionProperties({
                name: 'Paused Campaign',
                firebaseId: 'campaign-id'
            });

            setNotionGetPageResponse(mockProperties);
            setMockDocument('campaigns', 'campaign-id', {
                status: 'paused',
                name: 'Paused Campaign'
            });

            const result = await syncFromNotion('notion-page-id', 'resume', mockConfig);

            expect(result.success).toBe(true);
            expect(result.action).toBe('resume');
        });

        it('should handle cancel action', async () => {
            const mockProperties = createMockNotionProperties({
                name: 'Campaign to Cancel',
                firebaseId: 'campaign-id'
            });

            setNotionGetPageResponse(mockProperties);
            setMockDocument('campaigns', 'campaign-id', {
                status: 'scheduled',
                name: 'Campaign to Cancel'
            });

            const result = await syncFromNotion('notion-page-id', 'cancel', mockConfig);

            expect(result.success).toBe(true);
            expect(result.action).toBe('cancel');
        });

        it('should handle sync action - returns error when firebase ID missing', async () => {
            const mockProperties = createMockNotionProperties({
                name: 'Completed Campaign'
                // No firebaseId - sync should fail
            });

            setNotionGetPageResponse(mockProperties);

            const result = await syncFromNotion('notion-page-id', 'sync', mockConfig);

            expect(result.success).toBe(false);
            expect(result.action).toBe('sync');
            expect(result.error).toContain('Missing Firebase ID');
        });

        it('should handle sync action - calls syncCampaignToNotion when campaign exists', async () => {
            // This test verifies the sync action flow by checking the right functions are called
            // Full integration testing requires more complex mock setup
            const mockProperties = createMockNotionProperties({
                name: 'Completed Campaign',
                firebaseId: 'campaign-id'
            });

            // Set up the fetch mock to return different responses based on request
            global.fetch = jest.fn().mockImplementation(async (url: string, options: RequestInit) => {
                // First call: GET page to fetch properties
                if (options.method === 'GET' || !options.method) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({
                            id: 'notion-page-id',
                            properties: mockProperties
                        }),
                        text: async () => JSON.stringify({ id: 'notion-page-id', properties: mockProperties })
                    };
                }
                // POST to database query
                if (options.method === 'POST' && url.includes('/databases/')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ results: [{ id: 'existing-page' }] }),
                        text: async () => JSON.stringify({ results: [{ id: 'existing-page' }] })
                    };
                }
                // PATCH to update page
                if (options.method === 'PATCH') {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ id: 'existing-page' }),
                        text: async () => JSON.stringify({ id: 'existing-page' })
                    };
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ id: 'mock-page' }),
                    text: async () => JSON.stringify({ id: 'mock-page' })
                };
            }) as typeof fetch;

            setMockDocument('campaigns', 'campaign-id', {
                id: 'campaign-id',
                name: 'Completed Campaign',
                status: 'completed',
                type: 'marketing',
                audience: { segment_ids: [], total_size: 100 },
                analytics: {
                    total_sent: 100,
                    total_opened: 35,
                    total_clicked: 12,
                    total_converted: 5,
                    total_delivered: 95,
                    total_bounced: 5,
                    unsubscribe_count: 1,
                    spam_report_count: 0
                }
            });

            const result = await syncFromNotion('notion-page-id', 'sync', mockConfig);

            expect(result.success).toBe(true);
            expect(result.action).toBe('sync');
            expect(result.message).toContain('synced');
        });

        it('should validate required fields for create', async () => {
            const mockProperties = createMockNotionProperties({
                name: '',  // Missing name
                type: 'Marketing',
                title: 'Title',
                body: 'Body'
            });

            setNotionGetPageResponse(mockProperties);

            const result = await syncFromNotion('notion-page-id', 'create', mockConfig);

            expect(result.success).toBe(false);
            expect(result.error).toContain('Missing');
        });

        it('should prevent duplicate campaign creation', async () => {
            const mockProperties = createMockNotionProperties({
                name: 'Existing Campaign',
                firebaseId: 'already-exists-id',  // Already has Firebase ID
                title: 'Title',
                body: 'Body'
            });

            setNotionGetPageResponse(mockProperties);

            const result = await syncFromNotion('notion-page-id', 'create', mockConfig);

            expect(result.success).toBe(false);
            expect(result.error).toContain('Duplicate');
        });

        it('should return error for unknown actions', async () => {
            const mockProperties = createMockNotionProperties({ name: 'Test' });
            setNotionGetPageResponse(mockProperties);

            const result = await syncFromNotion('notion-page-id', 'unknown' as any, mockConfig);

            expect(result.success).toBe(false);
            expect(result.message).toContain('Unknown action');
        });
    });

    describe('generateNotionButtonUrl', () => {
        it('should generate correct URL for create action', () => {
            const url = generateNotionButtonUrl(
                'https://example.com',
                'page-123',
                'create'
            );

            expect(url).toBe('https://example.com/syncFromNotionHttp?page_id=page-123&action=create');
        });

        it('should generate correct URL for approve action', () => {
            const url = generateNotionButtonUrl(
                'https://api.example.com',
                'page-456',
                'approve'
            );

            expect(url).toBe('https://api.example.com/syncFromNotionHttp?page_id=page-456&action=approve');
        });
    });

    describe('generateAllButtonUrls', () => {
        it('should generate URLs for all actions', () => {
            const urls = generateAllButtonUrls(
                'https://example.com',
                'page-123'
            );

            expect(urls.create).toContain('action=create');
            expect(urls.approve).toContain('action=approve');
            expect(urls.pause).toContain('action=pause');
            expect(urls.resume).toContain('action=resume');
            expect(urls.sync).toContain('action=sync');
            expect(urls.cancel).toContain('action=cancel');

            // All should have the same page_id
            Object.values(urls).forEach(url => {
                expect(url).toContain('page_id=page-123');
            });
        });
    });

    describe('Property mapping', () => {
        it('should map campaign types correctly', async () => {
            const campaignTypes = [
                { input: 'retention', expected: 'Retention' },
                { input: 'marketing', expected: 'Marketing' },
                { input: 'survey', expected: 'Survey' },
                { input: 'onboarding', expected: 'Onboarding' },
                { input: 'reactivation', expected: 'Reactivation' }
            ];

            for (const { input, expected } of campaignTypes) {
                resetNotionMock();
                global.fetch = createNotionFetchMock() as typeof fetch;

                const campaign = createMockCampaign({ type: input as any });
                setNotionPageNotFound();
                setNotionCreatePageResponse('page-id');

                await syncCampaignToNotion(campaign, mockConfig);

                const createCall = findNotionApiCall('POST', '/pages');
                expect(createCall!.body.properties['Type'].select.name).toBe(expected);
            }
        });

        it('should map status values correctly', async () => {
            const statuses = [
                { input: 'draft', expected: 'Draft' },
                { input: 'scheduled', expected: 'Scheduled' },
                { input: 'executing', expected: 'Active' },
                { input: 'completed', expected: 'Completed' },
                { input: 'paused', expected: 'Paused' },
                { input: 'cancelled', expected: 'Cancelled' }
            ];

            for (const { input, expected } of statuses) {
                resetNotionMock();
                global.fetch = createNotionFetchMock() as typeof fetch;

                const campaign = createMockCampaign({ status: input as any });
                setNotionPageNotFound();
                setNotionCreatePageResponse('page-id');

                await syncCampaignToNotion(campaign, mockConfig);

                const createCall = findNotionApiCall('POST', '/pages');
                expect(createCall!.body.properties['Status'].select.name).toBe(expected);
            }
        });

        it('should handle null/undefined values', async () => {
            const campaign = createMockCampaign({
                executed_at: undefined,
                analytics: undefined
            });

            setNotionPageNotFound();
            setNotionCreatePageResponse('page-id');

            // Should not throw
            await expect(syncCampaignToNotion(campaign, mockConfig)).resolves.toBeDefined();
        });
    });
});
