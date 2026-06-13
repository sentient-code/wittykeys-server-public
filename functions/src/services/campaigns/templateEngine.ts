/**
 * WittyKeys Campaign Automation Engine - Template Engine
 *
 * Handles campaign template management and personalization:
 * - Template CRUD operations
 * - Variable substitution
 * - Multi-language support
 */

import * as admin from 'firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import { CampaignTemplateDocument, CampaignType } from '../../types/campaigns';

// Lazy initialization to avoid module-level Firebase access
function getDb(): FirebaseFirestore.Firestore {
    return admin.firestore();
}

// ============================================================================
// TEMPLATE CRUD OPERATIONS
// ============================================================================

/**
 * Get all active templates
 */
export async function getActiveTemplates(): Promise<CampaignTemplateDocument[]> {
    console.log('[TemplateEngine] Fetching active templates...');

    const snapshot = await getDb().collection('campaign_templates')
        .where('is_active', '==', true)
        .orderBy('created_at', 'desc')
        .get();

    return snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
    } as CampaignTemplateDocument));
}

/**
 * Get templates by category
 */
export async function getTemplatesByCategory(category: CampaignType): Promise<CampaignTemplateDocument[]> {
    console.log(`[TemplateEngine] Fetching templates for category: ${category}`);

    const snapshot = await getDb().collection('campaign_templates')
        .where('is_active', '==', true)
        .where('category', '==', category)
        .get();

    return snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
    } as CampaignTemplateDocument));
}

/**
 * Get a specific template by ID
 */
export async function getTemplate(templateId: string): Promise<CampaignTemplateDocument | null> {
    const doc = await getDb().collection('campaign_templates').doc(templateId).get();

    if (!doc.exists) {
        return null;
    }

    return { id: doc.id, ...doc.data() } as CampaignTemplateDocument;
}

/**
 * Create a new template
 */
export async function createTemplate(
    template: Omit<CampaignTemplateDocument, 'id' | 'created_at' | 'updated_at' | 'performance'>
): Promise<string> {
    console.log(`[TemplateEngine] Creating template: ${template.name}`);

    const now = Timestamp.now();
    const docRef = await getDb().collection('campaign_templates').add({
        ...template,
        performance: {
            usage_count: 0,
            avg_open_rate: 0,
            avg_click_rate: 0
        },
        created_at: now,
        updated_at: now
    });

    console.log(`[TemplateEngine] Template created: ${docRef.id}`);
    return docRef.id;
}

// ============================================================================
// PERSONALIZATION
// ============================================================================

/**
 * Render a template with variable substitution
 */
export function renderTemplate(
    template: string,
    variables: Record<string, string>
): string {
    let rendered = template;

    for (const [key, value] of Object.entries(variables)) {
        const regex = new RegExp(`\\{\\{${key}\\}\\}`, 'g');
        rendered = rendered.replace(regex, value);
    }

    return rendered;
}

/**
 * Render full campaign content from a template
 */
export function renderCampaignContent(
    template: CampaignTemplateDocument,
    variables: Record<string, string>
): {
    title: string;
    body: string;
    cta_text?: string;
    cta_link?: string;
    email_subject?: string;
    email_body?: string;
} {
    console.log(`[TemplateEngine] Rendering template: ${template.name}`);

    return {
        title: renderTemplate(template.content.title_template, variables),
        body: renderTemplate(template.content.body_template, variables),
        cta_text: template.content.cta_text_template
            ? renderTemplate(template.content.cta_text_template, variables)
            : undefined,
        cta_link: template.content.cta_link_template
            ? renderTemplate(template.content.cta_link_template, variables)
            : undefined,
        email_subject: template.content.email_subject
            ? renderTemplate(template.content.email_subject, variables)
            : undefined,
        email_body: template.content.email_body_html
            ? renderTemplate(template.content.email_body_html, variables)
            : undefined
    };
}

// ============================================================================
// INITIAL TEMPLATES SEEDING
// ============================================================================

/**
 * Predefined campaign templates for WittyKeys
 */
