/**
 * Notion API Mock for Testing
 *
 * Provides mock fetch responses for Notion API calls.
 */

const NOTION_API_URL = 'https://api.notion.com/v1';

// Store mock responses by endpoint pattern
let mockResponses: Map<string, {
    ok: boolean;
    status: number;
    body: any;
}> = new Map();

// Default response
let defaultResponse = {
    ok: true,
    status: 200,
    body: { id: 'mock-page-id' }
};

// Track API calls
export const notionApiCalls: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: any;
}[] = [];

// Reset mocks
export function resetNotionMock() {
    notionApiCalls.length = 0;
    mockResponses.clear();
    defaultResponse = {
        ok: true,
        status: 200,
        body: { id: 'mock-page-id' }
    };
}

// Set default response
export function setNotionDefaultResponse(response: {
    ok?: boolean;
    status?: number;
    body?: any;
}) {
    defaultResponse = {
        ok: response.ok ?? true,
        status: response.status ?? 200,
        body: response.body ?? { id: 'mock-page-id' }
    };
}

// Set response for specific endpoint pattern
export function setNotionResponse(pattern: string, response: {
    ok?: boolean;
    status?: number;
    body?: any;
}) {
    mockResponses.set(pattern, {
        ok: response.ok ?? true,
        status: response.status ?? 200,
        body: response.body ?? {}
    });
}

// Set page query response (for findNotionPage)
export function setNotionPageQueryResponse(results: any[]) {
    setNotionResponse('/databases/', {
        ok: true,
        status: 200,
        body: {
            results: results.map(r => ({
                id: r.id || 'mock-page-id',
                ...r
            }))
        }
    });
}

// Set page not found response
export function setNotionPageNotFound() {
    setNotionResponse('/databases/', {
        ok: true,
        status: 200,
        body: { results: [] }
    });
}

// Set create page response
export function setNotionCreatePageResponse(pageId: string = 'new-page-id') {
    setNotionResponse('/pages', {
        ok: true,
        status: 200,
        body: { id: pageId }
    });
}

// Set update page response
export function setNotionUpdatePageResponse(pageId: string = 'updated-page-id') {
    setNotionResponse('/pages/', {
        ok: true,
        status: 200,
        body: { id: pageId }
    });
}

// Set get page response (for fetchNotionPage)
export function setNotionGetPageResponse(properties: Record<string, any>) {
    setNotionResponse('/pages/', {
        ok: true,
        status: 200,
        body: {
            id: 'mock-page-id',
            properties
        }
    });
}

// Set error response
export function setNotionErrorResponse(status: number, message: string) {
    defaultResponse = {
        ok: false,
        status,
        body: { message, code: 'error' }
    };
}

// Mock fetch for Notion API
export function createNotionFetchMock() {
    return async (url: string, options: RequestInit): Promise<Response> => {
        // Only intercept Notion API calls
        if (!url.includes('api.notion.com')) {
            throw new Error(`Unexpected fetch call to: ${url}`);
        }

        // Record the call
        notionApiCalls.push({
            url,
            method: options.method || 'GET',
            headers: options.headers as Record<string, string>,
            body: options.body ? JSON.parse(options.body as string) : undefined
        });

        // Find matching response
        let response = defaultResponse;
        for (const [pattern, mockResp] of mockResponses.entries()) {
            if (url.includes(pattern)) {
                response = mockResp;
                break;
            }
        }

        // Return mock response
        return {
            ok: response.ok,
            status: response.status,
            json: async () => response.body,
            text: async () => JSON.stringify(response.body)
        } as Response;
    };
}

// Helper to verify API was called
export function verifyNotionApiCall(index: number = 0): {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: any;
} | undefined {
    return notionApiCalls[index];
}

// Helper to find API call by method
export function findNotionApiCall(method: string, urlPattern?: string): {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: any;
} | undefined {
    return notionApiCalls.find(call =>
        call.method === method &&
        (!urlPattern || call.url.includes(urlPattern))
    );
}

// Helper to count API calls
export function countNotionApiCalls(method?: string): number {
    if (!method) return notionApiCalls.length;
    return notionApiCalls.filter(call => call.method === method).length;
}

// Create mock Notion properties for testing
export function createMockNotionProperties(campaign: {
    name?: string;
    type?: string;
    status?: string;
    title?: string;
    body?: string;
    segments?: string[];
    firebaseId?: string;
    sendImmediately?: boolean;
    scheduledTime?: string;
}): Record<string, any> {
    return {
        'Name': {
            type: 'title',
            title: campaign.name ? [{ plain_text: campaign.name }] : []
        },
        'Type': {
            type: 'select',
            select: campaign.type ? { name: campaign.type } : null
        },
        'Status': {
            type: 'select',
            select: campaign.status ? { name: campaign.status } : null
        },
        'Notification Title': {
            type: 'rich_text',
            rich_text: campaign.title ? [{ plain_text: campaign.title }] : []
        },
        'Notification Body': {
            type: 'rich_text',
            rich_text: campaign.body ? [{ plain_text: campaign.body }] : []
        },
        'Segments': {
            type: 'multi_select',
            multi_select: (campaign.segments || []).map(name => ({ name }))
        },
        'Firebase ID': {
            type: 'rich_text',
            rich_text: campaign.firebaseId ? [{ plain_text: campaign.firebaseId }] : []
        },
        'Send Immediately': {
            type: 'checkbox',
            checkbox: campaign.sendImmediately || false
        },
        'Scheduled Time': {
            type: 'date',
            date: campaign.scheduledTime ? { start: campaign.scheduledTime } : null
        }
    };
}
