/**
 * Unit Tests for Claude API Client
 *
 * Tests:
 * - generateCampaignInsights
 * - buildPrompt (via generateCampaignInsights)
 * - parseClaudeResponse (via generateCampaignInsights)
 * - generateCampaignVariants
 * - saveInsightsToAnalysis
 */

import { Timestamp } from 'firebase-admin/firestore';
import {
    mockAdmin,
    resetMocks as resetFirestoreMocks,
    setMockDocument,
    mockCalls,
    createMockTimestamp
} from '../mocks/firestore.mock';
import {
    resetClaudeMock,
    setClaudeInsightsResponse,
    setClaudeVariantsResponse,
    setClaudeErrorResponse,
    setClaudeMalformedResponse,
    createClaudeFetchMock,
    claudeApiCalls,
    verifyApiKeyUsed
} from '../mocks/claude.mock';

// Mock firebase-admin
jest.mock('firebase-admin', () => mockAdmin);

// Store original fetch
const originalFetch = global.fetch;

// Import after mocking
import {
    generateCampaignInsights,
    generateCampaignVariants,
    saveInsightsToAnalysis
} from '../../src/integrations/claude/client';
import { CampaignDocument, CampaignAnalysisDocument } from '../../src/types/campaigns';

describe('Claude API Client', () => {
    beforeEach(() => {
        resetFirestoreMocks();
        resetClaudeMock();
        // Set up fetch mock
        global.fetch = createClaudeFetchMock() as typeof fetch;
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
            title: 'Check out our new AI features!',
            body: 'Discover smarter typing with WittyKeys.',
            cta_text: 'Try Now'
        },
        channels: { fcm: { enabled: true } },
        scheduling: { send_immediately: true },
        created_at: createMockTimestamp(),
        created_by: 'test',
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
            unsubscribe_rate: 0.005,
            total_revenue: 499.50
        },
        segment_analysis: [
            {
                segment_id: 'segment-1',
                segment_name: 'High Activation',
                size: 500,
                open_rate: 0.40,
                click_rate: 0.15,
                conversion_rate: 0.08,
                performance_ranking: 1
            },
            {
                segment_id: 'segment-2',
                segment_name: 'Low Activation',
                size: 500,
                open_rate: 0.30,
                click_rate: 0.09,
                conversion_rate: 0.02,
                performance_ranking: 2
            }
        ],
        ...overrides
    });

    describe('generateCampaignInsights', () => {
        it('should successfully generate insights from Claude API', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setClaudeInsightsResponse({
                executive_summary: 'Campaign exceeded expectations with 35% open rate.',
                key_findings: ['High engagement from power users', 'CTA performed well'],
                what_worked: 'Clear value proposition in messaging',
                what_didnt_work: 'Low engagement from dormant segment',
                recommendations: ['Target more active users', 'A/B test CTA copy'],
                next_campaign_hypothesis: 'Testing urgency messaging may improve conversions'
            });

            const result = await generateCampaignInsights(campaign, analysis, 'test-api-key');

            expect(result.executive_summary).toBe('Campaign exceeded expectations with 35% open rate.');
            expect(result.key_findings).toHaveLength(2);
            expect(result.what_worked).toBe('Clear value proposition in messaging');
            expect(result.recommendations).toHaveLength(2);
            expect(result.analyzed_at).toBeDefined();
        });

        it('should build correct prompt with campaign and metrics data', async () => {
            const campaign = createMockCampaign({ name: 'Spring Promo' });
            const analysis = createMockAnalysis();

            setClaudeInsightsResponse({});

            await generateCampaignInsights(campaign, analysis, 'test-api-key');

            // Verify the API was called
            expect(claudeApiCalls.length).toBe(1);

            // Check the request body
            const requestBody = claudeApiCalls[0].body;
            expect(requestBody.model).toBe('claude-3-haiku-20240307');
            expect(requestBody.max_tokens).toBe(1500);

            // Check the prompt contains campaign info
            const prompt = requestBody.messages[0].content;
            expect(prompt).toContain('Spring Promo');
            expect(prompt).toContain('marketing');
            expect(prompt).toContain('Check out our new AI features!');
            expect(prompt).toContain('1,000'); // Total sent formatted
            expect(prompt).toContain('35.0%'); // Open rate
            expect(prompt).toContain('12.0%'); // Click rate
        });

        it('should include segment performance in prompt', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setClaudeInsightsResponse({});

            await generateCampaignInsights(campaign, analysis, 'test-api-key');

            const prompt = claudeApiCalls[0].body.messages[0].content;
            expect(prompt).toContain('High Activation');
            expect(prompt).toContain('Low Activation');
            expect(prompt).toContain('40.0% open');
            expect(prompt).toContain('15.0% click');
        });

        it('should include API key in headers', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setClaudeInsightsResponse({});

            await generateCampaignInsights(campaign, analysis, 'my-secret-key');

            expect(verifyApiKeyUsed('my-secret-key')).toBe(true);
            expect(claudeApiCalls[0].headers['anthropic-version']).toBe('2023-06-01');
        });

        it('should handle API error responses', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setClaudeErrorResponse(401, 'Invalid API key');

            await expect(generateCampaignInsights(campaign, analysis, 'bad-key'))
                .rejects.toThrow('Claude API error: 401');
        });

        it('should handle 500 server error', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setClaudeErrorResponse(500, 'Internal server error');

            await expect(generateCampaignInsights(campaign, analysis, 'test-key'))
                .rejects.toThrow('Claude API error: 500');
        });

        it('should handle malformed JSON in response (returns fallback)', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setClaudeMalformedResponse();

            const result = await generateCampaignInsights(campaign, analysis, 'test-key');

            // Should return fallback values
            expect(result.executive_summary).toContain('AI analysis could not be parsed');
            expect(result.key_findings).toContain('Analysis parsing failed');
            expect(result.recommendations).toContain('Review metrics manually');
        });

        it('should include timestamp in returned insights', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            setClaudeInsightsResponse({});

            const result = await generateCampaignInsights(campaign, analysis, 'test-key');

            expect(result.analyzed_at).toBeDefined();
            expect(result.analyzed_at instanceof Timestamp).toBe(true);
        });

        it('should handle response with extra text around JSON', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            // Set a response that has text before and after the JSON
            global.fetch = jest.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    content: [{
                        text: 'Here is my analysis:\n\n{"executive_summary": "Great campaign!", "key_findings": ["Finding 1"], "what_worked": "Good CTA", "what_didnt_work": "Timing", "recommendations": ["Rec 1"], "next_campaign_hypothesis": "Test hypothesis"}\n\nLet me know if you have questions.'
                    }]
                })
            }) as typeof fetch;

            const result = await generateCampaignInsights(campaign, analysis, 'test-key');

            expect(result.executive_summary).toBe('Great campaign!');
            expect(result.what_worked).toBe('Good CTA');
        });

        it('should handle missing fields gracefully', async () => {
            const campaign = createMockCampaign();
            const analysis = createMockAnalysis();

            // Response with only some fields
            global.fetch = jest.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    content: [{
                        text: '{"executive_summary": "Summary only"}'
                    }]
                })
            }) as typeof fetch;

            const result = await generateCampaignInsights(campaign, analysis, 'test-key');

            expect(result.executive_summary).toBe('Summary only');
            expect(result.key_findings).toEqual([]);
            expect(result.what_worked).toBe('Not determined');
            expect(result.recommendations).toEqual([]);
        });
    });

    describe('generateCampaignVariants', () => {
        const baseContent = {
            title: 'Try AI Typing',
            body: 'Experience smarter keyboard',
            cta_text: 'Get Started'
        };

        it('should generate two variants with hypothesis', async () => {
            setClaudeVariantsResponse({
                variant_a: { title: 'Unlock AI Magic', body: 'Smart typing awaits', cta_text: 'Try Free' },
                variant_b: { title: 'Limited Offer!', body: 'AI features expiring', cta_text: 'Act Now' },
                hypothesis: 'Value vs urgency messaging test'
            });

            const result = await generateCampaignVariants(
                baseContent,
                'marketing',
                'High Activation',
                'test-key'
            );

            expect(result.variant_a).toBeDefined();
            expect(result.variant_b).toBeDefined();
            expect(result.hypothesis).toBe('Value vs urgency messaging test');
            expect(result.variant_a.title).toBe('Unlock AI Magic');
            expect(result.variant_b.title).toBe('Limited Offer!');
        });

        it('should handle API errors gracefully', async () => {
            setClaudeErrorResponse(429, 'Rate limit exceeded');

            await expect(generateCampaignVariants(
                baseContent,
                'marketing',
                'High Activation',
                'test-key'
            )).rejects.toThrow('Claude API error: 429');
        });

        it('should include campaign context in prompt', async () => {
            setClaudeVariantsResponse({});

            await generateCampaignVariants(
                baseContent,
                'retention',
                'Dormant Users',
                'test-key'
            );

            const prompt = claudeApiCalls[0].body.messages[0].content;
            expect(prompt).toContain('retention');
            expect(prompt).toContain('Dormant Users');
            expect(prompt).toContain('Try AI Typing');
        });
    });

    describe('saveInsightsToAnalysis', () => {
        it('should update Firestore document correctly', async () => {
            const insights = {
                executive_summary: 'Great campaign',
                key_findings: ['Finding 1'],
                what_worked: 'Good timing',
                what_didnt_work: 'Low reach',
                recommendations: ['Rec 1'],
                next_campaign_hypothesis: 'Test hypothesis',
                analyzed_at: createMockTimestamp()
            };

            setMockDocument('campaign_analysis', 'analysis-1', { campaign_id: 'campaign-1' });

            await saveInsightsToAnalysis('analysis-1', insights);

            // Verify update was called
            expect(mockCalls.update.length).toBe(1);
            expect(mockCalls.update[0].data.ai_insights).toEqual(insights);
        });
    });
});
