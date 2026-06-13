import { HttpsError } from 'firebase-functions/v2/https';
import { google } from 'googleapis';

type RequestLike = {
    get: (name: string) => string | undefined;
    protocol: string;
    path?: string;
    originalUrl?: string;
};

type IdTokenVerifier = {
    verifyIdToken: (args: { idToken: string; audience: string }) => Promise<{
        getPayload: () => {
            email?: string;
            email_verified?: boolean;
        } | undefined;
    }>;
};

const defaultOidcClient = new google.auth.OAuth2();

export async function verifyPubSubPushToken(
    req: RequestLike,
    verifier: IdTokenVerifier = defaultOidcClient
): Promise<void> {
    const expectedServiceAccountEmail = process.env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL?.trim();
    if (!expectedServiceAccountEmail) {
        throw new HttpsError('failed-precondition', 'Pub/Sub push service account email is not configured.');
    }

    const authorization = req.get('authorization') ?? '';
    const match = authorization.match(/^Bearer (.+)$/);
    if (!match) {
        throw new HttpsError('unauthenticated', 'Missing Pub/Sub push identity token.');
    }

    const path = (req.originalUrl ?? req.path ?? '').split('?')[0];
    const audience = process.env.PUBSUB_PUSH_AUDIENCE
        ?? `${req.protocol}://${req.get('host')}${path}`;
    const ticket = await verifier.verifyIdToken({
        idToken: match[1],
        audience,
    });
    const payload = ticket.getPayload();
    if (
        payload?.email !== expectedServiceAccountEmail
        || payload.email_verified === false
    ) {
        throw new HttpsError('permission-denied', 'Invalid Pub/Sub push identity token.');
    }
}
