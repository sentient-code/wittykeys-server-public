/**
 * Unit Tests for TemplateEngine
 *
 * Tests template CRUD operations, personalization, and performance tracking
 */

import * as admin from 'firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import {
    createMockTemplate,
    createMinimalTemplate,
    createMockTemplates,
    templateWithNoVariables,
    templateWithRepeatedVariables,
} from '../../fixtures/templates.fixtures';
import { CampaignTemplateDocument } from '../../../src/types/campaigns';

// Mock firebase-admin
jest.mock('firebase-admin', () => {
    const mockDocRef = {
        id: 'new-template-id',
        get: jest.fn(),
        set: jest.fn().mockResolvedValue(undefined),
        update: jest.fn().mockResolvedValue(undefined),
    };

    const mockCollection = {
        doc: jest.fn(() => mockDocRef),
        add: jest.fn().mockResolvedValue(mockDocRef),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        get: jest.fn(),
    };

    const mockBatch = {
        set: jest.fn(),
        commit: jest.fn().mockResolvedValue(undefined),
    };

    return {
        firestore: jest.fn(() => ({
            collection: jest.fn(() => mockCollection),
            batch: jest.fn(() => mockBatch),
        })),
        initializeApp: jest.fn(),
    };
});

jest.mock('firebase-admin/firestore', () => ({
    Timestamp: {
        now: jest.fn(() => ({
            toDate: () => new Date('2026-01-30T12:00:00Z'),
            seconds: 1769954400,
            nanoseconds: 0,
        })),
    },
}));

// Import after mocking
import {
    getActiveTemplates,
    getTemplatesByCategory,
    getTemplate,
    createTemplate,
    renderTemplate,
    renderCampaignContent,
    initializeDefaultTemplates,
    updateTemplatePerformance,
    INITIAL_TEMPLATES,
} from '../../../src/services/campaigns/templateEngine';

