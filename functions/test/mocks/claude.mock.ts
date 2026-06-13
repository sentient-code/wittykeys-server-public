/**
 * Claude API Mock for Testing
 *
 * Provides mock fetch responses for Claude API calls.
 */

const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';

// Store mock responses
let mockResponse: {
    ok: boolean;
    status: number;
    body: any;
} = {
    ok: true,
    status: 200,
    body: {}
};

// Track API calls
export const claudeApiCalls: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: any;
}[] = [];

// Reset mocks
export function resetClaudeMock() {
    claudeApiCalls.length = 0;
    mockResponse = {
        ok: true,
        status: 200,
        body: {}
    };
}

// Set mock response
export function setClaudeResponse(response: {
    ok?: boolean;
    status?: number;
    body?: any;
}) {
    mockResponse = {
        ok: response.ok ?? true,
        status: response.status ?? 200,
        body: response.body ?? {}
    };
}

// Set successful insights response
export function setClaudeInsightsResponse(insights: {
    executive_summary?: string;
    key_findings?: string[];
    what_worked?: string;
    what_didnt_work?: string;
    recommendations?: string[];
    next_campaign_hypothesis?: string;
}) {
    const defaultInsights = {
        executive_summary: 'Campaign performed well overall.',
        key_findings: ['Finding 1', 'Finding 2'],
        what_worked: 'Strong CTA and timing.',
        what_didnt_work: 'Low engagement from dormant users.',
        recommendations: ['Recommendation 1', 'Recommendation 2'],
        next_campaign_hypothesis: 'Test different messaging for dormant segment.'
    };

    setClaudeResponse({
        ok: true,
        status: 200,
        body: {
            content: [{
                text: JSON.stringify({ ...defaultInsights, ...insights })
            }]
        }
    });
}

// Set successful variants response
export function setClaudeVariantsResponse(variants: {
    variant_a?: { title: string; body: string; cta_text?: string };
    variant_b?: { title: string; body: string; cta_text?: string };
    hypothesis?: string;
}) {
    const defaultVariants = {
        variant_a: {
            title: 'Unlock AI Magic',
            body: 'Discover smarter typing today',
            cta_text: 'Try Now'
        },
        variant_b: {
            title: 'Limited Time Offer',
            body: 'AI features expiring soon',
            cta_text: 'Act Fast'
        },
        hypothesis: 'Testing value-based vs urgency-based messaging'
    };

    setClaudeResponse({
        ok: true,
        status: 200,
        body: {
            content: [{
                text: JSON.stringify({ ...defaultVariants, ...variants })
            }]
        }
    });
}

// Set error response
export function setClaudeErrorResponse(status: number, message: string) {
    setClaudeResponse({
        ok: false,
        status,
        body: { error: { message } }
    });
}

// Set malformed JSON response
export function setClaudeMalformedResponse() {
    setClaudeResponse({
        ok: true,
        status: 200,
        body: {
            content: [{
                text: 'This is not valid JSON at all { broken'
            }]
        }
    });
}

// Mock fetch for Claude API
export function createClaudeFetchMock() {
    return async (url: string, options: RequestInit): Promise<Response> => {
        // Only intercept Claude API calls
        if (!url.includes('api.anthropic.com')) {
            throw new Error(`Unexpected fetch call to: ${url}`);
        }

        // Record the call
        claudeApiCalls.push({
            url,
            method: options.method || 'GET',
            headers: options.headers as Record<string, string>,
            body: options.body ? JSON.parse(options.body as string) : undefined
        });

        // Return mock response
        return {
            ok: mockResponse.ok,
            status: mockResponse.status,
            json: async () => mockResponse.body,
            text: async () => JSON.stringify(mockResponse.body)
        } as Response;
    };
}

// Helper to verify API was called with correct parameters
export function verifyClaudeApiCall(index: number = 0): {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: any;
} | undefined {
    return claudeApiCalls[index];
}

// Helper to verify API key was included
export function verifyApiKeyUsed(expectedKey: string): boolean {
    return claudeApiCalls.some(call =>
        call.headers['x-api-key'] === expectedKey
    );
}
