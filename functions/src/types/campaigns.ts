/**
 * WittyKeys Campaign Automation Engine - Type Definitions
 *
 * Firestore collection schemas for:
 * - campaigns/
 * - campaign_segments/
 * - campaign_events/
 * - campaign_templates/
 * - campaign_analysis/
 * - user_communication_preferences/
 */

import { Timestamp } from 'firebase-admin/firestore';

// ============================================================================
// ENUMS & CONSTANTS
// ============================================================================

export type CampaignType =
    | 'retention'      // Re-engage dormant users
    | 'marketing'      // Attract new users / conversions
    | 'survey'         // Collect feedback
    | 'onboarding'     // Help new users activate
    | 'reactivation';  // Win back churned users

export type CampaignStatus =
    | 'draft'          // Being created
    | 'scheduled'      // Approved, waiting for send time
    | 'executing'      // Currently sending
    | 'completed'      // Finished sending
    | 'paused'         // Temporarily stopped
    | 'cancelled';     // Permanently stopped

export type DeliveryChannel = 'fcm' | 'email' | 'whatsapp';

export type CampaignEventType =
    | 'sent'           // Message dispatched
    | 'delivered'      // Confirmed delivery
    | 'bounced'        // Delivery failed
    | 'failed'         // Send failed
    | 'opened'         // User opened message
    | 'clicked'        // User clicked CTA
    | 'dismissed'      // User dismissed notification
    | 'converted'      // User completed target action
    | 'unsubscribed'   // User opted out
    | 'spam_reported'; // User marked as spam

export type SegmentType =
    | 'activation'     // Based on onboarding progress
    | 'retention'      // Based on activity recency
    | 'monetization'   // Based on subscription status
    | 'engagement';    // Based on feature usage

export type SegmentOperator =
    | '==' | '!=' | '>' | '<' | '>=' | '<='
    | 'in' | 'not_in' | 'contains' | 'array_contains';

// ============================================================================
// SURVEY TYPES (Build 6.3 - In-App Surveys)
// ============================================================================

export type SurveyType = 'nps' | 'feature_feedback' | 'satisfaction' | 'custom';

export interface SurveyResponseDocument {
    id?: string;
    user_id: string;
    survey_type: SurveyType;

    // NPS Survey fields
    nps_score?: number;           // 0-10 for NPS surveys

    // Feature Feedback fields
    feature_id?: string;
    feature_rating?: number;      // 1-5 stars

    // Common fields
    free_text?: string;           // Open-ended feedback
    sentiment?: 'positive' | 'neutral' | 'negative';  // Derived from analysis

    // Campaign link (if triggered by a campaign)
    triggered_by_campaign_id?: string;
    campaign_deep_link?: string;

    // Metadata
    app_version: string;
    timestamp: Timestamp;
    device_info?: {
        manufacturer?: string;
        model?: string;
        os_version?: string;
    };

    // For analytics
    days_since_install?: number;
    total_ai_uses?: number;
    subscription_status?: string;
}

export interface SurveyAggregation {
    survey_type: SurveyType;
    period_start: Timestamp;
    period_end: Timestamp;

    // NPS Metrics
    nps_score?: number;           // Calculated: %Promoters - %Detractors
    promoters_count?: number;     // Score 9-10
    passives_count?: number;      // Score 7-8
    detractors_count?: number;    // Score 0-6

    // General Metrics
    total_responses: number;
    avg_rating?: number;
    sentiment_breakdown: {
        positive: number;
        neutral: number;
        negative: number;
    };

    // Common themes (from AI analysis)
    common_themes?: string[];
    key_insights?: string[];
}

// ============================================================================
// CAMPAIGN DOCUMENT (campaigns/)
// ============================================================================

export interface CampaignDocument {
    // Metadata
    id?: string;
    name: string;
    type: CampaignType;
    status: CampaignStatus;
    description?: string;
    created_at: Timestamp;
    created_by: string;
    scheduled_at?: Timestamp;
    executed_at?: Timestamp;
    completed_at?: Timestamp;

    // Audience Targeting
    audience: {
        segment_ids: string[];        // References to campaign_segments
        total_size: number;           // Calculated audience size
        filters?: Record<string, any>; // Additional filtering
        exclude_recently_messaged_days?: number;
    };

