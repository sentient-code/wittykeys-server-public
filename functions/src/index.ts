/**
 * Import function triggers from their respective submodules:
 *
 * import {onCall} from "firebase-functions/v2/https";
 * import {onDocumentWritten} from "firebase-functions/v2/firestore";
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

import { onCall, HttpsError, onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
// import * as logger from "firebase-functions/logger";
import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import { parseAndVerifyNotification, processSubscriptionUpdate, chunk } from "./helpers";
import { UserDocument } from "./subscriptionTypes";
import { defineSecret } from "firebase-functions/params";
import { createGooglePlaySubscriptionClient } from "./subscriptions/googlePlaySubscriptionClient";
import { createSubscriptionEntitlementStore } from "./subscriptions/subscriptionEntitlementStore";
import { createSubscriptionEntitlementService } from "./subscriptions/subscriptionEntitlementService";
import { verifyPubSubPushToken } from "./subscriptions/pubSubPushAuth";
import { summarizeSubscriptionWebhookError } from "./subscriptions/subscriptionWebhookError";

// SFOS Observability
import { BackendLoggers } from "./utils/structuredLogger";

// Campaign Automation Engine Imports
import { refreshAllSegments, initializePredefinedSegments, getMultiSegmentUsers } from "./services/segmentation/segmentEngine";
import { createCampaign, approveCampaign, executeCampaign, getCampaignsByStatus, getScheduledCampaignsReadyToExecute } from "./services/campaigns/campaignManager";
import { CreateCampaignInput } from "./types/campaigns";
// Public showcase note: production credentials are supplied by the Firebase
// runtime or local emulator configuration. Service-account JSON files are never
// committed to this repository.
admin.initializeApp();

function createDefaultSubscriptionEntitlementService() {
    const googleClient = createGooglePlaySubscriptionClient();
    return createSubscriptionEntitlementService({
        googleClient,
        store: createSubscriptionEntitlementStore(),
    });
}

type CallableAuth = {
    uid?: string;
    token?: {
        email?: unknown;
        phone_number?: unknown;
    };
};

function requireAuthenticatedIdentity(auth: CallableAuth | undefined) {
    const uid = auth?.uid;
    if (!uid) {
        throw new HttpsError("unauthenticated", "Authentication is required.");
    }

    return {
        uid,
        email: typeof auth?.token?.email === "string" ? auth.token.email : null,
        phoneNumber: typeof auth?.token?.phone_number === "string" ? auth.token.phone_number : null,
    };
}

function requireObjectData(data: unknown): Record<string, unknown> {
    return data && typeof data === "object" ? data as Record<string, unknown> : {};
}

function requirePurchaseList(value: unknown): Array<{ productId: string; purchaseToken: string }> {
    if (!Array.isArray(value)) {
        throw new HttpsError("invalid-argument", "purchases must be an array.");
    }
    if (value.length > 5) {
        throw new HttpsError("invalid-argument", "At most 5 purchases can be restored at once.");
    }

    const seen = new Set<string>();
    const purchases = value.map((purchase) => {
        const record = requireObjectData(purchase);
        if (typeof record.productId !== "string" || typeof record.purchaseToken !== "string") {
            throw new HttpsError("invalid-argument", "Each purchase must include productId and purchaseToken strings.");
        }
        return {
            productId: record.productId,
            purchaseToken: record.purchaseToken,
        };
    });

    return purchases.filter((purchase) => {
        const key = `${purchase.productId}\n${purchase.purchaseToken}`;
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
}

/**
 * Health check endpoint for monitoring.
 * Returns 200 with system status.
 */
export const healthHttp = onRequest(
    {
        timeoutSeconds: 30,
        memory: "256MiB",
        cors: true,
    },
    async (req, res) => {
        const logger = BackendLoggers.health;
        const trace = logger.startTrace("health_check");

        try {
            logger.info(trace, "CHECK_STARTED", {});

            // Check Firestore connectivity
            const firestoreOk = await admin.firestore()
                .collection("_health")
                .doc("ping")
                .set({
                    timestamp: admin.firestore.FieldValue.serverTimestamp(),
                    checked_at: new Date().toISOString()
                })
                .then(() => true)
                .catch(() => false);

            logger.info(trace, "FIRESTORE_CHECK", { ok: firestoreOk });

            // Get last segment refresh timestamp
            let lastSegmentRefresh = "unknown";
            try {
                const segSnap = await admin.firestore()
                    .collection("campaign_segments")
                    .orderBy("refreshed_at", "desc")
                    .limit(1)
                    .get();
                if (!segSnap.empty) {
                    lastSegmentRefresh = segSnap.docs[0].data().refreshed_at?.toDate()?.toISOString() || "unknown";
                }
            } catch (e) {
                lastSegmentRefresh = "error";
            }

            // Get user count
            let userCount = 0;
            try {
                const usersSnap = await admin.firestore()
                    .collection("users")
                    .count()
                    .get();
                userCount = usersSnap.data().count;
            } catch (e) {
                userCount = -1;
            }

            const status = firestoreOk ? "healthy" : "degraded";

            logger.info(trace, "CHECK_COMPLETE", {
                status,
                firestore_ok: firestoreOk,
                user_count: userCount,
                last_segment_refresh: lastSegmentRefresh,
            });
            logger.endTrace(trace, firestoreOk ? "success" : "partial", { status });

            res.status(firestoreOk ? 200 : 503).json({
                status,
                timestamp: new Date().toISOString(),
                version: "7.1-mvp",
                checks: {
                    firestore: firestoreOk ? "ok" : "error",
                    last_segment_refresh: lastSegmentRefresh,
                    user_count: userCount,
                },
            });
        } catch (error: any) {
            logger.error(trace, "CHECK_FAILED", { error: error.message });
            logger.endTrace(trace, "error", { error: error.message });
            res.status(500).json({
                status: "error",
                timestamp: new Date().toISOString(),
                error: error.message,
            });
        }
    }
);

export const subscriptionUpdates = functions.https.onRequest(async (req, res) => {
    const logger = BackendLoggers.subscription;
    const trace = logger.startTrace("subscription_webhook");

    try {
        logger.info(trace, "WEBHOOK_RECEIVED", {
            method: req.method,
            has_message: !!req.body?.message,
        });

        if (req.method !== 'POST') {
            logger.warn(trace, "INVALID_METHOD", { method: req.method });
            logger.endTrace(trace, "error", { reason: "invalid_method" });
            res.status(405).send('Method not allowed');
            return;
        }

        await verifyPubSubPushToken(req);

        // Validate request
        if (!req.body?.message?.data) {
            logger.warn(trace, "INVALID_REQUEST", { reason: "missing_message_data" });
            logger.endTrace(trace, "error", { reason: "invalid_request" });
            res.status(400).send('Invalid request: missing message data');
            return;
        }

        // Parse and verify the notification
        const { jsonData } = await parseAndVerifyNotification(req.body.message);

        logger.info(trace, "NOTIFICATION_PARSED", {
            notification_type: jsonData?.subscriptionNotification?.notificationType || "unknown",
        });

        if (!jsonData.subscriptionNotification) {
            logger.info(trace, "NOTIFICATION_IGNORED", {
                reason: "non_subscription_notification",
                has_test_notification: Boolean(jsonData.testNotification),
                has_one_time_product_notification: Boolean(jsonData.oneTimeProductNotification),
                has_voided_purchase_notification: Boolean(jsonData.voidedPurchaseNotification),
            });
            logger.endTrace(trace, "success", { reason: "non_subscription_notification" });
            res.status(200).send('Notification ignored');
            return;
        }

        // Process the subscription update
        await processSubscriptionUpdate(jsonData);

        logger.info(trace, "SUBSCRIPTION_UPDATED", {});
        logger.endTrace(trace, "success", {});

        res.status(200).send('Subscription updated successfully');
    } catch (error: any) {
        const errorSummary = summarizeSubscriptionWebhookError(error);
        logger.error(trace, "WEBHOOK_ERROR", {
            reason: "subscription_update_failed",
            ...errorSummary,
        });
        logger.endTrace(trace, "error", {
            reason: "subscription_update_failed",
            ...errorSummary,
        });
        res.status(500).send('Internal server error');
    }
});

export const verifySubscriptionPurchase = onCall(async (request) => {
    const authIdentity = requireAuthenticatedIdentity(request.auth);
    const data = requireObjectData(request.data);
    const service = createDefaultSubscriptionEntitlementService();

    return service.verifySubscriptionPurchase({
        uid: authIdentity.uid,
        authIdentity,
        packageName: typeof data.packageName === "string" ? data.packageName : "",
        productId: typeof data.productId === "string" ? data.productId : "",
        purchaseToken: typeof data.purchaseToken === "string" ? data.purchaseToken : "",
    });
});

