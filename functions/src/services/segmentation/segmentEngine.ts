/**
 * WittyKeys Campaign Automation Engine - Segmentation Engine
 *
 * Core logic for computing user segments based on:
 * - Subscription status
 * - Activation score
 * - AI feature usage
 * - Tutorial completion
 * - Activity recency
 */

import * as admin from 'firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import {
    SegmentDocument,
    SegmentCriterion,
    SegmentUserResult,
    PREDEFINED_SEGMENTS
} from '../../types/campaigns';
import { SubscriptionDocument, UserDocument } from '../../subscriptionTypes';

// Lazy initialization to avoid module-level Firebase access
function getDb(): FirebaseFirestore.Firestore {
    return admin.firestore();
}

// ============================================================================
// USER DATA AGGREGATION
// ============================================================================

interface AggregatedUserData {
    user_id: string;
    email?: string;
    phone?: string;
    fcm_token?: string;

    // From users collection
    tutorial_completed?: boolean;
    tutorial_skipped?: boolean;
    activation_score?: number;
    ai_feature_use_count?: number;
    days_since_install?: number;
    last_active_date?: Date;

    // From subscriptions collection
    subscription_status?: string;
    tokens_remaining?: number;
    is_subscribed?: boolean;

    // From device_activations collection (for anonymous users)
    device_activation_score?: number;
}

/**
 * Fetch and aggregate all user data needed for segmentation
 */
export async function fetchAllUsersForSegmentation(): Promise<AggregatedUserData[]> {
    console.log('[SegmentEngine] Starting user data aggregation...');

    const users: AggregatedUserData[] = [];
    const pageSize = 1000;
    let lastDoc: FirebaseFirestore.DocumentSnapshot | null = null;

    // Fetch all users in batches
    while (true) {
        let query = getDb().collection('users')
            .orderBy(admin.firestore.FieldPath.documentId())
            .limit(pageSize);

        if (lastDoc) {
            query = query.startAfter(lastDoc);
        }

        const snapshot = await query.get();
        if (snapshot.empty) break;

        for (const doc of snapshot.docs) {
            const userData = doc.data() as Partial<UserDocument & {
                tutorial_completed?: boolean;
                tutorial_skipped?: boolean;
                activation_score?: number;
                ai_feature_use_count?: number;
                created_at?: Timestamp;
                last_active?: Timestamp;
            }>;

            const aggregated: AggregatedUserData = {
                user_id: doc.id,
                email: isEmail(doc.id) ? doc.id : undefined,
                phone: isPhone(doc.id) ? doc.id : undefined,
                fcm_token: userData.fcmToken || undefined,
                tutorial_completed: userData.tutorial_completed,
                tutorial_skipped: userData.tutorial_skipped,
                activation_score: userData.activation_score ?? 0,
                ai_feature_use_count: userData.ai_feature_use_count ?? 0,
            };

            // Calculate days since install
            if (userData.created_at) {
                const installDate = userData.created_at.toDate();
                const now = new Date();
                aggregated.days_since_install = Math.floor(
                    (now.getTime() - installDate.getTime()) / (1000 * 60 * 60 * 24)
                );
            }

            // Calculate last active
            if (userData.last_active) {
                aggregated.last_active_date = userData.last_active.toDate();
            }

            users.push(aggregated);
        }

        lastDoc = snapshot.docs[snapshot.docs.length - 1];
        console.log(`[SegmentEngine] Fetched ${users.length} users so far...`);
    }

    // Enrich with subscription data
    await enrichWithSubscriptionData(users);

    console.log(`[SegmentEngine] Total users aggregated: ${users.length}`);
    return users;
}

/**
 * Enrich user data with subscription information
 */
async function enrichWithSubscriptionData(users: AggregatedUserData[]): Promise<void> {
    console.log('[SegmentEngine] Enriching with subscription data...');

    // Build a map for quick lookup
    const userMap = new Map<string, AggregatedUserData>();
    users.forEach(u => userMap.set(u.user_id, u));

    // Fetch all active subscriptions
    const subsSnapshot = await getDb().collection('subscriptions')
        .where('status', 'in', ['ACTIVE', 'FREE_TRIAL', 'EXPIRED', 'CANCELED', 'PAUSED'])
        .get();

    for (const doc of subsSnapshot.docs) {
        const sub = doc.data() as SubscriptionDocument;
        const user = userMap.get(sub.user_id);

        if (user) {
            user.subscription_status = sub.status;
            user.is_subscribed = sub.status === 'ACTIVE';

            // Calculate tokens remaining (for free trial users)
            const MAX_FREE_TOKENS = 2000;
            user.tokens_remaining = MAX_FREE_TOKENS - (sub.consumed_tokens || 0);
        }
    }

    console.log(`[SegmentEngine] Enriched ${subsSnapshot.size} subscription records`);
}

// ============================================================================
// SEGMENT COMPUTATION
// ============================================================================

