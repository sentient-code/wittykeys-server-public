# Architecture

WittyKeys Server is the backend boundary for a production Android AI keyboard.

## Main Responsibilities

- Validate authenticated callable requests.
- Acknowledge and restore Google Play subscription purchases.
- Store entitlement and quota state in Firestore.
- Process subscription webhook events.
- Send FCM notifications and support campaign-style messaging.
- Keep provider/API credentials off the Android client.

## Runtime

- Firebase Cloud Functions
- TypeScript
- Firebase Admin SDK
- Google Play Android Publisher API
- Firestore
- Jest test suite

## Credential Model

This public repo uses `admin.initializeApp()` so Firebase credentials come from the runtime or local emulator environment. Service-account JSON is intentionally excluded.
