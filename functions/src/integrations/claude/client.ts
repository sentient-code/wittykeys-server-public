/**
 * WittyKeys Campaign Automation Engine - Claude API Integration
 *
 * Uses Claude AI to analyze campaign performance and generate insights:
 * - Executive summary
 * - Key findings
 * - What worked / what didn't
 * - Recommendations for next campaigns
 */

import { Timestamp } from 'firebase-admin/firestore';
import * as admin from 'firebase-admin';
import { CampaignDocument, CampaignAnalysisDocument } from '../../types/campaigns';

// Lazy initialization to avoid module-level Firebase access
function getDb(): FirebaseFirestore.Firestore {
    return admin.firestore();
}

// Claude API Configuration (set via Firebase config)
const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';

// ============================================================================
// TYPE DEFINITIONS
// ============================================================================

interface AIInsights {
    executive_summary: string;
    key_findings: string[];
    what_worked: string;
    what_didnt_work: string;
    recommendations: string[];
    next_campaign_hypothesis: string;
}

interface AIInsightsWithTimestamp extends AIInsights {
    analyzed_at: Timestamp;
}

// ============================================================================
// CAMPAIGN ANALYSIS
// ============================================================================

/**
 * Generate AI insights for a campaign using Claude
 */
export async function generateCampaignInsights(
    campaign: CampaignDocument,
    analysis: CampaignAnalysisDocument,
    claudeApiKey: string
): Promise<AIInsightsWithTimestamp> {
    console.log(`[ClaudeClient] Generating insights for campaign: ${campaign.name}`);

    const prompt = buildAnalysisPrompt(campaign, analysis);

    try {
        const response = await fetch(CLAUDE_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': claudeApiKey,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model: 'claude-3-haiku-20240307',
                max_tokens: 1500,
                messages: [
                    {
                        role: 'user',
                        content: prompt
                    }
                ]
            })
        });

        if (!response.ok) {
            const errorText = await response.text();
            console.error('[ClaudeClient] API error:', response.status, errorText);
            throw new Error(`Claude API error: ${response.status}`);
        }

        const result = await response.json();
        const content = result.content?.[0]?.text || '';

        // Parse the structured response
        const insights = parseClaudeResponse(content);

        console.log('[ClaudeClient] Insights generated successfully');
        return {
            executive_summary: insights.executive_summary,
            key_findings: insights.key_findings,
            what_worked: insights.what_worked,
            what_didnt_work: insights.what_didnt_work,
            recommendations: insights.recommendations,
            next_campaign_hypothesis: insights.next_campaign_hypothesis,
            analyzed_at: Timestamp.now()
        };

    } catch (error) {
        console.error('[ClaudeClient] Error generating insights:', error);
        throw error;
    }
}

/**
 * Build the analysis prompt for Claude
 */
function buildAnalysisPrompt(
    campaign: CampaignDocument,
    analysis: CampaignAnalysisDocument
): string {
    const metrics = analysis.metrics;
    const segmentPerf = analysis.segment_analysis || [];

    // Format segment performance
    const segmentText = segmentPerf.map(s =>
        `- ${s.segment_name}: ${(s.open_rate * 100).toFixed(1)}% open, ${(s.click_rate * 100).toFixed(1)}% click, ${(s.conversion_rate * 100).toFixed(1)}% conversion (${s.size} users)`
    ).join('\n');

    return `You are a marketing analytics expert analyzing a mobile app campaign for WittyKeys, an AI-powered keyboard app.

## Campaign Details
- **Name**: ${campaign.name}
- **Type**: ${campaign.type}
- **Content**: "${campaign.content.title}" / "${campaign.content.body}"
- **CTA**: ${campaign.content.cta_text || 'None'}

## Performance Metrics
- **Total Sent**: ${metrics.total_sent.toLocaleString()}
- **Delivery Rate**: ${(metrics.delivery_rate * 100).toFixed(1)}%
- **Open Rate**: ${(metrics.open_rate * 100).toFixed(1)}%
- **Click Rate**: ${(metrics.click_rate * 100).toFixed(1)}%
- **Click-Through Rate** (opens to clicks): ${(metrics.click_through_rate * 100).toFixed(1)}%
- **Conversion Rate**: ${(metrics.conversion_rate * 100).toFixed(1)}%
- **Unsubscribe Rate**: ${(metrics.unsubscribe_rate * 100).toFixed(2)}%
${metrics.total_revenue ? `- **Revenue**: $${metrics.total_revenue.toFixed(2)}` : ''}

## Segment Performance
${segmentText || 'No segment breakdown available'}

## Industry Benchmarks (Mobile App Push)
- Average Open Rate: 25-40%
- Average Click Rate: 5-15%
- Average Conversion Rate: 1-5%

---

Please provide a structured analysis in the following JSON format (output ONLY valid JSON, no markdown):

{
  "executive_summary": "2-3 sentence summary of overall campaign performance",
  "key_findings": ["finding 1", "finding 2", "finding 3"],
  "what_worked": "What aspects of this campaign performed well and why",
  "what_didnt_work": "What aspects underperformed and potential reasons",
  "recommendations": ["recommendation 1", "recommendation 2", "recommendation 3"],
  "next_campaign_hypothesis": "A specific hypothesis to test in the next campaign based on this data"
}`;
}