    // Content
    content: {
        title: string;
        body: string;
        cta_text?: string;
        cta_deep_link?: string;
        image_url?: string;
        template_id?: string;         // Reference to campaign_templates
        personalization_fields?: string[];
    };

    // A/B Testing Variants
    variants?: CampaignVariant[];

    // Channel Configuration
    channels: {
        fcm?: FCMChannelConfig;
        email?: EmailChannelConfig;
        whatsapp?: WhatsAppChannelConfig;
    };

    // Scheduling
    scheduling: {
        send_immediately: boolean;
        scheduled_send_time?: Timestamp;
        timezone?: string;
        stagger_enabled?: boolean;
        stagger_interval_seconds?: number;
        send_window_start?: number;   // Hour (0-23)
        send_window_end?: number;     // Hour (0-23)
    };

    // Performance Goals
    performance_goals?: {
        target_open_rate?: number;    // 0-1
        target_click_rate?: number;   // 0-1
        target_conversion_rate?: number;
    };

    // Analytics (Updated after campaign)
    analytics?: CampaignAnalytics;

    // Notion Integration
    notion_page_id?: string;          // Linked Notion page ID
    notion_synced_at?: Timestamp;     // Last sync time

    // Approval tracking
    updated_at?: Timestamp;
    approved_at?: Timestamp;
    approved_by?: string;
}

export interface CampaignVariant {
    variant_id: string;
    title: string;
    body: string;
    cta_text?: string;
    percentage: number;               // Traffic allocation (0-100)
}

export interface FCMChannelConfig {
    enabled: boolean;
    priority?: 'high' | 'normal';
    time_to_live?: number;            // Seconds
}

export interface EmailChannelConfig {
    enabled: boolean;
    from_name?: string;
    from_email?: string;
    reply_to?: string;
    subject?: string;
}

export interface WhatsAppChannelConfig {
    enabled: boolean;
    template_id?: string;             // WhatsApp approved template
    template_params?: Record<string, string>;
}

export interface CampaignAnalytics {
    total_sent: number;
    total_delivered: number;
    total_bounced: number;
    total_opened: number;
    total_clicked: number;
    total_converted: number;
    unsubscribe_count: number;
    spam_report_count: number;
    estimated_revenue?: number;
    roi_multiple?: number;
    last_updated: Timestamp;
}

// ============================================================================
// SEGMENT DOCUMENT (campaign_segments/)
// ============================================================================

export interface SegmentDocument {
    id?: string;
    name: string;
    type: SegmentType;
    description?: string;

    // Segment Rules
    definition: {
        criteria: SegmentCriterion[];
        recency_filter?: {
            last_active_within_days?: number;
            min_days_since_install?: number;
            max_days_since_install?: number;
        };
        exclude_recently_messaged_days?: number;
    };

    // Computed Stats (Updated by daily refresh)
    stats: {
        total_users: number;
        percentage_of_total: number;
        last_computed_at: Timestamp;
        growth_trend_percent?: number;  // Week-over-week
        avg_activation_score?: number;
        avg_ai_feature_usage?: number;
    };

    // Campaign Performance for this Segment
    campaign_performance?: {
        campaigns_targeted: number;
        avg_open_rate: number;
        avg_click_rate: number;
        avg_conversion_rate: number;
        best_campaign_id?: string;
    };

    created_at: Timestamp;
    updated_at: Timestamp;
    is_active: boolean;
}

export interface SegmentCriterion {
    field: string;                    // e.g., 'subscription_status', 'activation_score'
    operator: SegmentOperator;
    value: any;
    logic?: 'AND' | 'OR';             // Combine with previous criterion
}

// ============================================================================
// CAMPAIGN EVENT DOCUMENT (campaign_events/)
// ============================================================================

export interface CampaignEventDocument {
    id?: string;

    // References
    campaign_id: string;
    user_id: string;
    segment_id?: string;
    variant_id?: string;

    // Event Details
    event_type: CampaignEventType;
    channel: DeliveryChannel;
    timestamp: Timestamp;

    // Message Data
    message_data?: {
        message_id?: string;
        title?: string;
        body?: string;
        cta_deep_link?: string;
    };

    // User Context (Snapshot at send time)
    user_context?: {
        subscription_status?: string;
        activation_score?: number;
        ai_feature_use_count?: number;
        days_since_install?: number;
        app_version?: string;
    };

