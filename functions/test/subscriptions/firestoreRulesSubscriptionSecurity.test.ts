import { readFileSync } from 'fs';
import { join } from 'path';

const rules = readFileSync(join(__dirname, '../../../firestore.rules'), 'utf8');

describe('subscription firestore rules security shape', () => {
    it('keeps recursive catch-all deny-only', () => {
        expect(rules).toContain('match /{document=**} {\n      allow read, write: if false;');
    });

    it('keeps entitlement readable by owner only and purchase receipts fully denied', () => {
        expect(rules).toContain('match /entitlement/{docId} {\n        allow read: if identityMatches(userId);\n        allow write: if false;');
        expect(rules).toContain('match /purchaseReceipts/{docId} {\n        allow read: if false;\n        allow write: if false;');
    });

    it('blocks client updates to subscription ownership fields on user documents', () => {
        expect(rules).toContain('request.resource.data.keys().hasAny(protectedUserCreateFields()) == false');
        expect(rules).toContain('request.resource.data.diff(resource.data).affectedKeys().hasAny(protectedUserUpdateFields()) == false');
        expect(rules).toContain("'obfuscatedAccountId'");
        expect(rules).toContain("'externalAccountId'");
        expect(rules).toContain("'purchaseToken'");
    });

    it('keeps googlePlayAccounts server-owned and subscriptions owner-readable only', () => {
        expect(rules).toContain('match /googlePlayAccounts/{docId} {\n      allow read, write: if false;');
        expect(rules).toContain('match /subscriptions/{docId} {\n      allow read: if signedIn() && identityMatches(resource.data.user_id);');
        expect(rules).toContain('allow write: if false;');
    });
});
