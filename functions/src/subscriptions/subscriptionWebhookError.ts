function toRecord(value: unknown): Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function cleanMessage(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return undefined;
    }
    return trimmed.length > 240 ? `${trimmed.slice(0, 240)}...` : trimmed;
}

export function summarizeSubscriptionWebhookError(error: unknown): {
    errorCode?: string;
    errorMessage: string;
    errorName?: string;
} {
    if (typeof error === 'string') {
        return { errorMessage: cleanMessage(error) ?? 'Unknown subscription webhook error' };
    }

    const record = toRecord(error);
    const code = typeof record.code === 'string'
        ? record.code
        : typeof record.code === 'number'
            ? String(record.code)
            : undefined;
    const message = cleanMessage(record.message) ?? 'Unknown subscription webhook error';
    const name = typeof record.name === 'string' && record.name.trim()
        ? record.name
        : undefined;

    return {
        ...(code ? { errorCode: code } : {}),
        errorMessage: message,
        ...(name ? { errorName: name } : {}),
    };
}