    // Interaction Details
    interaction?: {
        opened_at?: Timestamp;
        time_to_open_seconds?: number;
        clicked_at?: Timestamp;
        clicked_link?: string;
        converted_at?: Timestamp;
        conversion_value?: number;
    };

    // Delivery Status
    delivery?: {
        status: 'pending' | 'delivered' | 'bounced' | 'failed';
        error_code?: string;
        error_message?: string;
    };
}

// ============================================================================
// CAMPAIGN TEMPLATE DOCUMENT (campaign_templates/)
// ============================================================================

export interface CampaignTemplateDocument {
    id?: string;
    name: string;
    category: CampaignType;
    description?: string;

    // Template Content
    content: {
        title_template: string;       // Supports {{variables}}
        body_template: string;
        cta_text_template?: string;
        cta_link_template?: string;
        email_subject?: string;
        email_body_html?: string;
    };

    // Variable definitions
    variables?: string[];             // e.g., ['firstName', 'feature_name']

    // Performance Data
    performance?: {
        usage_count: number;
        avg_open_rate: number;
        avg_click_rate: number;
        best_segment_ids?: string[];
    };

    // Metadata
    created_at: Timestamp;
    updated_at: Timestamp;
    is_active: boolean;
    tags?: string[];
}

// ============================================================================
// CAMPAIGN ANALYSIS DOCUMENT (campaign_analysis/)
// ============================================================================

export interface CampaignAnalysisDocument {
    id?: string;
    campaign_id: string;
    analysis_date: Timestamp;

    // Aggregated Metrics
    metrics: {
        total_sent: number;
        delivery_rate: number;        // 0-1
        open_rate: number;
        click_rate: number;
        click_through_rate: number;   // Opens to clicks
        conversion_rate: number;
        unsubscribe_rate: number;
        total_revenue?: number;
        roi_multiple?: number;
    };

    // Segment Breakdown
    segment_analysis?: {
        segment_id: string;
        segment_name: string;
        size: number;
        open_rate: number;
        click_rate: number;
        conversion_rate: number;
        performance_ranking: number;
    }[];

    // Variant Analysis (A/B Test Results)
    variant_analysis?: {
        variant_id: string;
        sample_size: number;
        open_rate: number;
        click_rate: number;
        conversion_rate: number;
        statistical_significance?: 'not_significant' | 'p<0.1' | 'p<0.05' | 'p<0.01';
    }[];

    // Claude AI Insights
    ai_insights?: {
        executive_summary: string;
        key_findings: string[];
        what_worked: string;
        what_didnt_work: string;
        recommendations: string[];
        next_campaign_hypothesis: string;
        analyzed_at: Timestamp;
    };

    // Notion Sync Status
    notion_synced_at?: Timestamp;
}

// ============================================================================
// USER COMMUNICATION PREFERENCES (user_communication_preferences/)
// ============================================================================

export interface UserCommunicationPreferencesDocument {
    id?: string;                      // Same as user_id
    user_id: string;

    // Channel Opt-in
    channel_preferences: {
        fcm_enabled: boolean;
        email_enabled: boolean;
        whatsapp_enabled: boolean;
        email_opt_in_date?: Timestamp;
        whatsapp_opt_in_date?: Timestamp;
    };

    // Frequency Caps
    frequency: {
        max_push_per_day?: number;
        max_email_per_week?: number;
        max_whatsapp_per_week?: number;
        quiet_hours_start?: number;   // Hour (0-23)
        quiet_hours_end?: number;
    };

    // Interaction History
    history: {
        total_campaigns_received: number;
        total_opened: number;
        total_clicked: number;
        last_campaign_date?: Timestamp;
        spam_complaints: number;
        unsubscribe_count: number;
        engagement_score: number;     // 0-100
    };

    // Suppression
    suppression?: {
        is_suppressed: boolean;
        reason?: 'spam_complaint' | 'unsubscribe' | 'hard_bounce' | 'manual';
        suppressed_at?: Timestamp;
    };

    updated_at: Timestamp;
}

// ============================================================================
// HELPER TYPES FOR FUNCTION INPUTS/OUTPUTS
// ============================================================================

