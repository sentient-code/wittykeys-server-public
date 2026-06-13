# WittyKeys Campaign Engine - Admin Interaction Strategy

## Overview

This document outlines how admins and campaign managers will interact with the Campaign Automation Engine. The recommended approach uses **Notion as the primary admin interface** with **button-triggered sync** to Firebase.

---

## 1. Architecture Decision

### Chosen Approach: Notion Buttons → Firebase

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         ADMIN WORKFLOW                                       │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                          NOTION                                      │   │
│  │                                                                      │   │
│  │   Campaign Row                                                       │   │
│  │   ┌──────────────────────────────────────────────────────────────┐  │   │
│  │   │ Name: Win Back Dormant Users         Status: Draft          │  │   │
│  │   │ Type: Retention                       Audience: 1,234       │  │   │
│  │   │ Segments: [Dormant 7-14 Days]        Firebase ID: abc123    │  │   │
│  │   │                                                              │  │   │
│  │   │ [🚀 Publish] [✅ Approve] [🔄 Sync] [⏸️ Pause] [❌ Cancel]  │  │   │
│  │   └──────────────────────────────────────────────────────────────┘  │   │
│  │          │              │           │          │          │         │   │
│  └──────────┼──────────────┼───────────┼──────────┼──────────┼─────────┘   │
│             │              │           │          │          │             │
│             ▼              ▼           ▼          ▼          ▼             │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                         FIREBASE                                     │   │
│  │                                                                      │   │
│  │   /syncFromNotionHttp?page_id=xxx&action=                           │   │
│  │   ├─ create   → Create campaign in Firestore                        │   │
│  │   ├─ approve  → Approve & schedule campaign                         │   │
│  │   ├─ sync     → Pull metrics back to Notion                         │   │
│  │   ├─ pause    → Pause active campaign                               │   │
│  │   └─ cancel   → Cancel campaign                                     │   │
│  │                                                                      │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Why Notion + Buttons?

| Benefit | Description |
|---------|-------------|
| **No Make.com needed** | Direct button clicks call Firebase |
| **No new UI to build** | Notion is already a powerful database interface |
| **Explicit control** | Admin decides when to sync (no auto-misfires) |
| **Real-time collaboration** | Multiple team members can work together |
| **Visual feedback** | Popup shows success/failure immediately |
| **Mobile access** | Manage campaigns from Notion app |
| **Free** | No third-party automation costs |

---

## 2. Notion Database Setup

### 2.1 Campaigns Database

Create a Notion database with these properties:

| Property | Type | Description |
|----------|------|-------------|
| **Name** | Title | Campaign name |
| **Type** | Select | retention, marketing, survey, onboarding, reactivation |
| **Status** | Select | Draft, Scheduled, Active, Completed, Paused, Cancelled |
| **Target Segments** | Multi-select | Target segments |
| **Notification Title** | Text | Push notification title |
| **Notification Body** | Text | Push notification body |
| **CTA Text** | Text | Button text |
| **Deep Link** | URL | Deep link |
| **Send Immediately** | Checkbox | Execute on approval |
| **Scheduled Time** | Date | When to send (if not immediate) |
| **Audience Size** | Number | Calculated (from Firebase) |
| **Total Sent** | Number | From Firebase |
| **Open Rate** | Number | Calculated % |
| **Click Rate** | Number | Calculated % |
| **Conversion Rate** | Number | Calculated % |
| **AI Summary** | Text | From Claude analysis |
| **Firebase ID** | Text | Link to Firebase document |

### 2.2 Action Buttons (Formula Properties)

Add these formula properties to create clickable buttons:

**🚀 Publish Button:**
```
"https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=" + replaceAll(id(), "-", "") + "&action=create"
```

**✅ Approve Button:**
```
"https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=" + replaceAll(id(), "-", "") + "&action=approve"
```

**🔄 Sync Metrics Button:**
```
"https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=" + replaceAll(id(), "-", "") + "&action=sync"
```

