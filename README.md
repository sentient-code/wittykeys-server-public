# WittyKeys Server - Firebase Backend for Mobile AI Entitlements

WittyKeys Server is the backend boundary for the WittyKeys Android AI keyboard. It handles Cloud Functions, subscription entitlements, Google Play purchase acknowledgement, quota state, push notifications, and backend observability.

This repository is a sanitized public showcase copy. Production service accounts, Firebase project IDs, secret values, compiled output, dependency folders, and internal automation files are intentionally excluded.

## What It Demonstrates

- Firebase Cloud Functions written in TypeScript.
- Google Play subscription lifecycle handling.
- Entitlement restoration and purchase acknowledgement flows.
- Firestore-backed user/subscription state.
- Push notification and campaign-service architecture.
- Tests around subscription security, webhook handling, entitlement stores, and campaign lifecycle behavior.

## Architecture

```text
Android client
  -> Callable/HTTP Cloud Functions
    -> Auth validation
    -> Google Play subscription client
    -> Entitlement service
    -> Firestore store
    -> FCM / campaign services
```

## Curated Source Map

```text
functions/src/
  index.ts                         Cloud Function exports and request boundaries
  helpers.ts                       subscription and utility helpers
  subscriptionTypes.ts             shared subscription types
  subscriptions/                   Google Play, entitlement, webhook helpers
  services/                        campaign, segmentation, and supporting services
  utils/                           structured logging and support utilities

functions/test/
  subscription tests
  integration tests
  service tests
  Firebase/Admin mocks
```

## Running Locally

```bash
cd functions
npm install
npm run build
npm test
```

For emulator or deployment work, configure your own Firebase project and credentials. This public copy does not include service-account files or project-specific secret configuration.

## Public-Safe Credential Pattern

The showcase copy uses Firebase Admin default initialization:

```ts
admin.initializeApp();
```

In deployed Firebase Functions, credentials are provided by the runtime. In local development, use Firebase emulators or `GOOGLE_APPLICATION_CREDENTIALS` with your own local service account outside the repo.

## Security Notes

- No service-account JSON is committed.
- No Firebase project aliases are committed.
- No API keys, provider tokens, or signing keys are committed.
- Public repo includes `.env.example` only.
- Subscription webhook and entitlement logic are covered by tests in `functions/test/subscriptions`.

## Related Links

- WittyKeys Android app: https://play.google.com/store/apps/details?id=project.witty.keys
- WittyKeys website: https://wittykeys.com
- WittyKeys case study: https://wittykeys.com/abhishek/case-studies/wittykeys
- Portfolio: https://wittykeys.com/abhishek

## License

Source available for portfolio review. Not licensed for commercial reuse.