/**
 * Parse Claude's response into structured insights
 */
function parseClaudeResponse(content: string): AIInsights {
    try {
        // Try to extract JSON from the response
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
            throw new Error('No JSON found in response');
        }

        const parsed = JSON.parse(jsonMatch[0]);

        return {
            executive_summary: parsed.executive_summary || 'Analysis unavailable',
            key_findings: Array.isArray(parsed.key_findings) ? parsed.key_findings : [],
            what_worked: parsed.what_worked || 'Not determined',
            what_didnt_work: parsed.what_didnt_work || 'Not determined',
            recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations : [],
            next_campaign_hypothesis: parsed.next_campaign_hypothesis || 'More data needed'
        };

    } catch (error) {
        console.error('[ClaudeClient] Failed to parse response:', error);

        // Return a fallback structure
        return {
            executive_summary: 'AI analysis could not be parsed. Please review metrics manually.',
            key_findings: ['Analysis parsing failed'],
            what_worked: 'Manual review required',
            what_didnt_work: 'Manual review required',
            recommendations: ['Review metrics manually', 'Retry analysis'],
            next_campaign_hypothesis: 'Insufficient data for hypothesis'
        };
    }
}

// ============================================================================
// VARIANT GENERATION
// ============================================================================

/**
 * Generate A/B test variants using Claude
 */
export async function generateCampaignVariants(
    baseContent: { title: string; body: string; cta_text?: string },
    campaignType: string,
    targetSegment: string,
    claudeApiKey: string
): Promise<{
    variant_a: { title: string; body: string; cta_text?: string };
    variant_b: { title: string; body: string; cta_text?: string };
    hypothesis: string;
}> {
    console.log('[ClaudeClient] Generating campaign variants...');

    const prompt = `You are a mobile marketing copywriter for WittyKeys, an AI-powered keyboard app.

## Base Campaign Content
- **Title**: ${baseContent.title}
- **Body**: ${baseContent.body}
${baseContent.cta_text ? `- **CTA**: ${baseContent.cta_text}` : ''}

## Context
- Campaign Type: ${campaignType}
- Target Segment: ${targetSegment}

## Task
Generate two A/B test variants with different approaches. Output ONLY valid JSON:

{
  "variant_a": {
    "title": "Variant A title (max 50 chars)",
    "body": "Variant A body (max 150 chars)",
    "cta_text": "Variant A CTA (max 20 chars)"
  },
  "variant_b": {
    "title": "Variant B title (max 50 chars)",
    "body": "Variant B body (max 150 chars)",
    "cta_text": "Variant B CTA (max 20 chars)"
  },
  "hypothesis": "What we're testing and expected winner"
}

Guidelines:
- Variant A: Focus on benefit/value proposition
- Variant B: Focus on urgency/scarcity or emotional appeal
- Keep messaging consistent with app's friendly, helpful tone
- Include relevant emojis sparingly`;

    try {
        const response = await fetch(CLAUDE_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': claudeApiKey,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model: 'claude-3-haiku-20240307',
                max_tokens: 800,
                messages: [{ role: 'user', content: prompt }]
            })
        });

        if (!response.ok) {
            throw new Error(`Claude API error: ${response.status}`);
        }

        const result = await response.json();
        const content = result.content?.[0]?.text || '';

        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
            throw new Error('No JSON in response');
        }

        return JSON.parse(jsonMatch[0]);

    } catch (error) {
        console.error('[ClaudeClient] Error generating variants:', error);
        throw error;
    }
}

// ============================================================================
// SAVE INSIGHTS TO FIRESTORE
// ============================================================================

/**
 * Update analysis document with AI insights
 */
export async function saveInsightsToAnalysis(
    analysisId: string,
    insights: CampaignAnalysisDocument['ai_insights']
): Promise<void> {
    await getDb().collection('campaign_analysis').doc(analysisId).update({
        ai_insights: insights
    });

    console.log(`[ClaudeClient] Insights saved to analysis: ${analysisId}`);
}