**⏸️ Pause Button:**
```
"https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=" + replaceAll(id(), "-", "") + "&action=pause"
```

**❌ Cancel Button:**
```
"https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=" + replaceAll(id(), "-", "") + "&action=cancel"
```

### 2.3 Segments Database

| Property | Type | Description |
|----------|------|-------------|
| **Segment Name** | Title | Segment name |
| **Type** | Select | activation, retention, monetization, engagement |
| **Description** | Text | What this segment represents |
| **User Count** | Number | From Firebase |
| **Percentage** | Number | % of total users |
| **Avg Activation Score** | Number | From Firebase |
| **Avg AI Usage** | Number | From Firebase |
| **Last Refreshed** | Date | From Firebase |

### 2.4 Survey Responses Database

| Property | Type | Description |
|----------|------|-------------|
| **Name** | Title | Response identifier |
| **User ID** | Text | User identifier |
| **Survey Type** | Select | NPS, Feature Feedback, Satisfaction, Custom |
| **NPS Score** | Number | 0-10 |
| **Feature Rating** | Number | 1-5 |
| **Feedback** | Text | Free text response |
| **Sentiment** | Select | Positive, Neutral, Negative |
| **Campaign ID** | Text | If triggered by campaign |
| **App Version** | Text | User's app version |
| **Submitted At** | Date | When submitted |

---

## 3. Admin Workflows

### 3.1 Creating a Campaign

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    WORKFLOW: CREATE CAMPAIGN                                 │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  STEP 1: Admin opens Notion Campaigns database                              │
│          └─ Clicks "+ New" to create row                                    │
│                                                                             │
│  STEP 2: Admin fills in campaign details                                    │
│          ├─ Name: "Win Back Dormant Users - Week 5"                        │
│          ├─ Type: Retention                                                 │
│          ├─ Target Segments: [Dormant 7-14 Days]                           │
│          ├─ Notification Title: "We miss you! 👋"                          │
│          ├─ Notification Body: "WittyKeys has new features..."             │
│          ├─ CTA Text: "See What's New"                                     │
│          ├─ Deep Link: wittykeys://whatsnew                                │
│          ├─ Send Immediately: ☐ (unchecked)                                │
│          └─ Scheduled Time: Tomorrow 10:00 AM IST                          │
│                                                                             │
│  STEP 3: Admin clicks the [🚀 Publish] button link                         │
│          └─ Opens: /syncFromNotionHttp?page_id=xxx&action=create           │
│                                                                             │
│  STEP 4: Firebase processes the request                                     │
│          ├─ Fetches page data from Notion API                              │
│          ├─ Creates campaign document in Firestore                          │
│          ├─ Calculates audience size from segments                          │
│          └─ Updates Notion with Firebase ID + Audience Size                 │
│                                                                             │
│  STEP 5: Success popup appears                                              │
│          └─ Shows: "Campaign created. Audience: 1,234 users"               │
│                                                                             │
│  STEP 6: Notion page automatically updated                                  │
│          ├─ Firebase ID: abc123                                             │
│          ├─ Audience Size: 1,234                                            │
│          └─ Status: Draft                                                   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 3.2 Approving a Campaign

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    WORKFLOW: APPROVE CAMPAIGN                                │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  STEP 1: Admin reviews campaign in Notion                                   │
│          ├─ Checks content, segments, timing                                │
│          ├─ Verifies audience size is appropriate                           │
│          └─ Optionally discusses in comments with team                      │
│                                                                             │
│  STEP 2: Admin clicks the [✅ Approve] button link                          │
│          └─ Opens: /syncFromNotionHttp?page_id=xxx&action=approve          │
│                                                                             │
│  STEP 3: Firebase processes approval                                        │
│          ├─ Validates campaign exists and is in draft status                │
│          ├─ If send_immediately: sets status to "executing"                │
│          └─ If scheduled: sets status to "scheduled"                        │
│                                                                             │
│  STEP 4: Success popup appears                                              │
│          └─ Shows: "Campaign approved and scheduled for Feb 1, 10:00 AM"   │
│                                                                             │
│  STEP 5: Notion status updated automatically                                │
│          └─ Status: Scheduled (or Active if immediate)                     │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 3.3 Syncing Campaign Metrics

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    WORKFLOW: SYNC METRICS                                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  STEP 1: Admin wants to see latest metrics                                  │
│          └─ Campaign has been running for a few hours                       │
│                                                                             │
│  STEP 2: Admin clicks the [🔄 Sync] button link                             │
│          └─ Opens: /syncFromNotionHttp?page_id=xxx&action=sync             │
│                                                                             │
│  STEP 3: Firebase processes sync                                            │
│          ├─ Fetches latest campaign data from Firestore                     │
│          ├─ Calculates metrics: sent, opened, clicked, converted            │
│          └─ Updates Notion page with all metrics                            │
│                                                                             │
│  STEP 4: Success popup appears                                              │
│          └─ Shows: "Metrics synced successfully"                           │
│                                                                             │
│  STEP 5: Notion page updated with fresh data                                │
│          ├─ Total Sent: 5,234                                               │
│          ├─ Open Rate: 24.9%                                                │
│          ├─ Click Rate: 6.3%                                                │
│          └─ Conversion Rate: 0.9%                                           │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 3.4 Pausing/Canceling a Campaign

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    WORKFLOW: PAUSE/CANCEL                                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  STEP 1: Admin notices issue with campaign                                  │
│          └─ Wrong content, too aggressive, etc.                             │
│                                                                             │
│  STEP 2: Admin clicks [⏸️ Pause] or [❌ Cancel] button                      │
│          └─ Opens: /syncFromNotionHttp?page_id=xxx&action=pause            │
│                                                                             │
│  STEP 3: Firebase processes status change                                   │
│          ├─ Updates campaign status in Firestore                            │
│          └─ Scheduler will skip paused/cancelled campaigns                  │
│                                                                             │
│  STEP 4: Success popup appears                                              │
│          └─ Shows: "Campaign paused successfully"                          │
│                                                                             │
│  STEP 5: Admin can later click [✅ Approve] to resume                       │
│          └─ (Only for paused campaigns, not cancelled)                     │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. API Reference

