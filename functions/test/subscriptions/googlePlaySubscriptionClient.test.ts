import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import {
    ANDROID_PUBLISHER_SCOPE,
    resolveAndroidPublisherAuthConfig,
} from '../../src/subscriptions/googlePlaySubscriptionClient';

describe('googlePlaySubscriptionClient auth', () => {
    it('uses the Play-linked service account key file when one is available', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'wk-play-auth-'));
        const keyFile = path.join(dir, 'service-account.json');
        writeFileSync(keyFile, '{}');

        try {
            expect(resolveAndroidPublisherAuthConfig(keyFile)).toEqual({
                keyFile,
                scopes: [ANDROID_PUBLISHER_SCOPE],
            });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('falls back to application default credentials only when the key file is missing', () => {
        const missingKeyFile = path.join(tmpdir(), 'wk-missing-play-service-account.json');

        expect(resolveAndroidPublisherAuthConfig(missingKeyFile)).toEqual({
            scopes: [ANDROID_PUBLISHER_SCOPE],
        });
    });
});