/**
 * Compute which users belong to a given segment
 */
export function computeSegmentUsers(
    users: AggregatedUserData[],
    segment: SegmentDocument
): AggregatedUserData[] {
    return users.filter(user => userMatchesSegment(user, segment));
}

/**
 * Check if a user matches a segment's criteria
 */
function userMatchesSegment(user: AggregatedUserData, segment: SegmentDocument): boolean {
    const { criteria, recency_filter } = segment.definition;
    // Note: exclude_recently_messaged_days will be implemented in Phase 4 (event tracking)

    // Check recency filters first (most common exclusion)
    if (recency_filter) {
        const { last_active_within_days, min_days_since_install, max_days_since_install } = recency_filter;

        // Check days since install
        if (min_days_since_install !== undefined && (user.days_since_install ?? 0) < min_days_since_install) {
            return false;
        }
        if (max_days_since_install !== undefined && (user.days_since_install ?? 0) > max_days_since_install) {
            return false;
        }

        // Check last active (for dormant detection)
        if (last_active_within_days !== undefined && user.last_active_date) {
            const daysSinceActive = Math.floor(
                (Date.now() - user.last_active_date.getTime()) / (1000 * 60 * 60 * 24)
            );
            if (daysSinceActive > last_active_within_days) {
                return false;
            }
        }
    }

    // Check all criteria
    if (criteria.length === 0) {
        return true; // No criteria = match all (filtered by recency only)
    }

    let result = evaluateCriterion(user, criteria[0]);

    for (let i = 1; i < criteria.length; i++) {
        const criterion = criteria[i];
        const criterionResult = evaluateCriterion(user, criterion);

        if (criterion.logic === 'OR') {
            result = result || criterionResult;
        } else {
            // Default to AND
            result = result && criterionResult;
        }
    }

    return result;
}

/**
 * Evaluate a single criterion against user data
 */
function evaluateCriterion(user: AggregatedUserData, criterion: SegmentCriterion): boolean {
    const { field, operator, value } = criterion;

    // Get the user's value for this field
    const userValue = getUserFieldValue(user, field);

    switch (operator) {
        case '==':
            return userValue === value;
        case '!=':
            return userValue !== value;
        case '>':
            return typeof userValue === 'number' && userValue > value;
        case '<':
            return typeof userValue === 'number' && userValue < value;
        case '>=':
            return typeof userValue === 'number' && userValue >= value;
        case '<=':
            return typeof userValue === 'number' && userValue <= value;
        case 'in':
            return Array.isArray(value) && value.includes(userValue);
        case 'not_in':
            return Array.isArray(value) && !value.includes(userValue);
        case 'contains':
            return typeof userValue === 'string' && userValue.includes(value);
        case 'array_contains':
            return Array.isArray(userValue) && userValue.includes(value);
        default:
            console.warn(`[SegmentEngine] Unknown operator: ${operator}`);
            return false;
    }
}

/**
 * Get a field value from aggregated user data
 */
function getUserFieldValue(user: AggregatedUserData, field: string): any {
    switch (field) {
        case 'tutorial_completed':
            return user.tutorial_completed;
        case 'tutorial_skipped':
            return user.tutorial_skipped;
        case 'activation_score':
            return user.activation_score ?? 0;
        case 'ai_feature_use_count':
            return user.ai_feature_use_count ?? 0;
        case 'subscription_status':
            return user.subscription_status;
        case 'tokens_remaining':
            return user.tokens_remaining ?? 0;
        case 'is_subscribed':
            return user.is_subscribed ?? false;
        case 'days_since_install':
            return user.days_since_install ?? 0;
        default:
            console.warn(`[SegmentEngine] Unknown field: ${field}`);
            return undefined;
    }
}

// ============================================================================
// SEGMENT REFRESH (Main Entry Point)
// ============================================================================

/**
 * Refresh all segments and update stats in Firestore
 */
export async function refreshAllSegments(): Promise<{
    segments_updated: number;
    total_users: number;
    segment_counts: Record<string, number>;
}> {
    console.log('[SegmentEngine] Starting daily segment refresh...');

    // 1. Fetch all user data
    const users = await fetchAllUsersForSegmentation();
    const totalUsers = users.length;

    // 2. Get all active segment definitions
    const segmentsSnapshot = await getDb().collection('campaign_segments')
        .where('is_active', '==', true)
        .get();

    // If no segments exist, initialize with predefined segments
    if (segmentsSnapshot.empty) {
        console.log('[SegmentEngine] No segments found, initializing predefined segments...');
        await initializePredefinedSegments();

        // Re-fetch after initialization
        const newSnapshot = await getDb().collection('campaign_segments')
            .where('is_active', '==', true)
            .get();

        return refreshSegmentsFromSnapshot(newSnapshot, users, totalUsers);
    }

    return refreshSegmentsFromSnapshot(segmentsSnapshot, users, totalUsers);
}

