/**
 * FCM Mock Helper
 *
 * Creates configurable mock responses for FCM sendEachForMulticast
 */

export interface FCMResponseConfig {
    /** Total number of tokens in the batch */
    total: number;
    /** Number of successful sends (defaults to total) */
    successCount?: number;
    /** Number of failed sends (defaults to 0) */
    failureCount?: number;
    /** Indices of tokens that should return registration-token-not-registered error */
    invalidTokenIndices?: number[];
    /** Custom error code for failed sends */
    errorCode?: string;
    /** Custom error message */
    errorMessage?: string;
}

export interface MockFCMResponse {
    successCount: number;
    failureCount: number;
    responses: Array<{
        success: boolean;
        messageId?: string;
        error?: {
            code: string;
            message: string;
        };
    }>;
}

/**
 * Creates a mock FCM multicast response
 */
export function createMockFCMResponse(config: FCMResponseConfig): MockFCMResponse {
    const {
        total,
        successCount = total,
        failureCount = total - successCount,
        invalidTokenIndices = [],
        errorCode = 'messaging/unknown-error',
        errorMessage = 'Delivery failed',
    } = config;

    const responses = Array.from({ length: total }, (_, i) => {
        // Check if this token is marked as invalid
        if (invalidTokenIndices.includes(i)) {
            return {
                success: false,
                error: {
                    code: 'messaging/registration-token-not-registered',
                    message: 'Token not registered',
                },
            };
        }

        // Check if this should be a failure
        if (i >= successCount) {
            return {
                success: false,
                error: {
                    code: errorCode,
                    message: errorMessage,
                },
            };
        }

        // Success case
        return {
            success: true,
            messageId: `msg-${i}`,
        };
    });

    return {
        successCount,
        failureCount,
        responses,
    };
}

/**
 * Creates a fully successful FCM response
 */
export function createSuccessFCMResponse(total: number): MockFCMResponse {
    return createMockFCMResponse({ total, successCount: total });
}

/**
 * Creates a fully failed FCM response
 */
export function createFailedFCMResponse(
    total: number,
    errorCode = 'messaging/internal-error'
): MockFCMResponse {
    return createMockFCMResponse({
        total,
        successCount: 0,
        failureCount: total,
        errorCode,
    });
}

/**
 * Creates an FCM response with some invalid tokens
 */
export function createPartialInvalidFCMResponse(
    total: number,
    invalidIndices: number[]
): MockFCMResponse {
    const validCount = total - invalidIndices.length;
    return createMockFCMResponse({
        total,
        successCount: validCount,
        failureCount: invalidIndices.length,
        invalidTokenIndices: invalidIndices,
    });
}

/**
 * Common FCM error codes for testing
 */
export const FCM_ERROR_CODES = {
    INVALID_TOKEN: 'messaging/registration-token-not-registered',
    INVALID_ARGUMENT: 'messaging/invalid-argument',
    QUOTA_EXCEEDED: 'messaging/quota-exceeded',
    SENDER_ID_MISMATCH: 'messaging/mismatched-credential',
    SERVER_UNAVAILABLE: 'messaging/server-unavailable',
    INTERNAL_ERROR: 'messaging/internal-error',
    UNKNOWN: 'messaging/unknown-error',
} as const;
