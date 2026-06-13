import { readFileSync } from 'fs';
import path from 'path';

function parseEnvFile(contents: string): Record<string, string> {
    return contents
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#'))
        .reduce<Record<string, string>>((acc, line) => {
            const separator = line.indexOf('=');
            if (separator > 0) {
                acc[line.slice(0, separator)] = line.slice(separator + 1);
            }
            return acc;
        }, {});
}

describe('Pub/Sub push deployment config', () => {
    it('keeps RTDN push auth env configured for Firebase deploys', () => {
        const envPath = path.resolve(__dirname, '../../.env.tapai-e33d2');
        const env = parseEnvFile(readFileSync(envPath, 'utf8'));

        expect(env.PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL).toMatch(
            /^wittykeys-rtdn-push@tapai-e33d2\.iam\.gserviceaccount\.com$/
        );
        expect(env.PUBSUB_PUSH_AUDIENCE).toBe(
            'https://us-central1-tapai-e33d2.cloudfunctions.net/subscriptionUpdates'
        );
    });
});
