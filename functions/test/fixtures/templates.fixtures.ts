/**
 * Template Test Fixtures
 */

import { CampaignTemplateDocument, CampaignType } from '../../src/types/campaigns';

export const mockTimestamp = {
    toDate: () => new Date('2026-01-30T12:00:00Z'),
    seconds: 1769954400,
    nanoseconds: 0,
};

/**
 * Creates a mock template document
 */
export function createMockTemplate(
    overrides: Partial<CampaignTemplateDocument> = {}
): CampaignTemplateDocument {
    return {
        id: 'template-001',
        name: 'Test Template',
        category: 'retention' as CampaignType,
        description: 'A test template for unit testing',
        content: {
            title_template: 'Hello {{firstName}}!',
            body_template: 'Welcome to {{appName}}, {{firstName}}!',
            cta_text_template: 'Get Started',
            cta_link_template: 'wittykeys://home?user={{userId}}',
            email_subject: '{{firstName}}, check this out!',
            email_body_html: '<h1>Hello {{firstName}}</h1><p>Welcome to {{appName}}!</p>',
        },
        variables: ['firstName', 'appName', 'userId'],
        performance: {
            usage_count: 10,
            avg_open_rate: 0.25,
            avg_click_rate: 0.08,
        },
        created_at: mockTimestamp as any,
        updated_at: mockTimestamp as any,
        is_active: true,
        tags: ['test', 'retention'],
        ...overrides,
    };
}

/**
 * Creates a minimal template (only required content fields)
 */
export function createMinimalTemplate(
    overrides: Partial<CampaignTemplateDocument> = {}
): CampaignTemplateDocument {
    return {
        id: 'template-minimal',
        name: 'Minimal Template',
        category: 'marketing' as CampaignType,
        content: {
            title_template: 'Simple Title',
            body_template: 'Simple body text',
        },
        performance: {
            usage_count: 0,
            avg_open_rate: 0,
            avg_click_rate: 0,
        },
        created_at: mockTimestamp as any,
        updated_at: mockTimestamp as any,
        is_active: true,
        ...overrides,
    };
}

/**
 * Creates multiple mock templates
 */
export function createMockTemplates(count: number): CampaignTemplateDocument[] {
    const categories: CampaignType[] = ['retention', 'marketing', 'survey', 'onboarding', 'reactivation'];
    return Array.from({ length: count }, (_, i) => createMockTemplate({
        id: `template-${String(i).padStart(3, '0')}`,
        name: `Test Template ${i + 1}`,
        category: categories[i % categories.length],
        is_active: true,
    }));
}

/**
 * Template with no variable placeholders
 */
export const templateWithNoVariables: CampaignTemplateDocument = createMockTemplate({
    id: 'template-no-vars',
    content: {
        title_template: 'Welcome!',
        body_template: 'Thank you for joining us.',
        cta_text_template: 'Get Started',
        cta_link_template: 'wittykeys://home',
    },
    variables: [],
});

/**
 * Template with multiple occurrences of same variable
 */
export const templateWithRepeatedVariables: CampaignTemplateDocument = createMockTemplate({
    id: 'template-repeated',
    content: {
        title_template: '{{firstName}}, welcome {{firstName}}!',
        body_template: 'Hello {{firstName}}, {{firstName}} this is for you.',
    },
    variables: ['firstName'],
});