async function refreshSegmentsFromSnapshot(
    segmentsSnapshot: FirebaseFirestore.QuerySnapshot,
    users: AggregatedUserData[],
    totalUsers: number
): Promise<{
    segments_updated: number;
    total_users: number;
    segment_counts: Record<string, number>;
}> {
    const segmentCounts: Record<string, number> = {};
    const batch = getDb().batch();
    const now = Timestamp.now();

    for (const doc of segmentsSnapshot.docs) {
        const segment = { id: doc.id, ...doc.data() } as SegmentDocument;

        // Compute segment users
        const segmentUsers = computeSegmentUsers(users, segment);
        const count = segmentUsers.length;
        segmentCounts[segment.name] = count;

        // Calculate average metrics for segment
        const avgActivationScore = segmentUsers.length > 0
            ? segmentUsers.reduce((sum, u) => sum + (u.activation_score ?? 0), 0) / segmentUsers.length
            : 0;

        const avgAiUsage = segmentUsers.length > 0
            ? segmentUsers.reduce((sum, u) => sum + (u.ai_feature_use_count ?? 0), 0) / segmentUsers.length
            : 0;

        // Update segment stats
        batch.update(doc.ref, {
            'stats.total_users': count,
            'stats.percentage_of_total': totalUsers > 0 ? (count / totalUsers) * 100 : 0,
            'stats.last_computed_at': now,
            'stats.avg_activation_score': Math.round(avgActivationScore),
            'stats.avg_ai_feature_usage': Math.round(avgAiUsage * 10) / 10,
            updated_at: now
        });

        console.log(`[SegmentEngine] Segment "${segment.name}": ${count} users`);
    }

    await batch.commit();

    const duration = Date.now() - Date.now();
    console.log(`[SegmentEngine] Refresh complete. ${segmentsSnapshot.size} segments updated in ${duration}ms`);

    return {
        segments_updated: segmentsSnapshot.size,
        total_users: totalUsers,
        segment_counts: segmentCounts
    };
}

/**
 * Initialize predefined segments in Firestore
 */
export async function initializePredefinedSegments(): Promise<void> {
    console.log('[SegmentEngine] Initializing predefined segments...');
    const batch = getDb().batch();
    const now = Timestamp.now();

    for (const segment of PREDEFINED_SEGMENTS) {
        const docRef = getDb().collection('campaign_segments').doc();
        batch.set(docRef, {
            ...segment,
            stats: {
                total_users: 0,
                percentage_of_total: 0,
                last_computed_at: now,
                avg_activation_score: 0,
                avg_ai_feature_usage: 0
            },
            created_at: now,
            updated_at: now
        });
    }

    await batch.commit();
    console.log(`[SegmentEngine] Initialized ${PREDEFINED_SEGMENTS.length} predefined segments`);
}

/**
 * Get users for a specific segment (for campaign execution)
 */
export async function getSegmentUsers(segmentId: string): Promise<SegmentUserResult[]> {
    // Get segment definition
    const segmentDoc = await getDb().collection('campaign_segments').doc(segmentId).get();
    if (!segmentDoc.exists) {
        throw new Error(`Segment not found: ${segmentId}`);
    }

    const segment = { id: segmentDoc.id, ...segmentDoc.data() } as SegmentDocument;

    // Fetch all users and compute segment
    const users = await fetchAllUsersForSegmentation();
    const segmentUsers = computeSegmentUsers(users, segment);

    // Convert to SegmentUserResult format
    return segmentUsers.map(u => ({
        user_id: u.user_id,
        segment_ids: [segmentId],
        email: u.email,
        phone: u.phone,
        fcm_token: u.fcm_token
    }));
}

/**
 * Get users for multiple segments (union)
 */
export async function getMultiSegmentUsers(segmentIds: string[]): Promise<SegmentUserResult[]> {
    const users = await fetchAllUsersForSegmentation();
    const userSegmentMap = new Map<string, SegmentUserResult>();

    for (const segmentId of segmentIds) {
        const segmentDoc = await getDb().collection('campaign_segments').doc(segmentId).get();
        if (!segmentDoc.exists) continue;

        const segment = { id: segmentDoc.id, ...segmentDoc.data() } as SegmentDocument;
        const segmentUsers = computeSegmentUsers(users, segment);

        for (const user of segmentUsers) {
            const existing = userSegmentMap.get(user.user_id);
            if (existing) {
                existing.segment_ids.push(segmentId);
            } else {
                userSegmentMap.set(user.user_id, {
                    user_id: user.user_id,
                    segment_ids: [segmentId],
                    email: user.email,
                    phone: user.phone,
                    fcm_token: user.fcm_token
                });
            }
        }
    }

    return Array.from(userSegmentMap.values());
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function isEmail(v: string | undefined | null): boolean {
    return !!v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function isPhone(v: string | undefined | null): boolean {
    return !!v && /^\+?[1-9]\d{7,14}$/.test(v);
}