export const restoreSubscriptionPurchases = onCall(async (request) => {
    const authIdentity = requireAuthenticatedIdentity(request.auth);
    const data = requireObjectData(request.data);
    const service = createDefaultSubscriptionEntitlementService();

    return service.restoreSubscriptionPurchases({
        uid: authIdentity.uid,
        authIdentity,
        packageName: typeof data.packageName === "string" ? data.packageName : "",
        purchases: requirePurchaseList(data.purchases),
    });
});

export const getEntitlementSnapshot = onCall(async (request) => {
    const authIdentity = requireAuthenticatedIdentity(request.auth);
    const service = createDefaultSubscriptionEntitlementService();

    return service.getEntitlementSnapshot(authIdentity.uid);
});

// Cloud Function to acknowledge a subscription purchase
export const acknowledgeSubscriptionPurchase = onCall(
    async (_data, _context) => {
        const logger = BackendLoggers.subscription;
        const trace = logger.startTrace("acknowledge_purchase");

        logger.warn(trace, "LEGACY_ACKNOWLEDGE_DISABLED", {});
        logger.endTrace(trace, "error", { reason: "use_verify_subscription_purchase" });
        throw new HttpsError("failed-precondition", "Use verifySubscriptionPurchase.");
    }
);

// Get API key from environment
// Set via: firebase functions:secrets:set OPENAI_KEY
// Or use config: firebase functions:config:set openai.key="sk-xxx"
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";

// Claude API (Build 6.3 - SmartAssistantBar)
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
const AXIOM_API_KEY = defineSecret("AXIOM_API_KEY");
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";

/**
 * HTTP proxy for OpenAI API calls - NO AUTH REQUIRED
 * POST /proxyOpenAIHttp
 */
export const proxyOpenAIHttp = onRequest(
    {
        secrets: [OPENAI_API_KEY],
        timeoutSeconds: 60,
        memory: "256MiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== 'POST') {
            res.status(405).json({ error: 'Method not allowed' });
            return;
        }

        const logger = BackendLoggers.claudeProxy; // Reuse for all AI proxies
        const parentTraceId = req.headers["x-trace-id"] as string | undefined;
        const trace = logger.startTrace("openai_proxy", parentTraceId);

        const { messages } = req.body?.data || req.body || {};

        logger.info(trace, "REQUEST_RECEIVED", {
            message_count: messages?.length || 0,
            has_parent_trace: !!parentTraceId,
        });

        if (!messages || !Array.isArray(messages)) {
            logger.warn(trace, "VALIDATION_FAILED", { reason: "invalid_messages" });
            logger.endTrace(trace, "error", { reason: "invalid_messages" });
            res.status(400).json({ error: 'messages array is required' });
            return;
        }

        const apiKey = OPENAI_API_KEY.value();
        if (!apiKey) {
            logger.error(trace, "API_KEY_MISSING", {});
            logger.endTrace(trace, "error", { reason: "api_key_not_configured" });
            res.status(500).json({ error: 'AI service not configured' });
            return;
        }

        const model = "gpt-4.1-nano";
        logger.info(trace, "CALLING_OPENAI", { model });

        const startTime = Date.now();

        try {
            const response = await fetch(OPENAI_API_URL, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model,
                    messages: messages,
                    max_tokens: 1024,
                    temperature: 0.5,
                    top_p: 1.0
                })
            });

            const latencyMs = Date.now() - startTime;

            if (!response.ok) {
                const errorText = await response.text();
                logger.error(trace, "OPENAI_API_ERROR", {
                    status: response.status,
                    error_preview: errorText.substring(0, 200),
                    latency_ms: latencyMs,
                });
                logger.endTrace(trace, "error", { status: response.status });
                res.status(500).json({ error: 'AI service error: ' + response.status });
                return;
            }

            const result = await response.json();

            const inputTokens = result.usage?.prompt_tokens || 0;
            const outputTokens = result.usage?.completion_tokens || 0;
            // GPT-4.1-nano pricing estimate
            const costUsd = (inputTokens * 0.10 + outputTokens * 0.30) / 1_000_000;

            logger.info(trace, "RESPONSE_SUCCESS", {
                model,
                input_tokens: inputTokens,
                output_tokens: outputTokens,
                latency_ms: latencyMs,
                cost_usd: costUsd,
            });
            logger.endTrace(trace, "success", {
                model,
                total_tokens: inputTokens + outputTokens,
                cost_usd: costUsd,
                latency_ms: latencyMs,
            });

            res.status(200).json(result);

        } catch (error: any) {
            const latencyMs = Date.now() - startTime;
            logger.error(trace, "PROXY_ERROR", { error: error.message, latency_ms: latencyMs });
            logger.endTrace(trace, "error", { error: error.message });
            res.status(500).json({ error: 'Failed to call AI service: ' + error.message });
        }
    }
);

/**
 * HTTP proxy for vision/image API calls - NO AUTH REQUIRED
 * POST /proxyOpenAIVisionHttp
 */
export const proxyOpenAIVisionHttp = onRequest(
    {
        secrets: [OPENAI_API_KEY],
        timeoutSeconds: 120,
        memory: "512MiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== 'POST') {
            res.status(405).json({ error: 'Method not allowed' });
            return;
        }

        const logger = BackendLoggers.claudeProxy;
        const parentTraceId = req.headers["x-trace-id"] as string | undefined;
        const trace = logger.startTrace("openai_vision_proxy", parentTraceId);

        const { messages } = req.body?.data || req.body || {};

        logger.info(trace, "REQUEST_RECEIVED", {
            message_count: messages?.length || 0,
            has_parent_trace: !!parentTraceId,
        });

        if (!messages || !Array.isArray(messages)) {
            logger.warn(trace, "VALIDATION_FAILED", { reason: "invalid_messages" });
            logger.endTrace(trace, "error", { reason: "invalid_messages" });
            res.status(400).json({ error: 'messages array is required' });
            return;
        }

        const apiKey = OPENAI_API_KEY.value();
        if (!apiKey) {
            logger.error(trace, "API_KEY_MISSING", {});
            logger.endTrace(trace, "error", { reason: "api_key_not_configured" });
            res.status(500).json({ error: 'AI service not configured' });
            return;
        }

        const model = "gpt-4o";
        logger.info(trace, "CALLING_OPENAI_VISION", { model });

        const startTime = Date.now();

        try {
            const response = await fetch(OPENAI_API_URL, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model,
                    messages: messages,
                    max_tokens: 400
                })
            });

            const latencyMs = Date.now() - startTime;

            if (!response.ok) {
                const errorText = await response.text();
                logger.error(trace, "OPENAI_VISION_ERROR", {
                    status: response.status,
                    error_preview: errorText.substring(0, 200),
                    latency_ms: latencyMs,
                });
                logger.endTrace(trace, "error", { status: response.status });
                res.status(500).json({ error: 'AI service error: ' + response.status });
                return;
            }

            const result = await response.json();

            const inputTokens = result.usage?.prompt_tokens || 0;
            const outputTokens = result.usage?.completion_tokens || 0;
            // GPT-4o pricing
            const costUsd = (inputTokens * 2.50 + outputTokens * 10.0) / 1_000_000;

            logger.info(trace, "RESPONSE_SUCCESS", {
                model,
                input_tokens: inputTokens,
                output_tokens: outputTokens,
                latency_ms: latencyMs,
                cost_usd: costUsd,
            });
            logger.endTrace(trace, "success", {
                model,
                total_tokens: inputTokens + outputTokens,
                cost_usd: costUsd,
                latency_ms: latencyMs,
            });

            res.status(200).json(result);

        } catch (error: any) {
            const latencyMs = Date.now() - startTime;
            logger.error(trace, "VISION_PROXY_ERROR", { error: error.message, latency_ms: latencyMs });
            logger.endTrace(trace, "error", { error: error.message });
            res.status(500).json({ error: 'Failed to call AI service: ' + error.message });
        }
    }
);


/* ========================= PUSH by fcmtoken (new) ========================== */
/**
 * POST /sendBulkPushByFcmToken
 * Body: { "title": "...", "body": "...", "data": { ... }, "dryRun": false }
 * Sends push to all users with a non-empty `fcmtoken` string.
 */