describe('TemplateEngine', () => {
    let mockFirestore: any;
    let mockCollection: any;
    let mockDocRef: any;
    let mockBatch: any;

    beforeEach(() => {
        jest.clearAllMocks();
        mockFirestore = admin.firestore();
        mockCollection = mockFirestore.collection();
        mockDocRef = mockCollection.doc();
        mockBatch = mockFirestore.batch();
    });

    // =========================================================================
    // PURE FUNCTION TESTS (renderTemplate)
    // =========================================================================

    describe('renderTemplate', () => {
        it('should replace a single variable', () => {
            const template = 'Hello {{name}}!';
            const variables = { name: 'John' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('Hello John!');
        });

        it('should replace multiple different variables', () => {
            const template = 'Hello {{firstName}} {{lastName}}!';
            const variables = { firstName: 'John', lastName: 'Doe' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('Hello John Doe!');
        });

        it('should replace the same variable multiple times', () => {
            const template = '{{name}} said: Hello {{name}}!';
            const variables = { name: 'John' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('John said: Hello John!');
        });

        it('should leave unmatched placeholders unchanged', () => {
            const template = 'Hello {{name}}, your code is {{code}}';
            const variables = { name: 'John' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('Hello John, your code is {{code}}');
        });

        it('should handle empty variables object', () => {
            const template = 'Hello {{name}}!';
            const variables = {};

            const result = renderTemplate(template, variables);

            expect(result).toBe('Hello {{name}}!');
        });

        it('should handle template with no placeholders', () => {
            const template = 'Hello World!';
            const variables = { name: 'John' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('Hello World!');
        });

        it('should be case-sensitive for variable names', () => {
            const template = '{{Name}} vs {{name}}';
            const variables = { name: 'lowercase', Name: 'uppercase' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('uppercase vs lowercase');
        });

        it('should handle empty string values', () => {
            const template = 'Hello {{name}}!';
            const variables = { name: '' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('Hello !');
        });

        it('should handle special characters in values', () => {
            const template = 'Message: {{content}}';
            const variables = { content: '<script>alert("test")</script>' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('Message: <script>alert("test")</script>');
        });

        it('should handle numeric values converted to strings', () => {
            const template = 'You have {{count}} tokens';
            const variables = { count: '100' };

            const result = renderTemplate(template, variables);

            expect(result).toBe('You have 100 tokens');
        });
    });

    // =========================================================================
    // renderCampaignContent TESTS
    // =========================================================================

    describe('renderCampaignContent', () => {
        it('should render all template fields', () => {
            const template = createMockTemplate();
            const variables = {
                firstName: 'John',
                appName: 'WittyKeys',
                userId: 'user-123',
            };

            const result = renderCampaignContent(template, variables);

            expect(result.title).toBe('Hello John!');
            expect(result.body).toBe('Welcome to WittyKeys, John!');
            expect(result.cta_text).toBe('Get Started');
            expect(result.cta_link).toBe('wittykeys://home?user=user-123');
            expect(result.email_subject).toBe('John, check this out!');
            expect(result.email_body).toContain('Hello John');
        });

        it('should return undefined for missing optional fields', () => {
            const template = createMinimalTemplate();
            const variables = {};

            const result = renderCampaignContent(template, variables);

            expect(result.title).toBe('Simple Title');
            expect(result.body).toBe('Simple body text');
            expect(result.cta_text).toBeUndefined();
            expect(result.cta_link).toBeUndefined();
            expect(result.email_subject).toBeUndefined();
            expect(result.email_body).toBeUndefined();
        });

        it('should handle partial variables', () => {
            const template = createMockTemplate();
            const variables = { firstName: 'Jane' };

            const result = renderCampaignContent(template, variables);

            expect(result.title).toBe('Hello Jane!');
            expect(result.body).toBe('Welcome to {{appName}}, Jane!');
        });

        it('should preserve template structure with empty variables', () => {
            const template = templateWithNoVariables;
            const variables = {};

            const result = renderCampaignContent(template, variables);

            expect(result.title).toBe('Welcome!');
            expect(result.body).toBe('Thank you for joining us.');
        });
    });

    // =========================================================================
    // FIRESTORE CRUD TESTS
    // =========================================================================

    describe('getActiveTemplates', () => {
        it('should return all active templates ordered by created_at desc', async () => {
            const mockTemplates = createMockTemplates(3);
            mockCollection.get.mockResolvedValue({
                docs: mockTemplates.map(t => ({
                    id: t.id,
                    data: () => t,
                })),
            });

            const result = await getActiveTemplates();

            expect(mockCollection.where).toHaveBeenCalledWith('is_active', '==', true);
            expect(mockCollection.orderBy).toHaveBeenCalledWith('created_at', 'desc');
            expect(result).toHaveLength(3);
            expect(result[0].id).toBe('template-000');
        });

        it('should return empty array when no active templates exist', async () => {
            mockCollection.get.mockResolvedValue({ docs: [] });

            const result = await getActiveTemplates();

            expect(result).toHaveLength(0);
            expect(result).toEqual([]);
        });

        it('should include document ID in returned templates', async () => {
            const mockTemplate = createMockTemplate({ id: 'doc-id-123' });
            mockCollection.get.mockResolvedValue({
                docs: [{
                    id: 'doc-id-123',
                    data: () => mockTemplate,
                }],
            });

            const result = await getActiveTemplates();

            expect(result[0].id).toBe('doc-id-123');
        });
    });

    describe('getTemplatesByCategory', () => {
        it('should filter templates by category', async () => {
            const retentionTemplates = createMockTemplates(2).map(t => ({
                ...t,
                category: 'retention',
            }));
            mockCollection.get.mockResolvedValue({
                docs: retentionTemplates.map(t => ({
                    id: t.id,
                    data: () => t,
                })),
            });

            const result = await getTemplatesByCategory('retention');

            expect(mockCollection.where).toHaveBeenCalledWith('is_active', '==', true);
            expect(mockCollection.where).toHaveBeenCalledWith('category', '==', 'retention');
            expect(result).toHaveLength(2);
        });

        it('should return empty array for category with no templates', async () => {
            mockCollection.get.mockResolvedValue({ docs: [] });

            const result = await getTemplatesByCategory('survey');

            expect(result).toHaveLength(0);
        });

        it('should handle all CampaignType values', async () => {
            const categories = ['retention', 'marketing', 'survey', 'onboarding', 'reactivation'] as const;

            for (const category of categories) {
                mockCollection.get.mockResolvedValue({ docs: [] });
                await getTemplatesByCategory(category);
                expect(mockCollection.where).toHaveBeenCalledWith('category', '==', category);
            }
        });
    });

    describe('getTemplate', () => {
        it('should return template when exists', async () => {
            const mockTemplate = createMockTemplate();
            mockDocRef.get.mockResolvedValue({
                exists: true,
                id: 'template-001',
                data: () => mockTemplate,
            });

            const result = await getTemplate('template-001');

            expect(result).not.toBeNull();
            expect(result!.name).toBe('Test Template');
        });

        it('should return null for non-existent template ID', async () => {
            mockDocRef.get.mockResolvedValue({
                exists: false,
            });

            const result = await getTemplate('non-existent');

            expect(result).toBeNull();
        });

        it('should include document ID in returned template', async () => {
            const { id, ...templateWithoutId } = createMockTemplate();
            mockDocRef.get.mockResolvedValue({
                exists: true,
                id: 'specific-id',
                data: () => templateWithoutId,
            });

            const result = await getTemplate('specific-id');

            expect(result!.id).toBe('specific-id');
        });
    });

    describe('createTemplate', () => {
        it('should create template with auto-generated performance metrics', async () => {
            const templateInput = {
                name: 'New Template',
                category: 'marketing' as const,
                content: {
                    title_template: 'Hello',
                    body_template: 'World',
                },
                is_active: true,
            };

            await createTemplate(templateInput);

            expect(mockCollection.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: 'New Template',
                    performance: {
                        usage_count: 0,
                        avg_open_rate: 0,
                        avg_click_rate: 0,
                    },
                })
            );
        });

        it('should set created_at and updated_at timestamps', async () => {
            const templateInput = {
                name: 'New Template',
                category: 'marketing' as const,
                content: { title_template: 'Hello', body_template: 'World' },
                is_active: true,
            };

            await createTemplate(templateInput);

            expect(mockCollection.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    created_at: expect.any(Object),
                    updated_at: expect.any(Object),
                })
            );
        });

        it('should return the created document ID', async () => {
            mockCollection.add.mockResolvedValue({ id: 'created-doc-id' });

            const templateInput = {
                name: 'New Template',
                category: 'marketing' as const,
                content: { title_template: 'Hello', body_template: 'World' },
                is_active: true,
            };

            const result = await createTemplate(templateInput);

            expect(result).toBe('created-doc-id');
        });

        it('should initialize performance.usage_count to 0', async () => {
            await createTemplate({
                name: 'Test',
                category: 'retention' as const,
                content: { title_template: 'T', body_template: 'B' },
                is_active: true,
            });

            const addCall = mockCollection.add.mock.calls[0][0];
            expect(addCall.performance.usage_count).toBe(0);
        });

        it('should initialize performance.avg_open_rate to 0', async () => {
            await createTemplate({
                name: 'Test',
                category: 'retention' as const,
                content: { title_template: 'T', body_template: 'B' },
                is_active: true,
            });

            const addCall = mockCollection.add.mock.calls[0][0];
            expect(addCall.performance.avg_open_rate).toBe(0);
        });

        it('should initialize performance.avg_click_rate to 0', async () => {
            await createTemplate({
                name: 'Test',
                category: 'retention' as const,
                content: { title_template: 'T', body_template: 'B' },
                is_active: true,
            });

            const addCall = mockCollection.add.mock.calls[0][0];
            expect(addCall.performance.avg_click_rate).toBe(0);
        });
    });

    // =========================================================================
    // updateTemplatePerformance TESTS
    // =========================================================================

    describe('updateTemplatePerformance', () => {
        describe('running average calculation', () => {
            it('should calculate correct average for first update (usage_count: 0 -> 1)', async () => {
                // Template with no previous usage
                mockDocRef.get.mockResolvedValue({
                    exists: true,
                    data: () => ({
                        performance: {
                            usage_count: 0,
                            avg_open_rate: 0,
                            avg_click_rate: 0,
                        },
                    }),
                });

                await updateTemplatePerformance('template-id', 0.35, 0.12);

                // First update: ((0 * 0) + 0.35) / 1 = 0.35
                expect(mockDocRef.update).toHaveBeenCalledWith(
                    expect.objectContaining({
                        'performance.usage_count': 1,
                        'performance.avg_open_rate': 0.35,
                        'performance.avg_click_rate': 0.12,
                    })
                );
            });

            it('should calculate correct running average for second update', async () => {
                // Template with one previous usage
                mockDocRef.get.mockResolvedValue({
                    exists: true,
                    data: () => ({
                        performance: {
                            usage_count: 1,
                            avg_open_rate: 0.35,
                            avg_click_rate: 0.12,
                        },
                    }),
                });

                await updateTemplatePerformance('template-id', 0.25, 0.08);

                // Second update: ((0.35 * 1) + 0.25) / 2 = 0.30
                // ((0.12 * 1) + 0.08) / 2 = 0.10
                expect(mockDocRef.update).toHaveBeenCalledWith(
                    expect.objectContaining({
                        'performance.usage_count': 2,
                        'performance.avg_open_rate': 0.3,
                        'performance.avg_click_rate': 0.1,
                    })
                );
            });

            it('should round averages to 3 decimal places', async () => {
                mockDocRef.get.mockResolvedValue({
                    exists: true,
                    data: () => ({
                        performance: {
                            usage_count: 2,
                            avg_open_rate: 0.333,
                            avg_click_rate: 0.111,
                        },
                    }),
                });

                await updateTemplatePerformance('template-id', 0.4, 0.15);

                // Third update: ((0.333 * 2) + 0.4) / 3 = 0.3553... -> 0.355
                // ((0.111 * 2) + 0.15) / 3 = 0.124 -> 0.124
                expect(mockDocRef.update).toHaveBeenCalledWith(
                    expect.objectContaining({
                        'performance.usage_count': 3,
                        'performance.avg_open_rate': 0.355,
                        'performance.avg_click_rate': 0.124,
                    })
                );
            });
        });

        it('should increment usage_count', async () => {
            mockDocRef.get.mockResolvedValue({
                exists: true,
                data: () => ({
                    performance: { usage_count: 5, avg_open_rate: 0.3, avg_click_rate: 0.1 },
                }),
            });

            await updateTemplatePerformance('template-id', 0.25, 0.08);

            expect(mockDocRef.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    'performance.usage_count': 6,
                })
            );
        });

        it('should update the updated_at timestamp', async () => {
            mockDocRef.get.mockResolvedValue({
                exists: true,
                data: () => ({
                    performance: { usage_count: 0, avg_open_rate: 0, avg_click_rate: 0 },
                }),
            });

            await updateTemplatePerformance('template-id', 0.25, 0.08);

            expect(mockDocRef.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    updated_at: expect.any(Object),
                })
            );
        });

        it('should not update for non-existent template', async () => {
            mockDocRef.get.mockResolvedValue({
                exists: false,
            });

            await updateTemplatePerformance('non-existent', 0.25, 0.08);

            expect(mockDocRef.update).not.toHaveBeenCalled();
        });

        it('should handle template with missing performance object', async () => {
            mockDocRef.get.mockResolvedValue({
                exists: true,
                data: () => ({}),
            });

            await updateTemplatePerformance('template-id', 0.25, 0.08);

            expect(mockDocRef.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    'performance.usage_count': 1,
                    'performance.avg_open_rate': 0.25,
                    'performance.avg_click_rate': 0.08,
                })
            );
        });
    });

    // =========================================================================
    // initializeDefaultTemplates TESTS
    // =========================================================================

    describe('initializeDefaultTemplates', () => {
        it('should create exactly 10 templates', async () => {
            await initializeDefaultTemplates();

            expect(mockBatch.set).toHaveBeenCalledTimes(10);
        });

        it('should use batch write for efficiency', async () => {
            await initializeDefaultTemplates();

            expect(mockFirestore.batch).toHaveBeenCalled();
            expect(mockBatch.commit).toHaveBeenCalled();
        });

        it('should set performance metrics to default values', async () => {
            await initializeDefaultTemplates();

            const setCall = mockBatch.set.mock.calls[0][1];
            expect(setCall.performance).toEqual({
                usage_count: 0,
                avg_open_rate: 0,
                avg_click_rate: 0,
            });
        });

        it('should set timestamps on all templates', async () => {
            await initializeDefaultTemplates();

            const setCall = mockBatch.set.mock.calls[0][1];
            expect(setCall.created_at).toBeDefined();
            expect(setCall.updated_at).toBeDefined();
        });
    });

    // =========================================================================
    // INITIAL_TEMPLATES VALIDATION
    // =========================================================================

    describe('INITIAL_TEMPLATES', () => {
        it('should contain 10 templates', () => {
            expect(INITIAL_TEMPLATES).toHaveLength(10);
        });

        it('should have all required fields', () => {
            for (const template of INITIAL_TEMPLATES) {
                expect(template.name).toBeDefined();
                expect(template.category).toBeDefined();
                expect(template.content.title_template).toBeDefined();
                expect(template.content.body_template).toBeDefined();
                expect(template.is_active).toBe(true);
            }
        });

        it('should cover all campaign categories', () => {
            const categories = new Set(INITIAL_TEMPLATES.map(t => t.category));
            expect(categories.has('onboarding')).toBe(true);
            expect(categories.has('retention')).toBe(true);
            expect(categories.has('marketing')).toBe(true);
            expect(categories.has('survey')).toBe(true);
            expect(categories.has('reactivation')).toBe(true);
        });

        it('should have valid variable definitions', () => {
            for (const template of INITIAL_TEMPLATES) {
                expect(Array.isArray(template.variables)).toBe(true);

                // If variables are defined, check they appear in the templates
                for (const variable of template.variables || []) {
                    const hasVariable =
                        template.content.title_template.includes(`{{${variable}}}`) ||
                        template.content.body_template.includes(`{{${variable}}}`) ||
                        template.content.cta_link_template?.includes(`{{${variable}}}`);

                    expect(hasVariable).toBe(true);
                }
            }
        });

        it('should have unique template names', () => {
            const names = INITIAL_TEMPLATES.map(t => t.name);
            const uniqueNames = new Set(names);
            expect(uniqueNames.size).toBe(names.length);
        });
    });
});
