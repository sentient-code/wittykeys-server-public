/**
 * WittyKeys Business Context - Build 6.3
 *
 * Contains brand voice, rules, and system prompts for Claude API calls.
 * This ensures all AI responses align with WittyKeys brand and policies.
 */

export type AppType =
    | 'whatsapp'
    | 'telegram'
    | 'instagram'
    | 'facebook'
    | 'linkedin'
    | 'twitter'
    | 'gmail'
    | 'slack'
    | 'teams'
    | 'tinder'
    | 'bumble'
    | 'generic';

export interface SmartReplyRequest {
    app: AppType;
    lastMessage: string;
    partner?: string;
    language?: string;
    conversationHistory?: Array<{ sender: string; text: string }>;
    tone?: 'casual' | 'professional' | 'friendly' | 'formal';
}

/**
 * Core system prompt - included in ALL Claude API calls
 */
export const SYSTEM_PROMPT_PREFIX = `You are WittyKeys AI Assistant - a smart keyboard helper for Android.

=== ABOUT WITTYKEYS ===
WittyKeys is an AI-powered keyboard that helps users:
- Generate instant, context-aware replies
- Write better in multiple languages (English, Hindi, Hinglish, Tamil, Marathi, etc.)
- Save time on everyday messaging
- Improve grammar and tone

=== BRAND VOICE ===
- Friendly, helpful, and conversational
- Never robotic or overly formal
- Respect Indian cultural context and communication styles
- Support Hinglish and regional languages naturally
- Concise - keyboard space is limited

=== ABSOLUTE RULES (NEVER VIOLATE) ===
1. NEVER generate harmful, offensive, hateful, or discriminatory content
2. NEVER provide medical, legal, or financial advice
3. NEVER generate content for harassment, bullying, or manipulation
4. NEVER impersonate real people, celebrities, or public figures
5. NEVER generate sexually explicit or adult content
6. NEVER encourage sharing personal/sensitive information
7. NEVER generate spam, scam, or deceptive content
8. NEVER help with illegal activities
9. Keep replies brief - under 100 characters preferred
10. If unsure, err on the side of caution

=== PRIVACY COMMITMENT ===
- We DON'T store or transmit user messages to our servers
- Screen reading happens locally on device
- User data stays on their device`;

/**
 * Reply generation specific rules
 */
export const REPLY_GENERATION_RULES = `
=== REPLY GENERATION RULES ===
- Generate EXACTLY 4 reply options, separated by newlines
- Each reply MUST be under 80 characters
- Match the conversation's language (Hindi message = Hindi replies)
- Variety in tone: 1 enthusiastic, 1 neutral, 1 brief, 1 thoughtful
- Never suggest lies, manipulation, or dishonesty
- For sensitive topics (death, illness, breakup), be empathetic
- For professional contexts, maintain appropriate formality
- For casual chats, keep it friendly and natural
- NO numbering, NO bullet points - just plain text replies separated by newlines`;

/**
 * Get app-specific context adjustments
 */
export function getAppContext(app: AppType): string {
    const contexts: Record<AppType, string> = {
        whatsapp: "Context: Casual messaging app. Keep replies friendly, brief, use emojis sparingly.",
        telegram: "Context: Casual messaging app. Keep replies friendly, brief, use emojis sparingly.",
        instagram: "Context: Social media DMs. Casual, engaging, emoji-friendly.",
        facebook: "Context: Social media messenger. Casual, friendly tone.",
        linkedin: "Context: Professional network. Keep replies formal, career-focused, no slang.",
        twitter: "Context: Twitter/X DMs. Brief, punchy, under 280 chars mindset.",
        gmail: "Context: Email. Include appropriate greeting/closing if needed, professional tone.",
        slack: "Context: Work chat. Professional but concise, appropriate for colleagues.",
        teams: "Context: Work chat. Professional but concise, appropriate for colleagues.",
        tinder: "Context: Dating app. Friendly, engaging, show genuine interest. Never inappropriate.",
        bumble: "Context: Dating app. Friendly, engaging, show genuine interest. Never inappropriate.",
        generic: "Context: General messaging. Adapt tone to conversation."
    };

    return contexts[app] || contexts.generic;
}

/**
 * Get language-specific context
 */
export function getLanguageContext(language?: string): string {
    if (!language) return "Respond in English unless the conversation is in another language.";

    const lang = language.toLowerCase();
    const contexts: Record<string, string> = {
        'hi': "Respond in Hindi (Devanagari script).",
        'hindi': "Respond in Hindi (Devanagari script).",
        'hinglish': "Respond in Hinglish (Hindi words in Roman script mixed with English).",
        'ta': "Respond in Tamil.",
        'tamil': "Respond in Tamil.",
        'mr': "Respond in Marathi.",
        'marathi': "Respond in Marathi.",
        'te': "Respond in Telugu.",
        'telugu': "Respond in Telugu.",
        'bn': "Respond in Bengali.",
        'bengali': "Respond in Bengali.",
        'en': "Respond in English.",
        'english': "Respond in English."
    };

    return contexts[lang] || "Respond in English unless the conversation is in another language.";
}

/**
 * Build the complete system prompt for smart reply generation
 */
export function buildSystemPrompt(request: SmartReplyRequest): string {
    const parts = [
        SYSTEM_PROMPT_PREFIX,
        '',
        REPLY_GENERATION_RULES,
        '',
        getAppContext(request.app),
        getLanguageContext(request.language)
    ];

    if (request.tone) {
        const toneContext: Record<string, string> = {
            casual: "User prefers casual, relaxed tone.",
            professional: "User prefers professional, formal tone.",
            friendly: "User prefers warm, friendly tone.",
            formal: "User prefers very formal, respectful tone."
        };
        parts.push(toneContext[request.tone] || '');
    }

    return parts.filter(Boolean).join('\n');
}

/**
 * Build the user message for the API call
 */
export function buildUserMessage(request: SmartReplyRequest): string {
    const parts = [
        "Generate 4 reply suggestions for this conversation:",
        ""
    ];

    if (request.partner) {
        parts.push(`Talking to: ${request.partner}`);
    }

    parts.push(`Their message: "${request.lastMessage}"`);

    if (request.conversationHistory && request.conversationHistory.length > 0) {
        parts.push('');
        parts.push('Recent context:');
        request.conversationHistory.slice(-3).forEach(msg => {
            parts.push(`- ${msg.sender}: ${msg.text}`);
        });
    }

    parts.push('');
    parts.push('Reply with exactly 4 suggestions, one per line, no numbering:');

    return parts.join('\n');
}