export const sendBulkPushByFcmToken = functions.https.onRequest(
    async (req, res): Promise<void> => {
        if (req.method !== "POST") { res.status(405).send("Use POST with JSON body"); return; }
        const { title, body, data = {}, dryRun = false } = req.body || {};
        if (!title || !body) { res.status(400).json({ error: "title and body required" }); return; }

        const pageSize = 1000;
        let last: FirebaseFirestore.DocumentSnapshot | null = null;

        // collect tokens from `token`
        const allTokens = new Set<string>();
        while (true) {
            let q = admin.firestore().collection("users")
                .orderBy(admin.firestore.FieldPath.documentId())
                .limit(pageSize);
            if (last) q = q.startAfter(last);
            const snap = await q.get();
            if (snap.empty) break;

            for (const doc of snap.docs) {
                const u = doc.data() as Partial<UserDocument>;
                const t = (u.fcmToken || "").trim();
                if (t) allTokens.add(t);
            }
            last = snap.docs[snap.docs.length - 1];
        }

        const tokens = Array.from(allTokens);
        let success = 0, failure = 0, invalidated = 0;
        const errorCounts: Record<string, number> = {};
        for (const batch of chunk(tokens, 500)) {
            const msg: admin.messaging.MulticastMessage = {
                tokens: batch,
                notification: { title, body },
                data: Object.fromEntries(Object.entries(data).map(([k, v]) => [String(k), String(v)])),
            };
            const resp = await admin.messaging().sendEachForMulticast(msg, !!dryRun);
            resp.responses.forEach((r, idx) => {
                if (!r.success) {
                    const code = (r.error?.code || r.error?.message || 'unknown').toString();
                    errorCounts[code] = (errorCounts[code] || 0) + 1;
                }
            });
            success += resp.successCount;
            failure += resp.failureCount;
            invalidated += resp.responses.filter(r =>
                !r.success && String(r.error?.code || "").includes("registration-token-not-registered")
            ).length;
        }

        res.json({ totalTokens: tokens.length, success, failure, invalidated, dryRun: !!dryRun, errorCounts });
        return;
    }
);


/* ========================= EMAIL by id (new) =============================== */
/**
 * POST /sendBulkEmailById
 * Body: { "subject": "...", "html": "<p>...</p>", "text": "fallback", "dryRun": false }
 * Sends email to users whose `id` looks like an email.
 * Requires env: SENDGRID_API_KEY, EMAIL_FROM
 */
// export const sendBulkEmailById = functions.https.onRequest(
//     async (req, res): Promise<void> => {
//         if (req.method !== "POST") { res.status(405).send("Use POST with JSON body"); return; }
//         const { subject, html, text, dryRun = false } = req.body || {};
//         if (!subject || (!html && !text)) { res.status(400).json({ error: "subject and html or text required" }); return; }

//         const SENDGRID_API_KEY = process.env.SENDGRID_API_KEY;
//         const EMAIL_FROM = process.env.EMAIL_FROM;
//         if (!SENDGRID_API_KEY || !EMAIL_FROM) { res.status(500).json({ error: "Missing SENDGRID_API_KEY or EMAIL_FROM" }); return; }
//         sgMail.setApiKey(SENDGRID_API_KEY);

//         const pageSize = 1000;
//         let last: FirebaseFirestore.DocumentSnapshot | null = null;
//         let attempted = 0, sent = 0, skipped = 0;

//         while (true) {
//             let q = admin.firestore().collection("users")
//                 .orderBy(admin.firestore.FieldPath.documentId())
//                 .limit(pageSize);
//             if (last) q = q.startAfter(last);
//             const snap = await q.get();
//             if (snap.empty) break;

//             for (const doc of snap.docs) {
//                 const u = doc.data() as Partial<UserDocument>;
//                 const recipient = (u.id || "").trim();
//                 if (!isEmail(recipient)) { skipped++; continue; }
//                 attempted++;
//                 if (dryRun) continue;
//                 try {
//                     await sgMail.send({
//                         to: recipient,
//                         from: EMAIL_FROM,
//                         subject,
//                         html: html || undefined,
//                         text: text || undefined,
//                         headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
//                     });
//                     sent++;
//                 } catch (e) {
//                     console.error("SendGrid error", recipient, e);
//                 }
//             }
//             last = snap.docs[snap.docs.length - 1];
//         }

//         res.json({ attempted, sent, skipped, dryRun: !!dryRun });
//         return;
//     }
// );

/* ========================== SMS by id (new) =============================== */
/**
 * POST /sendBulkSmsById
 * Body: { "text": "message", "dryRun": false }
 * Sends SMS to users whose `id` looks like an E.164 phone (e.g., +91XXXXXXXXXX).
 * Requires env: TWILIO_SID, TWILIO_AUTH, TWILIO_FROM
 */
// export const sendBulkSmsById = functions.https.onRequest(
//     async (req, res): Promise<void> => {
//         if (req.method !== "POST") { res.status(405).send("Use POST with JSON body"); return; }
//         const { text, dryRun = false } = req.body || {};
//         if (!text) { res.status(400).json({ error: "text is required" }); return; }

//         const TWILIO_SID = process.env.TWILIO_SID;
//         const TWILIO_AUTH = process.env.TWILIO_AUTH;
//         const TWILIO_FROM = process.env.TWILIO_FROM;
//         if (!TWILIO_SID || !TWILIO_AUTH || !TWILIO_FROM) {
//             res.status(500).json({ error: "Missing TWILIO_SID/TWILIO_AUTH/TWILIO_FROM" }); return;
//         }
//         const client = twilio(TWILIO_SID, TWILIO_AUTH);

//         const pageSize = 1000;
//         let last: FirebaseFirestore.DocumentSnapshot | null = null;
//         let attempted = 0, sent = 0, skipped = 0;

//         while (true) {
//             let q = admin.firestore().collection("users")
//                 .orderBy(admin.firestore.FieldPath.documentId())
//                 .limit(pageSize);
//             if (last) q = q.startAfter(last);
//             const snap = await q.get();
//             if (snap.empty) break;

//             for (const doc of snap.docs) {
//                 const u = doc.data() as Partial<UserDocument>;
//                 const to = (u.id || "").trim();
//                 if (!isPhone(to)) { skipped++; continue; }
//                 attempted++;
//                 if (dryRun) continue;
//                 try {
//                     await client.messages.create({ to, from: TWILIO_FROM, body: text });
//                     sent++;
//                 } catch (e) {
//                     console.error("Twilio error", to, e);
//                 }
//             }
//             last = snap.docs[snap.docs.length - 1];
//         }

//         res.json({ attempted, sent, skipped, dryRun: !!dryRun });
//         return;
//     }
// );

// ============================================================================
// CAMPAIGN AUTOMATION ENGINE - Cloud Functions
// ============================================================================

/**
 * Daily Audience Refresh - Runs at 6 AM UTC every day
 * Recomputes all user segments for targeting
 */
export const dailyAudienceRefresh = onSchedule(
    {
        schedule: "0 6 * * *",  // 6 AM UTC daily
        timeZone: "UTC",
        timeoutSeconds: 540,    // 9 minutes
        memory: "1GiB"
    },
    async (event) => {
        console.log("[Campaign Engine] Starting daily audience refresh...");
        try {
            const result = await refreshAllSegments();
            console.log(`[Campaign Engine] Refresh complete:`, result);
        } catch (error) {
            console.error("[Campaign Engine] Daily refresh failed:", error);
            throw error;
        }
    }
);

/**
 * Manual Segment Refresh - HTTP trigger for on-demand refresh
 * POST /refreshSegments
 */