### 4.1 Notion Button Endpoint (Main)

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/syncFromNotionHttp` | GET | Handle all Notion button actions |

**Query Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `page_id` | string | Notion page ID |
| `action` | string | create, approve, pause, resume, sync, cancel |

**Example URLs:**
```
# Publish (create)
https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=abc123&action=create

# Approve
https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=abc123&action=approve

# Sync metrics
https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=abc123&action=sync

# Pause
https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=abc123&action=pause
```

### 4.2 Other Campaign Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/createCampaignHttp` | POST | Create campaign directly (no Notion) |
| `/getCampaignHttp` | GET | Get single campaign |
| `/getCampaignsHttp` | GET | List campaigns by status |
| `/approveCampaignHttp` | POST | Approve campaign directly |
| `/executeCampaignHttp` | POST | Execute campaign |

### 4.3 Segment Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/initializeSegmentsHttp` | POST | Create predefined segments |
| `/refreshSegmentsHttp` | POST | Refresh all segment counts |
| `/getSegmentUsersHttp` | POST | Get users for segments |

### 4.4 Notion Sync Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/syncFromNotionHttp` | GET | Notion → Firebase (button triggered) |
| `/syncCampaignToNotionHttp` | POST | Firebase → Notion (single campaign) |
| `/syncSegmentsToNotionHttp` | POST | Firebase → Notion (all segments) |
| `/syncSurveyToNotionHttp` | POST | Firebase → Notion (surveys) |

### 4.5 Survey Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/submitSurveyHttp` | POST | Submit survey (from app) |
| `/getSurveyResponsesHttp` | GET | Get survey responses + NPS metrics |

---

## 5. Setup Instructions

### 5.1 Firebase Secrets

