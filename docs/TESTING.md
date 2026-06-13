# Testing

Run from `functions/`:

```bash
npm install
npm run build
npm test
```

The test suite includes coverage for:

- Google Play subscription client behavior.
- Entitlement service and store behavior.
- Subscription webhook error handling.
- Pub/Sub push authentication.
- Firestore rules around subscription security.
- Campaign lifecycle and service behavior.

Tests use mocks for Firebase Admin, Firestore, Claude, FCM, and external integrations so secrets are not required for local verification.