export const refreshSegmentsHttp = onRequest(
    {
        timeoutSeconds: 540,
        memory: "1GiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        console.log("[Campaign Engine] Manual segment refresh triggered");
        try {
            const result = await refreshAllSegments();
            res.status(200).json(result);
        } catch (error: any) {
            console.error("[Campaign Engine] Manual refresh failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Initialize Predefined Segments - One-time setup
 * POST /initializeSegments
 */
export const initializeSegmentsHttp = onRequest(
    {
        timeoutSeconds: 120,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        console.log("[Campaign Engine] Initializing predefined segments...");
        try {
            await initializePredefinedSegments();
            res.status(200).json({ success: true, message: "Segments initialized" });
        } catch (error: any) {
            console.error("[Campaign Engine] Initialization failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Create Campaign - Callable function
 */
export const createCampaignFunction = onCall(
    {
        timeoutSeconds: 60,
        memory: "256MiB"
    },
    async (request) => {
        const input = request.data as CreateCampaignInput;
        const createdBy = request.auth?.uid || "system";

        console.log("[Campaign Engine] Creating campaign:", input.name);

        if (!input.name || !input.type || !input.segment_ids || !input.content) {
            throw new HttpsError("invalid-argument", "Missing required fields: name, type, segment_ids, content");
        }

        try {
            const result = await createCampaign(input, createdBy);
            return result;
        } catch (error: any) {
            console.error("[Campaign Engine] Campaign creation failed:", error);
            throw new HttpsError("internal", error.message);
        }
    }
);

/**
 * Approve Campaign - Callable function
 */
export const approveCampaignFunction = onCall(
    {
        timeoutSeconds: 30
    },
    async (request) => {
        const { campaign_id } = request.data;
        const approvedBy = request.auth?.uid || "system";

        if (!campaign_id) {
            throw new HttpsError("invalid-argument", "campaign_id is required");
        }

        console.log("[Campaign Engine] Approving campaign:", campaign_id);

        try {
            const result = await approveCampaign(campaign_id, approvedBy);
            return result;
        } catch (error: any) {
            console.error("[Campaign Engine] Campaign approval failed:", error);
            throw new HttpsError("internal", error.message);
        }
    }
);

/**
 * Execute Campaign - HTTP trigger
 * POST /executeCampaign { campaign_id: string }
 */
export const executeCampaignHttp = onRequest(
    {
        timeoutSeconds: 540,
        memory: "1GiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const { campaign_id } = req.body;

        if (!campaign_id) {
            res.status(400).json({ error: "campaign_id is required" });
            return;
        }

        console.log("[Campaign Engine] Executing campaign:", campaign_id);

        try {
            const result = await executeCampaign({ campaign_id });
            res.status(200).json(result);
        } catch (error: any) {
            console.error("[Campaign Engine] Campaign execution failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Campaign Execution Scheduler - Runs every 15 minutes
 * Checks for scheduled campaigns ready to execute
 */
export const campaignExecutionScheduler = onSchedule(
    {
        schedule: "*/15 * * * *",  // Every 15 minutes
        timeZone: "UTC",
        timeoutSeconds: 540,
        memory: "1GiB"
    },
    async (event) => {
        console.log("[Campaign Engine] Checking for scheduled campaigns...");

        try {
            const campaigns = await getScheduledCampaignsReadyToExecute();

            if (campaigns.length === 0) {
                console.log("[Campaign Engine] No campaigns ready to execute");
                return;
            }

            console.log(`[Campaign Engine] Found ${campaigns.length} campaigns to execute`);

            for (const campaign of campaigns) {
                try {
                    await executeCampaign({ campaign_id: campaign.id! });
                    console.log(`[Campaign Engine] Campaign ${campaign.id} executed successfully`);
                } catch (error) {
                    console.error(`[Campaign Engine] Campaign ${campaign.id} execution failed:`, error);
                }
            }
        } catch (error) {
            console.error("[Campaign Engine] Scheduler error:", error);
            throw error;
        }
    }
);

/**
 * Get Campaigns by Status - HTTP GET
 * GET /getCampaigns?status=draft|scheduled|completed
 */
export const getCampaignsHttp = onRequest(
    {
        timeoutSeconds: 30,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "GET") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const status = req.query.status as string || "draft";

        console.log("[Campaign Engine] Fetching campaigns with status:", status);

        try {
            const campaigns = await getCampaignsByStatus(status as any);
            res.status(200).json({ campaigns, count: campaigns.length });
        } catch (error: any) {
            console.error("[Campaign Engine] Fetch failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Get Segment Users - HTTP POST
 * POST /getSegmentUsers { segment_ids: string[] }
 */
export const getSegmentUsersHttp = onRequest(
    {
        timeoutSeconds: 120,
        memory: "512MiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const { segment_ids } = req.body;

        if (!segment_ids || !Array.isArray(segment_ids)) {
            res.status(400).json({ error: "segment_ids array is required" });
            return;
        }

        console.log("[Campaign Engine] Fetching users for segments:", segment_ids);

        try {
            const users = await getMultiSegmentUsers(segment_ids);
            res.status(200).json({
                users: users.slice(0, 100),  // Return first 100 for preview
                total_count: users.length
            });
        } catch (error: any) {
            console.error("[Campaign Engine] Segment users fetch failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

// ============================================================================
// CAMPAIGN TEMPLATES
// ============================================================================

import { initializeDefaultTemplates, getActiveTemplates, getTemplatesByCategory } from "./services/campaigns/templateEngine";

/**
 * Initialize Default Templates - One-time setup
 * POST /initializeTemplates
 */
export const initializeTemplatesHttp = onRequest(
    {
        timeoutSeconds: 60,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        console.log("[Campaign Engine] Initializing default templates...");
        try {
            await initializeDefaultTemplates();
            res.status(200).json({ success: true, message: "Templates initialized" });
        } catch (error: any) {
            console.error("[Campaign Engine] Template initialization failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Get Templates - HTTP GET
 * GET /getTemplates?category=retention|marketing|survey|onboarding|reactivation
 */
export const getTemplatesHttp = onRequest(
    {
        timeoutSeconds: 30,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "GET") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const category = req.query.category as string | undefined;

        console.log("[Campaign Engine] Fetching templates", category ? `for category: ${category}` : "(all)");

        try {
            const templates = category
                ? await getTemplatesByCategory(category as any)
                : await getActiveTemplates();
            res.status(200).json({ templates, count: templates.length });
        } catch (error: any) {
            console.error("[Campaign Engine] Template fetch failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

// ============================================================================
// EVENT TRACKING
// ============================================================================

import { trackOpened, trackClicked, trackConversion, getCampaignEventCounts } from "./services/tracking/eventTracker";

/**
 * Track Campaign Event - HTTP POST
 * POST /trackEvent { campaign_id, user_id, event_type, channel, ... }
 */
export const trackEventHttp = onRequest(
    {
        timeoutSeconds: 30,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const { campaign_id, user_id, event_type, channel, clicked_link, conversion_value } = req.body;

        if (!campaign_id || !user_id || !event_type || !channel) {
            res.status(400).json({ error: "campaign_id, user_id, event_type, and channel are required" });
            return;
        }

        console.log(`[Campaign Engine] Tracking event: ${event_type} for campaign ${campaign_id}`);

        try {
            switch (event_type) {
                case 'opened':
                    await trackOpened(campaign_id, user_id, channel);
                    break;
                case 'clicked':
                    await trackClicked(campaign_id, user_id, channel, clicked_link);
                    break;
                case 'converted':
                    await trackConversion(campaign_id, user_id, channel, conversion_value);
                    break;
                default:
                    res.status(400).json({ error: `Unsupported event type: ${event_type}` });
                    return;
            }

            res.status(200).json({ success: true, event_type });
        } catch (error: any) {
            console.error("[Campaign Engine] Event tracking failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Get Campaign Event Counts - HTTP GET
 * GET /getCampaignEvents?campaign_id=xxx
 */
export const getCampaignEventsHttp = onRequest(
    {
        timeoutSeconds: 30,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "GET") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const campaign_id = req.query.campaign_id as string;

        if (!campaign_id) {
            res.status(400).json({ error: "campaign_id is required" });
            return;
        }

        console.log(`[Campaign Engine] Fetching events for campaign: ${campaign_id}`);

        try {
            const counts = await getCampaignEventCounts(campaign_id);
            res.status(200).json({ campaign_id, events: counts });
        } catch (error: any) {
            console.error("[Campaign Engine] Event fetch failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

// ============================================================================
// ANALYTICS AGGREGATION
// ============================================================================

import { aggregateCampaignMetrics, getCampaignTrends } from "./services/analytics/aggregator";

/**
 * Aggregate Campaign Metrics - HTTP POST
 * POST /aggregateCampaign { campaign_id }
 */
export const aggregateCampaignHttp = onRequest(
    {
        timeoutSeconds: 120,
        memory: "512MiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const { campaign_id } = req.body;

        if (!campaign_id) {
            res.status(400).json({ error: "campaign_id is required" });
            return;
        }

        console.log(`[Campaign Engine] Aggregating metrics for campaign: ${campaign_id}`);

        try {
            const analysis = await aggregateCampaignMetrics(campaign_id);
            res.status(200).json(analysis);
        } catch (error: any) {
            console.error("[Campaign Engine] Aggregation failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Get Campaign Trends - HTTP GET
 * GET /getCampaignTrends?days=30
 */
export const getCampaignTrendsHttp = onRequest(
    {
        timeoutSeconds: 60,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "GET") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const days = parseInt(req.query.days as string) || 30;

        console.log(`[Campaign Engine] Fetching campaign trends for last ${days} days`);

        try {
            const trends = await getCampaignTrends(days);
            res.status(200).json(trends);
        } catch (error: any) {
            console.error("[Campaign Engine] Trends fetch failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

// ============================================================================
// CLAUDE AI ANALYSIS
// ============================================================================

import { generateCampaignInsights, saveInsightsToAnalysis } from "./integrations/claude/client";
const CLAUDE_API_KEY = defineSecret("CLAUDE_API_KEY");

/**
 * Generate AI Insights - HTTP POST
 * POST /generateInsights { campaign_id, analysis_id }
 */
export const generateInsightsHttp = onRequest(
    {
        secrets: [CLAUDE_API_KEY],
        timeoutSeconds: 120,
        memory: "256MiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const { campaign_id, analysis_id } = req.body;

        if (!campaign_id || !analysis_id) {
            res.status(400).json({ error: "campaign_id and analysis_id are required" });
            return;
        }

        const apiKey = CLAUDE_API_KEY.value();
        if (!apiKey) {
            res.status(500).json({ error: "Claude API key not configured" });
            return;
        }

        console.log(`[Campaign Engine] Generating AI insights for campaign: ${campaign_id}`);

        try {
            // Get campaign and analysis
            const campaignDoc = await admin.firestore().collection('campaigns').doc(campaign_id).get();
            const analysisDoc = await admin.firestore().collection('campaign_analysis').doc(analysis_id).get();

            if (!campaignDoc.exists || !analysisDoc.exists) {
                res.status(404).json({ error: "Campaign or analysis not found" });
                return;
            }

            const campaign = campaignDoc.data() as any;
            const analysis = analysisDoc.data() as any;

            // Generate insights
            const insights = await generateCampaignInsights(campaign, analysis, apiKey);

            // Save to analysis
            await saveInsightsToAnalysis(analysis_id, insights);

            res.status(200).json({ success: true, insights });
        } catch (error: any) {
            console.error("[Campaign Engine] AI insights generation failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

// ============================================================================
// NOTION SYNC
// ============================================================================

import { syncCampaignToNotion, syncAllSegmentsToNotion, syncFromNotion, NotionSyncAction } from "./integrations/notion/sync";
// syncAnalysisToNotion will be used in Phase 5 for automatic analysis sync
const NOTION_API_KEY = defineSecret("NOTION_API_KEY");
const NOTION_CAMPAIGNS_DB = defineSecret("NOTION_CAMPAIGNS_DB");
const NOTION_SEGMENTS_DB = defineSecret("NOTION_SEGMENTS_DB");
const NOTION_ANALYSIS_DB = defineSecret("NOTION_ANALYSIS_DB");

/**
 * Sync Campaign to Notion - HTTP POST
 * POST /syncCampaignToNotion { campaign_id }
 */
export const syncCampaignToNotionHttp = onRequest(
    {
        secrets: [NOTION_API_KEY, NOTION_CAMPAIGNS_DB],
        timeoutSeconds: 60,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const { campaign_id } = req.body;

        if (!campaign_id) {
            res.status(400).json({ error: "campaign_id is required" });
            return;
        }

        const apiKey = NOTION_API_KEY.value();
        const databaseId = NOTION_CAMPAIGNS_DB.value();

        if (!apiKey || !databaseId) {
            res.status(500).json({ error: "Notion configuration missing" });
            return;
        }

        console.log(`[Campaign Engine] Syncing campaign to Notion: ${campaign_id}`);

        try {
            const campaignDoc = await admin.firestore().collection('campaigns').doc(campaign_id).get();

            if (!campaignDoc.exists) {
                res.status(404).json({ error: "Campaign not found" });
                return;
            }

            const campaign = { id: campaignDoc.id, ...campaignDoc.data() } as any;
            const notionPageId = await syncCampaignToNotion(campaign, {
                apiKey,
                campaignsDatabaseId: databaseId,
                segmentsDatabaseId: '',
                analysisDatabaseId: ''
            });

            res.status(200).json({ success: true, notion_page_id: notionPageId });
        } catch (error: any) {
            console.error("[Campaign Engine] Notion sync failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Sync All Segments to Notion - HTTP POST
 * POST /syncSegmentsToNotion
 */
export const syncSegmentsToNotionHttp = onRequest(
    {
        secrets: [NOTION_API_KEY, NOTION_SEGMENTS_DB],
        timeoutSeconds: 120,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const apiKey = NOTION_API_KEY.value();
        const databaseId = NOTION_SEGMENTS_DB.value();

        if (!apiKey || !databaseId) {
            res.status(500).json({ error: "Notion configuration missing" });
            return;
        }

        console.log("[Campaign Engine] Syncing all segments to Notion...");

        try {
            const synced = await syncAllSegmentsToNotion({
                apiKey,
                campaignsDatabaseId: '',
                segmentsDatabaseId: databaseId,
                analysisDatabaseId: ''
            });

            res.status(200).json({ success: true, segments_synced: synced });
        } catch (error: any) {
            console.error("[Campaign Engine] Notion segment sync failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Sync FROM Notion to Firebase - HTTP GET (Notion Button Triggered)
 *
 * This endpoint is called by Notion button clicks.
 *
 * URL Format: /syncFromNotionHttp?page_id=xxx&action=create
 *
 * Actions:
 * - create: Create campaign in Firebase from Notion page
 * - approve: Approve and schedule campaign
 * - pause: Pause active campaign
 * - resume: Resume paused campaign
 * - sync: Pull latest metrics from Firebase to Notion
 * - cancel: Cancel campaign
 *
 * Button Setup in Notion:
 * 1. Add a "Button" property to your Campaigns database
 * 2. Set button action to "Open URL"
 * 3. URL formula: https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id={{id}}&action=create
 *
 * Example URLs:
 * - Publish: ?page_id=abc123&action=create
 * - Approve: ?page_id=abc123&action=approve
 * - Sync Metrics: ?page_id=abc123&action=sync
 */
export const syncFromNotionHttp = onRequest(
    {
        secrets: [NOTION_API_KEY, NOTION_CAMPAIGNS_DB, NOTION_SEGMENTS_DB, NOTION_ANALYSIS_DB],
        timeoutSeconds: 120,
        memory: "512MiB",
        cors: true
    },
    async (req, res) => {
        // Allow GET for Notion button clicks
        if (req.method !== "GET" && req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        // Get parameters from query string (GET) or body (POST)
        const pageId = req.query.page_id as string || req.body?.page_id;
        const action = (req.query.action as string || req.body?.action || 'create') as NotionSyncAction;

        if (!pageId) {
            // Return user-friendly HTML error
            res.status(400).send(generateResultPage(false, 'Missing page_id parameter', action));
            return;
        }

        // Validate action
        const validActions: NotionSyncAction[] = ['create', 'approve', 'pause', 'resume', 'sync', 'cancel'];
        if (!validActions.includes(action)) {
            res.status(400).send(generateResultPage(false, `Invalid action: ${action}`, action));
            return;
        }

        const apiKey = NOTION_API_KEY.value();
        const campaignsDb = NOTION_CAMPAIGNS_DB.value();
        const segmentsDb = NOTION_SEGMENTS_DB.value();
        const analysisDb = NOTION_ANALYSIS_DB.value();

        if (!apiKey || !campaignsDb) {
            res.status(500).send(generateResultPage(false, 'Notion configuration missing. Please set secrets.', action));
            return;
        }

        console.log(`[Campaign Engine] syncFromNotion: page=${pageId}, action=${action}`);

        try {
            const result = await syncFromNotion(pageId, action, {
                apiKey,
                campaignsDatabaseId: campaignsDb,
                segmentsDatabaseId: segmentsDb || '',
                analysisDatabaseId: analysisDb || ''
            });

            if (result.success) {
                console.log(`[Campaign Engine] syncFromNotion success: ${result.message}`);
                // Return user-friendly HTML success page
                res.status(200).send(generateResultPage(true, result.message, action, result.firebase_id));
            } else {
                console.error(`[Campaign Engine] syncFromNotion failed: ${result.error}`);
                res.status(400).send(generateResultPage(false, result.message, action, undefined, result.error));
            }
        } catch (error: any) {
            console.error("[Campaign Engine] syncFromNotion error:", error);
            res.status(500).send(generateResultPage(false, 'Sync failed', action, undefined, error.message));
        }
    }
);

/**
 * Generate a user-friendly HTML result page for Notion button clicks
 */
function generateResultPage(
    success: boolean,
    message: string,
    action: string,
    firebaseId?: string,
    error?: string
): string {
    const statusColor = success ? '#10B981' : '#EF4444';
    const statusIcon = success ? '✅' : '❌';
    const statusText = success ? 'Success' : 'Failed';

    const actionLabels: Record<string, string> = {
        'create': 'Campaign Created',
        'approve': 'Campaign Approved',
        'pause': 'Campaign Paused',
        'resume': 'Campaign Resumed',
        'sync': 'Metrics Synced',
        'cancel': 'Campaign Cancelled'
    };

    return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>WittyKeys - ${actionLabels[action] || action}</title>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
        }
        .card {
            background: white;
            border-radius: 16px;
            padding: 40px;
            max-width: 400px;
            width: 100%;
            box-shadow: 0 20px 60px rgba(0,0,0,0.3);
            text-align: center;
        }
        .icon {
            font-size: 64px;
            margin-bottom: 20px;
        }
        .status {
            font-size: 24px;
            font-weight: 600;
            color: ${statusColor};
            margin-bottom: 8px;
        }
        .action {
            font-size: 14px;
            color: #6B7280;
            text-transform: uppercase;
            letter-spacing: 1px;
            margin-bottom: 20px;
        }
        .message {
            font-size: 16px;
            color: #374151;
            line-height: 1.5;
            margin-bottom: 20px;
        }
        .firebase-id {
            font-family: monospace;
            font-size: 12px;
            background: #F3F4F6;
            padding: 8px 12px;
            border-radius: 6px;
            color: #6B7280;
            margin-bottom: 20px;
        }
        .error {
            font-size: 14px;
            color: #EF4444;
            background: #FEF2F2;
            padding: 12px;
            border-radius: 8px;
            margin-bottom: 20px;
        }
        .close-btn {
            background: ${statusColor};
            color: white;
            border: none;
            padding: 12px 32px;
            border-radius: 8px;
            font-size: 16px;
            font-weight: 500;
            cursor: pointer;
            transition: transform 0.2s, box-shadow 0.2s;
        }
        .close-btn:hover {
            transform: translateY(-2px);
            box-shadow: 0 4px 12px rgba(0,0,0,0.2);
        }
        .logo {
            font-size: 12px;
            color: #9CA3AF;
            margin-top: 24px;
        }
    </style>
</head>
<body>
    <div class="card">
        <div class="icon">${statusIcon}</div>
        <div class="status">${statusText}</div>
        <div class="action">${actionLabels[action] || action}</div>
        <div class="message">${message}</div>
        ${firebaseId ? `<div class="firebase-id">Firebase ID: ${firebaseId}</div>` : ''}
        ${error ? `<div class="error">Error: ${error}</div>` : ''}
        <button class="close-btn" onclick="window.close()">Close Window</button>
        <div class="logo">🎹 WittyKeys Campaign Engine</div>
    </div>
    <script>
        // Auto-close after 5 seconds on success
        ${success ? 'setTimeout(() => window.close(), 5000);' : ''}
    </script>
</body>
</html>
    `.trim();
}

// ============================================================================
// BUILD 6.3 - CLAUDE API PROXY (SmartAssistantBar)
// ============================================================================

/**
 * HTTP proxy for Claude API calls - For keyboard AI features
 * POST /proxyClaudeHttp
 *
 * This is used by the Android app's SmartAssistantBar for:
 * - Smart reply generation
 * - Tone adjustment
 * - Grammar fixes
 * - Translation
 */
export const proxyClaudeHttp = onRequest(
    {
        secrets: [ANTHROPIC_API_KEY],
        timeoutSeconds: 120,
        memory: "512MiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== 'POST') {
            res.status(405).json({ error: 'Method not allowed' });
            return;
        }

        const logger = BackendLoggers.claudeProxy;
        const trace = logger.startTrace("proxy_request");

        const { messages, system, model: clientModel, max_tokens = 1024 } = req.body || {};

        logger.info(trace, "request_received", {
            method: req.method,
            has_system: !!system,
            message_count: messages?.length || 0,
        });

        if (!messages || !Array.isArray(messages)) {
            res.status(400).json({ error: 'messages array is required' });
            return;
        }

        const apiKey = ANTHROPIC_API_KEY.value();
        if (!apiKey) {
            logger.error(trace, "api_key_missing", {});
            logger.endTrace(trace, "error", { reason: "api_key_not_configured" });
            res.status(500).json({ error: 'AI service not configured' });
            return;
        }

        try {
            // Use client-provided model if valid, otherwise default to Haiku
            const allowedModels = [
                "claude-haiku-4-5-20251001",
                "claude-sonnet-4-5-20250514"
            ];
            const model = clientModel && allowedModels.includes(clientModel)
                ? clientModel
                : "claude-haiku-4-5-20251001";

            const requestBody: any = {
                model,
                messages,
                max_tokens
            };

            if (system) {
                requestBody.system = system;
            }

            logger.info(trace, "calling_claude_api", {
                model: requestBody.model,
                max_tokens: requestBody.max_tokens,
            });

            const response = await fetch(ANTHROPIC_API_URL, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-api-key": apiKey,
                    "anthropic-version": "2023-06-01"
                },
                body: JSON.stringify(requestBody)
            });

            if (!response.ok) {
                const errorText = await response.text();
                logger.error(trace, "claude_api_error", {
                    status: response.status,
                    error_preview: errorText.substring(0, 200),
                });
                logger.endTrace(trace, "error", { status: response.status });
                res.status(500).json({ error: 'AI service error' });
                return;
            }

            const result = await response.json();

            // Token and cost tracking
            const inputTokens = result.usage?.input_tokens || 0;
            const outputTokens = result.usage?.output_tokens || 0;
            const isHaiku = model.includes("haiku");
            const inputCost = inputTokens * (isHaiku ? 0.25 : 3.0) / 1_000_000;
            const outputCost = outputTokens * (isHaiku ? 1.25 : 15.0) / 1_000_000;
            const totalCost = inputCost + outputCost;

            logger.info(trace, "api_cost", {
                model,
                input_tokens: inputTokens,
                output_tokens: outputTokens,
                input_cost_usd: inputCost,
                output_cost_usd: outputCost,
                total_cost_usd: totalCost,
            });

            // Transform to OpenAI-compatible format for easy frontend integration
            const transformedResult = {
                choices: [{
                    message: {
                        role: "assistant",
                        content: result.content[0]?.text || ""
                    },
                    finish_reason: result.stop_reason
                }],
                usage: result.usage
            };

            logger.info(trace, "response_success", {
                model,
                input_tokens: inputTokens,
                output_tokens: outputTokens,
                cost_usd: totalCost,
                finish_reason: result.stop_reason,
            });
            logger.endTrace(trace, "success", {
                model,
                total_tokens: inputTokens + outputTokens,
                cost_usd: totalCost,
            });
            res.status(200).json(transformedResult);

        } catch (error: any) {
            logger.error(trace, "proxy_error", { error: error.message });
            logger.endTrace(trace, "error", { error: error.message });
            res.status(500).json({ error: 'Failed to call AI service' });
        }
    }
);

// ============================================================================
// BUILD 6.3 - SMART REPLY (Lightweight Frontend API)
// ============================================================================

import {
    SmartReplyRequest,
    buildSystemPrompt,
    buildUserMessage
} from "./services/ai/businessContext";

import {
    parseReplies,
    moderateReplies,
    getFallbackReplies
} from "./services/ai/contentModerator";

/**
 * Smart Reply HTTP Endpoint - LIGHTWEIGHT FRONTEND API
 * POST /proxySmartReplyHttp
 *
 * This endpoint handles all business logic on the backend:
 * - Builds system prompt with brand voice & rules
 * - Calls Claude API
 * - Moderates responses
 * - Returns ready-to-use suggestions
 *
 * Frontend only sends minimal data (~200 bytes vs ~2KB)
 */
export const proxySmartReplyHttp = onRequest(
    {
        secrets: [ANTHROPIC_API_KEY],
        timeoutSeconds: 60,
        memory: "256MiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== 'POST') {
            res.status(405).json({ error: 'Method not allowed' });
            return;
        }

        const logger = BackendLoggers.smartReply;
        const trace = logger.startTrace("smart_reply_request");

        // Parse lightweight request from frontend
        const requestData: SmartReplyRequest = req.body || {};
        const { app, lastMessage, partner, language, conversationHistory, tone } = requestData;

        logger.info(trace, "request_received", {
            app: app || "unknown",
            has_partner: !!partner,
            language: language || "default",
            tone: tone || "default",
            history_length: conversationHistory?.length || 0,
        });

        // Validate required fields
        if (!lastMessage) {
            logger.warn(trace, "validation_failed", { reason: "missing_lastMessage" });
            logger.endTrace(trace, "error", { reason: "missing_lastMessage" });
            res.status(400).json({ error: 'lastMessage is required' });
            return;
        }

        if (!app) {
            logger.warn(trace, "validation_failed", { reason: "missing_app" });
            logger.endTrace(trace, "error", { reason: "missing_app" });
            res.status(400).json({ error: 'app is required' });
            return;
        }

        const apiKey = ANTHROPIC_API_KEY.value();
        if (!apiKey) {
            logger.error(trace, "api_key_missing", {});
            logger.endTrace(trace, "error", { reason: "api_key_not_configured" });
            res.status(500).json({
                suggestions: getFallbackReplies(),
                error: 'AI service not configured',
                fallback: true
            });
            return;
        }

        try {
            // Build prompts using business context (backend handles all logic)
            const systemPrompt = buildSystemPrompt({
                app: app as any,
                lastMessage,
                partner,
                language,
                conversationHistory,
                tone: tone as any
            });

            const userMessage = buildUserMessage({
                app: app as any,
                lastMessage,
                partner,
                conversationHistory
            });

            logger.info(trace, "calling_claude", { model: "claude-haiku-4-5-20251001", app });

            // Call Claude API
            const response = await fetch(ANTHROPIC_API_URL, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-api-key": apiKey,
                    "anthropic-version": "2023-06-01"
                },
                body: JSON.stringify({
                    model: "claude-haiku-4-5-20251001",
                    system: systemPrompt,
                    messages: [{ role: "user", content: userMessage }],
                    max_tokens: 300
                })
            });

            if (!response.ok) {
                const errorText = await response.text();
                logger.error(trace, "claude_api_error", {
                    status: response.status,
                    error_preview: errorText.substring(0, 200),
                });
                logger.endTrace(trace, "error", { status: response.status });
                res.status(200).json({
                    suggestions: getFallbackReplies(),
                    error: 'AI service error',
                    fallback: true
                });
                return;
            }

            const result = await response.json();
            const content = result.content?.[0]?.text || "";

            logger.info(trace, "raw_response_received", { content_length: content.length });

            // Parse and moderate replies
            const rawReplies = parseReplies(content);
            const moderatedReplies = moderateReplies(rawReplies);

            // Ensure we have at least 2 valid replies, otherwise use fallback
            let finalReplies: string[];
            if (moderatedReplies.length >= 2) {
                finalReplies = moderatedReplies.slice(0, 4);
            } else {
                logger.warn(trace, "too_few_replies_fallback", { moderated_count: moderatedReplies.length });
                finalReplies = getFallbackReplies();
            }

            logger.info(trace, "reply_generated", { reply_count: finalReplies.length });
            logger.endTrace(trace, "success", { reply_count: finalReplies.length });

            // Return lightweight response
            res.status(200).json({
                suggestions: finalReplies,
                usage: result.usage,
                fallback: finalReplies === getFallbackReplies()
            });

        } catch (error: any) {
            logger.error(trace, "smart_reply_error", { error: error.message });
            logger.endTrace(trace, "error", { error: error.message });
            res.status(200).json({
                suggestions: getFallbackReplies(),
                error: 'Failed to generate replies',
                fallback: true
            });
        }
    }
);

// ============================================================================
// BUILD 6.3 - SURVEY RESPONSES
// ============================================================================

import { SurveyResponseDocument } from "./types/campaigns";

/**
 * Submit Survey Response - HTTP POST
 * POST /submitSurvey
 *
 * Called by SurveyBottomSheet in the Android app
 */
export const submitSurveyHttp = onRequest(
    {
        timeoutSeconds: 30,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const {
            user_id,
            survey_type,
            nps_score,
            feature_id,
            feature_rating,
            free_text,
            triggered_by_campaign_id,
            app_version,
            device_info
        } = req.body;

        if (!user_id || !survey_type || !app_version) {
            res.status(400).json({ error: "user_id, survey_type, and app_version are required" });
            return;
        }

        console.log(`[Survey] Submitting ${survey_type} survey from user: ${user_id}`);

        try {
            // Get user data for analytics enrichment
            const userDoc = await admin.firestore().collection('users').doc(user_id).get();
            const userData = userDoc.exists ? userDoc.data() : null;

            // Calculate days since install
            let daysSinceInstall: number | undefined;
            if (userData?.createdAt) {
                const installDate = userData.createdAt.toDate ? userData.createdAt.toDate() : new Date(userData.createdAt);
                daysSinceInstall = Math.floor((Date.now() - installDate.getTime()) / (1000 * 60 * 60 * 24));
            }

            // Derive sentiment from NPS score or free text
            let sentiment: 'positive' | 'neutral' | 'negative' | undefined;
            if (nps_score !== undefined) {
                if (nps_score >= 9) sentiment = 'positive';
                else if (nps_score >= 7) sentiment = 'neutral';
                else sentiment = 'negative';
            } else if (feature_rating !== undefined) {
                if (feature_rating >= 4) sentiment = 'positive';
                else if (feature_rating >= 3) sentiment = 'neutral';
                else sentiment = 'negative';
            }

            const surveyResponse: SurveyResponseDocument = {
                user_id,
                survey_type,
                nps_score,
                feature_id,
                feature_rating,
                free_text,
                sentiment,
                triggered_by_campaign_id,
                app_version,
                timestamp: admin.firestore.Timestamp.now(),
                device_info,
                days_since_install: daysSinceInstall,
                total_ai_uses: userData?.ai_feature_use_count,
                subscription_status: userData?.subscription_status
            };

            // Save to Firestore
            const docRef = await admin.firestore().collection('survey_responses').add(surveyResponse);

            console.log(`[Survey] Survey saved with ID: ${docRef.id}`);

            // If triggered by campaign, record conversion event
            if (triggered_by_campaign_id) {
                try {
                    await admin.firestore().collection('campaign_events').add({
                        campaign_id: triggered_by_campaign_id,
                        user_id,
                        event_type: 'converted',
                        channel: 'fcm',
                        timestamp: admin.firestore.Timestamp.now(),
                        interaction: {
                            converted_at: admin.firestore.Timestamp.now(),
                            conversion_value: nps_score || feature_rating || 1
                        }
                    });
                    console.log(`[Survey] Conversion event recorded for campaign: ${triggered_by_campaign_id}`);
                } catch (eventError) {
                    console.error("[Survey] Failed to record conversion event:", eventError);
                }
            }

            res.status(200).json({
                success: true,
                response_id: docRef.id,
                sentiment
            });

        } catch (error: any) {
            console.error("[Survey] Submission failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Get Survey Responses - HTTP GET
 * GET /getSurveyResponses?survey_type=nps&days=30
 */
export const getSurveyResponsesHttp = onRequest(
    {
        timeoutSeconds: 60,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "GET") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const surveyType = req.query.survey_type as string;
        const days = parseInt(req.query.days as string) || 30;
        const campaignId = req.query.campaign_id as string;

        console.log(`[Survey] Fetching responses: type=${surveyType}, days=${days}, campaign=${campaignId}`);

        try {
            const cutoffDate = new Date();
            cutoffDate.setDate(cutoffDate.getDate() - days);

            let query: FirebaseFirestore.Query = admin.firestore()
                .collection('survey_responses')
                .where('timestamp', '>=', admin.firestore.Timestamp.fromDate(cutoffDate))
                .orderBy('timestamp', 'desc');

            if (surveyType) {
                query = query.where('survey_type', '==', surveyType);
            }

            if (campaignId) {
                query = query.where('triggered_by_campaign_id', '==', campaignId);
            }

            const snapshot = await query.limit(500).get();
            const responses: any[] = [];

            snapshot.forEach(doc => {
                responses.push({ id: doc.id, ...doc.data() });
            });

            // Calculate NPS if it's NPS survey
            let npsMetrics: any = null;
            if (surveyType === 'nps' || !surveyType) {
                const npsResponses = responses.filter(r => r.survey_type === 'nps' && r.nps_score !== undefined);
                if (npsResponses.length > 0) {
                    const promoters = npsResponses.filter(r => r.nps_score >= 9).length;
                    const detractors = npsResponses.filter(r => r.nps_score <= 6).length;
                    const total = npsResponses.length;

                    npsMetrics = {
                        nps_score: Math.round(((promoters - detractors) / total) * 100),
                        promoters_count: promoters,
                        passives_count: total - promoters - detractors,
                        detractors_count: detractors,
                        total_responses: total,
                        avg_score: npsResponses.reduce((sum, r) => sum + r.nps_score, 0) / total
                    };
                }
            }

            // Calculate sentiment breakdown
            const sentimentBreakdown = {
                positive: responses.filter(r => r.sentiment === 'positive').length,
                neutral: responses.filter(r => r.sentiment === 'neutral').length,
                negative: responses.filter(r => r.sentiment === 'negative').length
            };

            res.status(200).json({
                responses: responses.slice(0, 100),  // Return first 100
                total_count: responses.length,
                nps_metrics: npsMetrics,
                sentiment_breakdown: sentimentBreakdown
            });

        } catch (error: any) {
            console.error("[Survey] Fetch failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Sync Survey Responses to Notion - HTTP POST
 * POST /syncSurveyToNotion { days: 7 }
 */
const NOTION_SURVEYS_DB = defineSecret("NOTION_SURVEYS_DB");

export const syncSurveyToNotionHttp = onRequest(
    {
        secrets: [NOTION_API_KEY, NOTION_SURVEYS_DB],
        timeoutSeconds: 120,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const days = req.body.days || 7;

        const apiKey = NOTION_API_KEY.value();
        const databaseId = NOTION_SURVEYS_DB.value();

        if (!apiKey || !databaseId) {
            res.status(500).json({ error: "Notion configuration missing" });
            return;
        }

        console.log(`[Survey] Syncing last ${days} days of surveys to Notion...`);

        try {
            const cutoffDate = new Date();
            cutoffDate.setDate(cutoffDate.getDate() - days);

            const snapshot = await admin.firestore()
                .collection('survey_responses')
                .where('timestamp', '>=', admin.firestore.Timestamp.fromDate(cutoffDate))
                .orderBy('timestamp', 'desc')
                .get();

            let synced = 0;

            for (const doc of snapshot.docs) {
                const response = doc.data() as SurveyResponseDocument;

                const properties: any = {
                    "Response ID": { title: [{ text: { content: doc.id } }] },
                    "User ID": { rich_text: [{ text: { content: response.user_id } }] },
                    "Survey Type": { select: { name: response.survey_type } },
                    "Sentiment": response.sentiment ? { select: { name: response.sentiment } } : undefined,
                    "App Version": { rich_text: [{ text: { content: response.app_version } }] },
                    "Timestamp": { date: { start: response.timestamp.toDate().toISOString() } }
                };

                if (response.nps_score !== undefined) {
                    properties["NPS Score"] = { number: response.nps_score };
                }

                if (response.feature_rating !== undefined) {
                    properties["Feature Rating"] = { number: response.feature_rating };
                }

                if (response.free_text) {
                    properties["Feedback"] = { rich_text: [{ text: { content: response.free_text.slice(0, 2000) } }] };
                }

                if (response.triggered_by_campaign_id) {
                    properties["Campaign ID"] = { rich_text: [{ text: { content: response.triggered_by_campaign_id } }] };
                }

                // Clean undefined values
                Object.keys(properties).forEach(key => {
                    if (properties[key] === undefined) delete properties[key];
                });

                await fetch("https://api.notion.com/v1/pages", {
                    method: "POST",
                    headers: {
                        "Authorization": `Bearer ${apiKey}`,
                        "Content-Type": "application/json",
                        "Notion-Version": "2022-06-28"
                    },
                    body: JSON.stringify({
                        parent: { database_id: databaseId },
                        properties
                    })
                });

                synced++;
            }

            res.status(200).json({ success: true, surveys_synced: synced });

        } catch (error: any) {
            console.error("[Survey] Notion sync failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

// ============================================================================
// ADMIN INTERACTION - Campaign CRUD via HTTP (for Notion integration)
// ============================================================================

/**
 * Create Campaign via HTTP - For Notion webhook integration
 * POST /createCampaignHttp
 */
export const createCampaignHttp = onRequest(
    {
        timeoutSeconds: 60,
        memory: "256MiB",
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const input = req.body as CreateCampaignInput;
        const createdBy = req.body.created_by || "admin";

        console.log("[Campaign Engine] Creating campaign via HTTP:", input.name);

        if (!input.name || !input.type || !input.segment_ids || !input.content) {
            res.status(400).json({ error: "Missing required fields: name, type, segment_ids, content" });
            return;
        }

        try {
            const result = await createCampaign(input, createdBy);
            res.status(200).json(result);
        } catch (error: any) {
            console.error("[Campaign Engine] Campaign creation failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Approve Campaign via HTTP - For Notion webhook integration
 * POST /approveCampaignHttp { campaign_id: string }
 */
export const approveCampaignHttp = onRequest(
    {
        timeoutSeconds: 30,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const { campaign_id, approved_by } = req.body;

        if (!campaign_id) {
            res.status(400).json({ error: "campaign_id is required" });
            return;
        }

        console.log("[Campaign Engine] Approving campaign via HTTP:", campaign_id);

        try {
            const result = await approveCampaign(campaign_id, approved_by || "admin");
            res.status(200).json(result);
        } catch (error: any) {
            console.error("[Campaign Engine] Campaign approval failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Update Campaign Status - HTTP POST
 * POST /updateCampaignStatus { campaign_id, status }
 */
export const updateCampaignStatusHttp = onRequest(
    {
        timeoutSeconds: 30,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const { campaign_id, status } = req.body;

        if (!campaign_id || !status) {
            res.status(400).json({ error: "campaign_id and status are required" });
            return;
        }

        const validStatuses = ['draft', 'scheduled', 'paused', 'cancelled'];
        if (!validStatuses.includes(status)) {
            res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
            return;
        }

        console.log(`[Campaign Engine] Updating campaign ${campaign_id} status to: ${status}`);

        try {
            await admin.firestore().collection('campaigns').doc(campaign_id).update({
                status,
                updated_at: admin.firestore.Timestamp.now()
            });

            res.status(200).json({ success: true, campaign_id, status });
        } catch (error: any) {
            console.error("[Campaign Engine] Status update failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

/**
 * Get Single Campaign - HTTP GET
 * GET /getCampaign?campaign_id=xxx
 */
export const getCampaignHttp = onRequest(
    {
        timeoutSeconds: 30,
        cors: true
    },
    async (req, res) => {
        if (req.method !== "GET") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const campaign_id = req.query.campaign_id as string;

        if (!campaign_id) {
            res.status(400).json({ error: "campaign_id is required" });
            return;
        }

        console.log(`[Campaign Engine] Fetching campaign: ${campaign_id}`);

        try {
            const doc = await admin.firestore().collection('campaigns').doc(campaign_id).get();

            if (!doc.exists) {
                res.status(404).json({ error: "Campaign not found" });
                return;
            }

            res.status(200).json({ id: doc.id, ...doc.data() });
        } catch (error: any) {
            console.error("[Campaign Engine] Fetch failed:", error);
            res.status(500).json({ error: error.message });
        }
    }
);

// ============================================================================
// SFOS OBSERVABILITY — Trace Ingestion
// ============================================================================

/**
 * Centralized trace ingestion endpoint for SFOS observability.
 * Accepts trace events from Android app, Cowork agents, and other SFOS components.
 *
 * POST /ingestTraceHttp
 * Body: { events: TraceEvent[] } where each event has:
 *   - trace_id, domain, service, operation, step, data, timestamp
 *
 * Events are validated, enriched with server timestamp, and written to
 * Cloud Logging as structured JSON (picked up by Axiom log sink).
 */
export const ingestTraceHttp = onRequest(
    {
        timeoutSeconds: 30,
        memory: "256MiB",
        cors: true,
    },
    async (req, res) => {
        if (req.method !== "POST") {
            res.status(405).json({ error: "Method not allowed" });
            return;
        }

        const logger = BackendLoggers.tracking;
        const trace = logger.startTrace("ingest_traces");

        try {
            const { events } = req.body || {};

            if (!events || !Array.isArray(events)) {
                logger.warn(trace, "invalid_payload", { body_keys: Object.keys(req.body || {}) });
                res.status(400).json({ error: "events array is required" });
                return;
            }

            if (events.length > 100) {
                logger.warn(trace, "batch_too_large", { count: events.length });
                res.status(400).json({ error: "Maximum 100 events per batch" });
                return;
            }

            logger.info(trace, "batch_received", { event_count: events.length });

            let accepted = 0;
            let rejected = 0;

            for (const event of events) {
                // Validate required fields
                if (!event.trace_id || !event.domain || !event.step) {
                    rejected++;
                    continue;
                }

                // Emit as structured log (Cloud Logging → Axiom)
                const enrichedEvent = {
                    timestamp: event.timestamp || new Date().toISOString(),
                    server_received_at: new Date().toISOString(),
                    level: event.level || "info",
                    domain: event.domain,
                    service: event.service || "unknown",
                    operation: event.operation || "unknown",
                    trace_id: event.trace_id,
                    parent_id: event.parent_id || undefined,
                    step: event.step,
                    step_number: event.step_number || 0,
                    data: event.data || {},
                    source: "client_ingestion",
                };

                // Write as structured JSON to stdout for Cloud Logging
                console.log(JSON.stringify(enrichedEvent));
                accepted++;
            }

            logger.info(trace, "batch_processed", { accepted, rejected });
            logger.endTrace(trace, "success", { accepted, rejected });

            res.status(200).json({
                status: "ok",
                accepted,
                rejected,
                timestamp: new Date().toISOString(),
            });

        } catch (error: any) {
            logger.error(trace, "ingestion_error", { error: error.message });
            logger.endTrace(trace, "error", { error: error.message });
            res.status(500).json({ error: "Ingestion failed" });
        }
    }
);

// ============================================================================
// SFOS OBSERVABILITY — GCP → Axiom Log Relay (Pub/Sub push receiver)
// ============================================================================

export const axiomLogForwarder = onRequest(
    {
        secrets: [AXIOM_API_KEY],
        memory: "256MiB",
        timeoutSeconds: 30,
        cors: false,
    },
    async (req, res) => {
        // Pub/Sub push sends POST only
        if (req.method !== "POST") {
            res.status(405).send("Method Not Allowed");
            return;
        }

        const apiKey = AXIOM_API_KEY.value();
        if (!apiKey) {
            res.status(500).send("Axiom key not configured");
            return;
        }

        try {
            // Pub/Sub push wraps the log entry in { message: { data: base64 } }
            const pubsubMsg = req.body?.message;
            if (!pubsubMsg?.data) {
                res.status(200).send("no data");
                return;
            }

            const logEntry = JSON.parse(Buffer.from(pubsubMsg.data, "base64").toString("utf8"));

            // Extract our StructuredLogger payload + GCP metadata
            const payload = logEntry.jsonPayload ?? (logEntry.textPayload ? { text: logEntry.textPayload } : null);
            if (!payload) {
                res.status(200).send("no payload");
                return;
            }

            const resource = logEntry.resource?.labels ?? {};
            const axiomEvent = {
                ...payload,
                _time: logEntry.timestamp ?? new Date().toISOString(),
                gcp_function: resource.function_name ?? resource.service_name ?? "unknown",
                gcp_severity: logEntry.severity ?? "DEFAULT",
            };

            await fetch("https://api.axiom.co/v1/datasets/wk-backend/ingest", {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${apiKey}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify([axiomEvent]),
            });

            res.status(200).send("ok");
        } catch (err: any) {
            // Return 200 to Pub/Sub so it doesn't retry — avoids log amplification loop
            res.status(200).send("forwarding error: " + err.message);
        }
    }
);