```bash
# Notion API Integration
firebase functions:secrets:set NOTION_API_KEY
# Get from: https://www.notion.so/my-integrations

# Notion Database IDs
firebase functions:secrets:set NOTION_CAMPAIGNS_DB
# Value: e055d7c9-07a7-4691-861b-1e18cc292491

firebase functions:secrets:set NOTION_SEGMENTS_DB
# Value: 6f0f4835-a2f6-4767-951d-9e893a9b7635

firebase functions:secrets:set NOTION_ANALYSIS_DB
# Value: 34cb8aff-e53e-48f9-ab37-a21118ea3d2a

firebase functions:secrets:set NOTION_SURVEYS_DB
# Value: 179031a6-88ce-4345-8c56-65cb0ac834d5

# Claude API (for AI insights)
firebase functions:secrets:set ANTHROPIC_API_KEY
firebase functions:secrets:set CLAUDE_API_KEY
```

### 5.2 Notion Integration Setup

1. Go to https://www.notion.so/my-integrations
2. Click "New integration"
3. Name: "WittyKeys Campaign Engine"
4. Capabilities:
   - ✅ Read content
   - ✅ Update content
   - ✅ Insert content
5. Copy the "Internal Integration Token"
6. Share your databases with the integration:
   - Open each database
   - Click "..." menu → "Add connections"
   - Select "WittyKeys Campaign Engine"

### 5.3 Adding Button Columns to Notion

1. Open your Campaigns database
2. Add new property → Formula
3. Name: "🚀 Publish"
4. Formula:
```
"https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=" + replaceAll(id(), "-", "") + "&action=create"
```
5. Repeat for other actions (Approve, Sync, Pause, Cancel)

### 5.4 Using the Buttons

1. Create a new campaign row in Notion
2. Fill in all required fields
3. Click the "🚀 Publish" link
4. A new browser tab opens with result
5. Return to Notion - data is updated!

---

## 6. Error Handling

### Common Errors

| Error | Cause | Solution |
|-------|-------|----------|
| "Missing page_id" | Button formula wrong | Check formula includes page ID |
| "Page not found" | Integration not connected | Share database with integration |
| "Campaign already exists" | Clicked Publish twice | Use Sync instead |
| "Missing Firebase ID" | Campaign not published | Click Publish first |
| "Notion configuration missing" | Secrets not set | Run firebase functions:secrets:set |

### Success Page

When button click succeeds, user sees a styled success page:
- ✅ Green checkmark
- Action completed message
- Firebase ID (if created)
- Auto-closes after 5 seconds

### Error Page

When button click fails, user sees an error page:
- ❌ Red X mark
- Error message
- Suggested fix
- Stays open until manually closed

---

## 7. Best Practices

### Campaign Creation
1. Always fill all required fields before clicking Publish
2. Use descriptive names: "Win Back Dormant - Week 5 - Feb 2026"
3. Test with small segment first
4. Review audience size before approving

### Metrics Review
1. Wait 30 minutes after campaign for initial metrics
2. Click Sync periodically for updates
3. Check AI Summary for insights

### Segment Management
1. Run `/refreshSegmentsHttp` daily
2. Use Notion views to filter by segment
3. Monitor segment sizes over time

---

## 8. Future Enhancements

### Phase 2: Automated Sync
- Scheduled function to sync metrics every 15 min
- No manual Sync button needed

### Phase 3: Slack Integration
- Post campaign results to Slack
- Slack commands for quick actions

### Phase 4: A/B Testing Dashboard
- Compare campaign variants
- Statistical significance calculator

---

## Summary

The Notion Button approach provides:

1. **Zero dependencies** - No Make.com or Zapier needed
2. **Explicit control** - Admin decides when to sync
3. **Visual feedback** - Success/error pages
4. **Mobile friendly** - Works from Notion mobile app
5. **Free** - No automation platform costs
6. **Simple setup** - Just formula properties in Notion

Total Cloud Functions for Admin: **28**
- 1 main button handler (`syncFromNotionHttp`)
- 23 supporting HTTP endpoints
- 2 scheduled functions
- 2 callable functions