export interface CreateCampaignInput {
    name: string;
    type: CampaignType;
    segment_ids: string[];
    content: {
        title: string;
        body: string;
        cta_text?: string;
        cta_deep_link?: string;
    };
    channels: {
        fcm?: { enabled: boolean };
        email?: { enabled: boolean; subject?: string };
        whatsapp?: { enabled: boolean; template_id?: string };
    };
    scheduling?: {
        send_immediately?: boolean;
        scheduled_send_time?: string;  // ISO string
    };
}

export interface CreateCampaignOutput {
    campaign_id: string;
    status: CampaignStatus;
    audience_size: number;
}

export interface ExecuteCampaignInput {
    campaign_id: string;
}

export interface ExecuteCampaignOutput {
    total_sent: number;
    channel_results: {
        fcm?: { sent: number; failed: number };
        email?: { sent: number; failed: number };
        whatsapp?: { sent: number; failed: number };
    };
}

export interface SegmentUserResult {
    user_id: string;
    segment_ids: string[];
    email?: string;
    phone?: string;
    fcm_token?: string;
}

// ============================================================================
// SEGMENT DEFINITIONS (Predefined segments)
// ============================================================================

export const PREDEFINED_SEGMENTS: Omit<SegmentDocument, 'id' | 'stats' | 'created_at' | 'updated_at'>[] = [
    {
        name: 'Tutorial Incomplete',
        type: 'activation',
        description: 'Users who started but did not complete the tutorial',
        definition: {
            criteria: [
                { field: 'tutorial_completed', operator: '==', value: false },
            ],
            recency_filter: { max_days_since_install: 7 }
        },
        is_active: true
    },
    {
        name: 'Tutorial Skipper',
        type: 'activation',
        description: 'Users who skipped the tutorial',
        definition: {
            criteria: [
                { field: 'tutorial_skipped', operator: '==', value: true },
            ]
        },
        is_active: true
    },
    {
        name: 'Dormant 7-14 Days',
        type: 'retention',
        description: 'Users inactive for 7-14 days',
        definition: {
            criteria: [],
            recency_filter: {
                last_active_within_days: 14,
                min_days_since_install: 7
            }
        },
        is_active: true
    },
    {
        name: 'Dormant 14+ Days',
        type: 'retention',
        description: 'Users inactive for more than 14 days',
        definition: {
            criteria: [],
            recency_filter: {
                last_active_within_days: 999, // Effectively no limit
                min_days_since_install: 14
            }
        },
        is_active: true
    },
    {
        name: 'High Activation',
        type: 'activation',
        description: 'Users with activation score >= 75',
        definition: {
            criteria: [
                { field: 'activation_score', operator: '>=', value: 75 },
            ]
        },
        is_active: true
    },
    {
        name: 'Low Activation',
        type: 'activation',
        description: 'Users with activation score < 50 after 3+ days',
        definition: {
            criteria: [
                { field: 'activation_score', operator: '<', value: 50 },
            ],
            recency_filter: { min_days_since_install: 3 }
        },
        is_active: true
    },
    {
        name: 'Free Trial Active',
        type: 'monetization',
        description: 'Users on free trial with tokens remaining',
        definition: {
            criteria: [
                { field: 'subscription_status', operator: '==', value: 'FREE_TRIAL' },
                { field: 'tokens_remaining', operator: '>', value: 0, logic: 'AND' },
            ]
        },
        is_active: true
    },
    {
        name: 'Free Trial Exhausted',
        type: 'monetization',
        description: 'Users who exhausted free trial tokens',
        definition: {
            criteria: [
                { field: 'tokens_remaining', operator: '<=', value: 0 },
                { field: 'subscription_status', operator: '!=', value: 'ACTIVE', logic: 'AND' },
            ]
        },
        is_active: true
    },
    {
        name: 'Churned Subscriber',
        type: 'monetization',
        description: 'Users whose subscription expired',
        definition: {
            criteria: [
                { field: 'subscription_status', operator: 'in', value: ['EXPIRED', 'CANCELED'] },
            ]
        },
        is_active: true
    },
    {
        name: 'Power User',
        type: 'engagement',
        description: 'Users with high AI feature usage (20+ uses)',
        definition: {
            criteria: [
                { field: 'ai_feature_use_count', operator: '>=', value: 20 },
            ]
        },
        is_active: true
    }
];