export const INITIAL_TEMPLATES: Omit<CampaignTemplateDocument, 'id' | 'created_at' | 'updated_at' | 'performance'>[] = [
    {
        name: 'Tutorial Completion Nudge',
        category: 'onboarding',
        description: 'Encourage users who started but did not complete the tutorial',
        content: {
            title_template: 'Complete your WittyKeys setup 🚀',
            body_template: 'You\'re almost there! Finish the tutorial to unlock smart replies and AI-powered typing.',
            cta_text_template: 'Continue Tutorial',
            cta_link_template: 'wittykeys://tutorial?step={{tutorial_step}}'
        },
        variables: ['tutorial_step'],
        is_active: true,
        tags: ['onboarding', 'tutorial', 'activation']
    },
    {
        name: 'First AI Feature Discovery',
        category: 'onboarding',
        description: 'Introduce AI features to users who completed tutorial but haven\'t used AI',
        content: {
            title_template: 'Try your first smart reply ✨',
            body_template: 'Open any chat and tap the magic wand to generate the perfect reply instantly!',
            cta_text_template: 'Try Now',
            cta_link_template: 'wittykeys://demo?feature=smart_reply'
        },
        variables: [],
        is_active: true,
        tags: ['onboarding', 'feature-discovery', 'ai']
    },
    {
        name: 'Dormant User Win-Back',
        category: 'retention',
        description: 'Re-engage users inactive for 7-14 days',
        content: {
            title_template: 'We miss you! 👋',
            body_template: 'WittyKeys has new features waiting for you. Smart replies just got smarter!',
            cta_text_template: 'See What\'s New',
            cta_link_template: 'wittykeys://whatsnew'
        },
        variables: [],
        is_active: true,
        tags: ['retention', 'win-back', 'dormant']
    },
    {
        name: 'Free Trial Running Low',
        category: 'marketing',
        description: 'Notify users when free trial tokens are below 20%',
        content: {
            title_template: 'Only {{tokens_remaining}} tokens left! ⚡',
            body_template: 'Upgrade to Premium for unlimited AI replies and never miss the perfect message.',
            cta_text_template: 'Upgrade Now',
            cta_link_template: 'wittykeys://premium'
        },
        variables: ['tokens_remaining'],
        is_active: true,
        tags: ['monetization', 'upsell', 'free-trial']
    },
    {
        name: 'Free Trial Exhausted',
        category: 'marketing',
        description: 'Convert users who have exhausted their free trial',
        content: {
            title_template: 'Your free tokens are used up 😢',
            body_template: 'Don\'t lose your smart typing superpower! Upgrade to Premium for unlimited AI replies.',
            cta_text_template: 'Go Premium',
            cta_link_template: 'wittykeys://premium?source=trial_exhausted'
        },
        variables: [],
        is_active: true,
        tags: ['monetization', 'conversion', 'free-trial']
    },
    {
        name: 'Power User Appreciation',
        category: 'retention',
        description: 'Thank power users and encourage advocacy',
        content: {
            title_template: 'You\'re a WittyKeys superstar! 🌟',
            body_template: 'You\'ve used AI replies {{ai_use_count}} times! Share the magic with friends and get 1 month free.',
            cta_text_template: 'Invite Friends',
            cta_link_template: 'wittykeys://referral'
        },
        variables: ['ai_use_count'],
        is_active: true,
        tags: ['retention', 'advocacy', 'referral']
    },
    {
        name: 'Churned Subscriber Win-Back',
        category: 'reactivation',
        description: 'Win back users whose subscription expired',
        content: {
            title_template: 'We want you back! 💫',
            body_template: 'Your Premium expired but we\'ve saved your settings. Come back with 30% off!',
            cta_text_template: 'Resubscribe & Save',
            cta_link_template: 'wittykeys://premium?offer=winback30'
        },
        variables: [],
        is_active: true,
        tags: ['reactivation', 'win-back', 'discount']
    },
    {
        name: 'NPS Survey Request',
        category: 'survey',
        description: 'Request NPS feedback from active users',
        content: {
            title_template: 'Quick question! ❓',
            body_template: 'How likely are you to recommend WittyKeys to a friend? Tap to rate (30 seconds)',
            cta_text_template: 'Rate Now',
            cta_link_template: 'wittykeys://survey?type=nps'
        },
        variables: [],
        is_active: true,
        tags: ['survey', 'nps', 'feedback']
    },
    {
        name: 'Feature Feedback Request',
        category: 'survey',
        description: 'Collect feedback on specific features',
        content: {
            title_template: 'How\'s {{feature_name}}? 🤔',
            body_template: 'We\'d love your quick feedback on {{feature_name}}. Help us make it better!',
            cta_text_template: 'Share Feedback',
            cta_link_template: 'wittykeys://survey?type=feature&feature={{feature_id}}'
        },
        variables: ['feature_name', 'feature_id'],
        is_active: true,
        tags: ['survey', 'feature-feedback']
    },
    {
        name: 'New Feature Announcement',
        category: 'marketing',
        description: 'Announce new features to all users',
        content: {
            title_template: 'New: {{feature_name}} is here! 🎉',
            body_template: '{{feature_description}} Try it now!',
            cta_text_template: 'Try {{feature_name}}',
            cta_link_template: 'wittykeys://feature/{{feature_id}}'
        },
        variables: ['feature_name', 'feature_description', 'feature_id'],
        is_active: true,
        tags: ['marketing', 'feature-launch', 'announcement']
    }
];

/**
 * Initialize default templates in Firestore
 */
export async function initializeDefaultTemplates(): Promise<void> {
    console.log('[TemplateEngine] Initializing default templates...');

    const batch = getDb().batch();
    const now = Timestamp.now();

    for (const template of INITIAL_TEMPLATES) {
        const docRef = getDb().collection('campaign_templates').doc();
        batch.set(docRef, {
            ...template,
            performance: {
                usage_count: 0,
                avg_open_rate: 0,
                avg_click_rate: 0
            },
            created_at: now,
            updated_at: now
        });
    }

    await batch.commit();
    console.log(`[TemplateEngine] Initialized ${INITIAL_TEMPLATES.length} default templates`);
}

/**
 * Update template performance metrics
 */
export async function updateTemplatePerformance(
    templateId: string,
    openRate: number,
    clickRate: number
): Promise<void> {
    const templateRef = getDb().collection('campaign_templates').doc(templateId);
    const doc = await templateRef.get();

    if (!doc.exists) {
        console.warn(`[TemplateEngine] Template not found: ${templateId}`);
        return;
    }

    const template = doc.data() as CampaignTemplateDocument;
    const usageCount = (template.performance?.usage_count || 0) + 1;

    // Calculate running average
    const prevOpenRate = template.performance?.avg_open_rate || 0;
    const prevClickRate = template.performance?.avg_click_rate || 0;

    const newAvgOpenRate = ((prevOpenRate * (usageCount - 1)) + openRate) / usageCount;
    const newAvgClickRate = ((prevClickRate * (usageCount - 1)) + clickRate) / usageCount;

    await templateRef.update({
        'performance.usage_count': usageCount,
        'performance.avg_open_rate': Math.round(newAvgOpenRate * 1000) / 1000,
        'performance.avg_click_rate': Math.round(newAvgClickRate * 1000) / 1000,
        updated_at: Timestamp.now()
    });

    console.log(`[TemplateEngine] Updated performance for template: ${templateId}`);
}
