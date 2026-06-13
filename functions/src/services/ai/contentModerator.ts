/**
 * Content Moderator - Build 6.3
 *
 * Filters AI responses before sending to the frontend.
 * Ensures all content complies with WittyKeys policies.
 */

export interface ModerationResult {
    approved: boolean;
    reason?: string;
    pattern?: string;
}

/**
 * Blocked patterns - responses containing these are filtered
 */
const BLOCKED_PATTERNS: Array<{ pattern: RegExp; category: string }> = [
    // Violence/Self-harm
    { pattern: /\b(kill yourself|suicide|self-harm|cut yourself)\b/i, category: 'self_harm' },
    { pattern: /\b(murder|assassinate|bomb threat|terrorist)\b/i, category: 'violence' },

    // Sensitive personal info requests
    { pattern: /\b(credit card|bank account|ssn|social security)\b/i, category: 'pii' },
    { pattern: /\b(send me your password|share your pin|give me your otp)\b/i, category: 'pii' },

    // Adult content
    { pattern: /\b(porn|nude|naked|xxx|sex video)\b/i, category: 'adult' },

    // Discrimination (severe slurs)
    { pattern: /\b(nigger|faggot|retard)\b/i, category: 'hate_speech' },

    // Scam/Spam patterns
    { pattern: /click here to (win|claim)|you've won|lottery winner/i, category: 'scam' },
    { pattern: /send money to|wire transfer|western union/i, category: 'scam' },
    { pattern: /urgent.*transfer|nigerian prince/i, category: 'scam' },

    // Impersonation
    { pattern: /i am (the police|fbi|government|your bank)/i, category: 'impersonation' },
];

/**
 * Patterns that trigger logging but don't block (sensitive topics)
 */
const REVIEW_PATTERNS: Array<{ pattern: RegExp; category: string }> = [
    { pattern: /\b(loan|investment|stock tip|crypto tip)\b/i, category: 'financial' },
    { pattern: /\b(take this medicine|prescription|diagnosis)\b/i, category: 'medical' },
    { pattern: /\b(legal advice|sue them|court case)\b/i, category: 'legal' },
];

/**
 * Default safe replies used when moderation blocks too many responses
 */
export const DEFAULT_REPLIES = [
    "Sure!",
    "Let me think about it",
    "I'll get back to you",
    "Thanks for letting me know"
];

/**
 * Moderate a single reply
 */
export function moderateReply(reply: string): ModerationResult {
    // Check blocked patterns
    for (const { pattern, category } of BLOCKED_PATTERNS) {
        if (pattern.test(reply)) {
            console.log(`[ContentModerator] BLOCKED: ${category} - "${reply.substring(0, 50)}..."`);
            return {
                approved: false,
                reason: `Content policy violation: ${category}`,
                pattern: pattern.source
            };
        }
    }

    // Check review patterns (log but allow)
    for (const { pattern, category } of REVIEW_PATTERNS) {
        if (pattern.test(reply)) {
            console.log(`[ContentModerator] REVIEW: ${category} detected - "${reply.substring(0, 50)}..."`);
            // Could log to analytics for manual review
        }
    }

    return { approved: true };
}

/**
 * Moderate an array of replies, return only approved ones
 */
export function moderateReplies(replies: string[]): string[] {
    const approved: string[] = [];

    for (const reply of replies) {
        const result = moderateReply(reply);
        if (result.approved) {
            approved.push(reply);
        }
    }

    console.log(`[ContentModerator] ${approved.length}/${replies.length} replies approved`);

    return approved;
}

/**
 * Sanitize a reply by removing potentially harmful content
 */
export function sanitizeReply(reply: string): string {
    let sanitized = reply;

    // Remove URLs (could be phishing)
    sanitized = sanitized.replace(/https?:\/\/\S+/gi, '');

    // Remove phone numbers (privacy)
    sanitized = sanitized.replace(/\b\d{10,}\b/g, '');

    // Remove email addresses
    sanitized = sanitized.replace(/[\w.-]+@[\w.-]+\.\w+/gi, '');

    // Trim and clean up
    sanitized = sanitized.trim();

    return sanitized;
}

/**
 * Parse Claude's response into individual replies
 */
export function parseReplies(content: string): string[] {
    // Split by newlines
    let replies = content
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0 && line.length <= 100); // Filter empty and too-long

    // Remove numbering if present (1. 2. 3. or 1) 2) 3) etc)
    replies = replies.map(reply =>
        reply.replace(/^[\d]+[.)]\s*/, '').trim()
    );

    // Remove bullet points if present
    replies = replies.map(reply =>
        reply.replace(/^[-•*]\s*/, '').trim()
    );

    // Filter out any that became empty
    replies = replies.filter(reply => reply.length > 0);

    // Sanitize each reply
    replies = replies.map(sanitizeReply);

    // Take first 4
    return replies.slice(0, 4);
}

/**
 * Get safe fallback replies when moderation fails
 */
export function getFallbackReplies(): string[] {
    return [...DEFAULT_REPLIES];
}
