# WittyKeys Campaign Automation Engine - Architecture Review

## Table of Contents
1. [System Overview](#1-system-overview)
2. [Firestore Collections Schema](#2-firestore-collections-schema)
3. [Core Components](#3-core-components)
4. [Data Flow Diagrams](#4-data-flow-diagrams)
5. [Use Case Flows](#5-use-case-flows)
6. [Cloud Functions Reference](#6-cloud-functions-reference)
7. [Integration Points](#7-integration-points)

---

## 1. System Overview

### Architecture Pattern
```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         CAMPAIGN AUTOMATION ENGINE                          │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐    ┌───────────┐ │
│  │  SEGMENT     │───▶│  CAMPAIGN    │───▶│  DELIVERY    │───▶│  TRACK    │ │
│  │  ENGINE      │    │  MANAGER     │    │  ORCHESTRATOR│    │  EVENTS   │ │
│  └──────────────┘    └──────────────┘    └──────────────┘    └───────────┘ │
│         │                   │                   │                   │       │
│         │                   │                   │                   │       │
│         ▼                   ▼                   ▼                   ▼       │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐    ┌───────────┐ │
│  │  TEMPLATE    │    │  FIRESTORE   │    │  FCM/Email/  │    │ ANALYTICS │ │
│  │  ENGINE      │    │  DATABASE    │    │  WhatsApp    │    │ AGGREGATOR│ │
│  └──────────────┘    └──────────────┘    └──────────────┘    └───────────┘ │
│                                                                     │       │
│                                                                     ▼       │
│                                                              ┌───────────┐  │
│                                                              │ CLAUDE AI │  │
│                                                              │ + NOTION  │  │
│                                                              └───────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Core Cycle
**Segment → Create → Deliver → Track → Analyze → Optimize → Repeat**

---

## 2. Firestore Collections Schema

### 2.1 `campaign_segments/` - User Segmentation

```typescript
{
  id: string,
  name: string,                    // "Tutorial Incomplete", "Power User", etc.
  type: "activation" | "retention" | "monetization" | "engagement",
  description: string,

  definition: {
    criteria: [
      { field: string, operator: string, value: any, logic?: "AND" | "OR" }
    ],
    recency_filter: {
      last_active_within_days?: number,
      min_days_since_install?: number,
      max_days_since_install?: number
    },
    exclude_recently_messaged_days?: number
  },

  stats: {
    total_users: number,
    percentage_of_total: number,
    last_computed_at: Timestamp,
    avg_activation_score: number,
    avg_ai_feature_usage: number
  },

  is_active: boolean,
  created_at: Timestamp,
  updated_at: Timestamp
}
```

### 2.2 `campaigns/` - Campaign Records

```typescript
{
  id: string,
  name: string,
  type: "retention" | "marketing" | "survey" | "onboarding" | "reactivation",
  status: "draft" | "scheduled" | "executing" | "completed" | "paused" | "cancelled",

  audience: {
    segment_ids: string[],
    total_size: number
  },

  content: {
    title: string,
    body: string,
    cta_text?: string,
    cta_deep_link?: string,
    template_id?: string
  },

  channels: {
    fcm?: { enabled: boolean, priority?: "high" | "normal" },
    email?: { enabled: boolean, subject?: string },
    whatsapp?: { enabled: boolean, template_id?: string }
  },

  scheduling: {
    send_immediately: boolean,
    scheduled_send_time?: Timestamp
  },

  analytics?: {
    total_sent: number,
    total_delivered: number,
    total_opened: number,
    total_clicked: number,
    total_converted: number,
    last_updated: Timestamp
  },

  created_at: Timestamp,
  created_by: string,
  scheduled_at?: Timestamp,
  executed_at?: Timestamp,
  completed_at?: Timestamp
}
```

### 2.3 `campaign_templates/` - Reusable Templates

```typescript
{
  id: string,
  name: string,
  category: "retention" | "marketing" | "survey" | "onboarding" | "reactivation",

  content: {
    title_template: string,        // Supports {{variable}} syntax
    body_template: string,
    cta_text_template?: string,
    cta_link_template?: string,
    email_subject?: string,
    email_body_html?: string
  },

  variables: string[],             // ["tutorial_step", "tokens_remaining"]

  performance: {
    usage_count: number,
    avg_open_rate: number,
    avg_click_rate: number
  },

  is_active: boolean,
  tags: string[]
}
```

### 2.4 `campaign_events/` - Event Tracking

```typescript
{
  id: string,
  campaign_id: string,
  user_id: string,
  segment_id?: string,

  event_type: "sent" | "delivered" | "bounced" | "failed" | "opened" |
              "clicked" | "dismissed" | "converted" | "unsubscribed" | "spam_reported",
  channel: "fcm" | "email" | "whatsapp",
  timestamp: Timestamp,

  interaction?: {
    opened_at?: Timestamp,
    time_to_open_seconds?: number,
    clicked_at?: Timestamp,
    clicked_link?: string,
    converted_at?: Timestamp,
    conversion_value?: number
  },

  delivery?: {
    status: "pending" | "delivered" | "bounced" | "failed",
    error_code?: string,
    error_message?: string
  }
}
```

### 2.5 `campaign_analysis/` - Aggregated Metrics

```typescript
{
  id: string,
  campaign_id: string,
  analysis_date: Timestamp,

  metrics: {
    total_sent: number,
    delivery_rate: number,         // 0-1
    open_rate: number,
    click_rate: number,
    click_through_rate: number,    // opens → clicks
    conversion_rate: number,
    unsubscribe_rate: number,
    total_revenue?: number
  },

  segment_analysis: [
    {
      segment_id: string,
      segment_name: string,
      size: number,
      open_rate: number,
      click_rate: number,
      conversion_rate: number,
      performance_ranking: number
    }
  ],

  ai_insights?: {
    executive_summary: string,
    key_findings: string[],
    what_worked: string,
    what_didnt_work: string,
    recommendations: string[],
    next_campaign_hypothesis: string,
    analyzed_at: Timestamp
  }
}
```

### 2.6 `user_communication_preferences/` - User Opt-in/Suppression

```typescript
{
  user_id: string,

  channel_preferences: {
    fcm_enabled: boolean,
    email_enabled: boolean,
    whatsapp_enabled: boolean
  },

  frequency: {
    max_push_per_day?: number,
    max_email_per_week?: number
  },

  history: {
    total_campaigns_received: number,
    total_opened: number,
    total_clicked: number,
    spam_complaints: number,
    engagement_score: number       // 0-100
  },

  suppression?: {
    is_suppressed: boolean,
    reason: "spam_complaint" | "unsubscribe" | "hard_bounce" | "manual",
    suppressed_at: Timestamp
  }
}
```

---

## 3. Core Components

### 3.1 Segmentation Engine (`segmentEngine.ts`)

**Purpose:** Compute user membership in predefined segments based on user data.

**Key Functions:**

| Function | Description |
|----------|-------------|
| `fetchAllUsersForSegmentation()` | Aggregates user data from `users/` and `subscriptions/` collections |
| `computeSegmentUsers(users, segment)` | Filters users matching segment criteria |
| `userMatchesSegment(user, segment)` | Evaluates single user against segment rules |
| `evaluateCriterion(user, criterion)` | Evaluates single criterion (==, !=, >, <, in, etc.) |
| `refreshAllSegments()` | **Main Entry Point** - Daily refresh of all segment stats |
| `initializePredefinedSegments()` | Creates 10 predefined segments in Firestore |
| `getSegmentUsers(segmentId)` | Get users for a single segment |
| `getMultiSegmentUsers(segmentIds)` | Get union of users across multiple segments |

**Data Aggregation:**
```typescript
AggregatedUserData = {
  user_id, email, phone, fcm_token,
  tutorial_completed, tutorial_skipped,
  activation_score, ai_feature_use_count,
  days_since_install, last_active_date,
  subscription_status, tokens_remaining, is_subscribed
}
```

**Segment Evaluation Logic:**
```
For each user:
  1. Apply recency_filter (days_since_install, last_active_within_days)
  2. Evaluate each criterion with AND/OR logic
  3. Return true if all conditions pass
```

### 3.2 Campaign Manager (`campaignManager.ts`)

**Purpose:** Handle campaign CRUD operations and orchestrate execution.

**Key Functions:**

| Function | Description |
|----------|-------------|
| `createCampaign(input, createdBy)` | Creates draft campaign, calculates audience size |
| `approveCampaign(campaignId, approvedBy)` | Transitions draft → scheduled or executing |
| `executeCampaign(input)` | **Main Execution** - Sends via enabled channels |
| `executeFCMDelivery(campaign, users)` | Sends FCM notifications in batches of 500 |
| `recordCampaignEvents(...)` | Records sent events in Firestore |
| `getCampaignsByStatus(status)` | Query campaigns by status |
| `getScheduledCampaignsReadyToExecute()` | Get campaigns ready for execution |

**Campaign Status Flow:**
```
draft → scheduled → executing → completed
         ↓            ↓
       paused      paused
         ↓            ↓
      cancelled   cancelled
```

### 3.3 Template Engine (`templateEngine.ts`)

**Purpose:** Manage campaign templates and personalization.

**Key Functions:**

| Function | Description |
|----------|-------------|
| `getActiveTemplates()` | Get all active templates |
| `getTemplatesByCategory(category)` | Filter templates by campaign type |
| `getTemplate(templateId)` | Get single template |
| `createTemplate(template)` | Create new template |
| `renderTemplate(template, variables)` | Replace `{{variable}}` with values |
| `renderCampaignContent(template, variables)` | Render full campaign content |
| `initializeDefaultTemplates()` | Create 10 predefined templates |
| `updateTemplatePerformance(...)` | Update template metrics after campaign |

**Variable Substitution:**
```
Template: "Only {{tokens_remaining}} tokens left! ⚡"
Variables: { tokens_remaining: "150" }
Result: "Only 150 tokens left! ⚡"
```

### 3.4 Delivery Orchestrator (`orchestrator.ts`)

**Purpose:** Coordinate multi-channel message delivery.

**Key Functions:**

| Function | Description |
|----------|-------------|
| `orchestrateDelivery(campaign, users)` | Main orchestration - calls each channel |
| `deliverViaFCM(campaign, users)` | FCM implementation (active) |
| `deliverViaEmail(campaign, users)` | Email stub (pending Mailchimp) |
| `deliverViaWhatsApp(campaign, users)` | WhatsApp stub (pending integration) |

**FCM Delivery Process:**
```
1. Filter users with valid FCM tokens (length > 80)
2. Batch tokens into groups of 500
3. Build MulticastMessage with notification + data
4. Call messaging.sendEachForMulticast()
5. Track success/failure/invalidated tokens
6. Add 100ms delay between batches (rate limiting)
```

### 3.5 Event Tracker (`eventTracker.ts`)

**Purpose:** Track all campaign-related events for analytics.

**Key Functions:**

| Function | Description |
|----------|-------------|
| `recordEvent(event)` | Record single event |
| `recordSentEvents(campaignId, users, channel)` | Batch record sent events |
| `updateDeliveryStatus(...)` | Update delivery status (delivered/bounced) |
| `trackOpened(campaignId, userId, channel)` | Track notification opened |
| `trackClicked(campaignId, userId, channel)` | Track CTA clicked |
| `trackConversion(campaignId, userId, channel)` | Track conversion with value |
| `trackUnsubscribed(...)` | Track unsubscribe + update preferences |
| `trackSpamReported(...)` | Track spam + suppress user |
| `getCampaignEventCounts(campaignId)` | Get counts by event type |

**Event Types:**
```
sent → delivered → opened → clicked → converted
  ↓        ↓          ↓        ↓
bounced  failed   dismissed  unsubscribed/spam_reported
```

### 3.6 Analytics Aggregator (`aggregator.ts`)

**Purpose:** Compute campaign performance metrics.

**Key Functions:**

| Function | Description |
|----------|-------------|
| `aggregateCampaignMetrics(campaignId)` | Main aggregation - all metrics |
| `countEventsByType(events)` | Count events by type |
| `analyzeSegmentPerformance(...)` | Break down by segment |
| `getCampaignTrends(days)` | Historical trends (last N days) |
| `getSegmentPerformanceComparison()` | Compare segments across campaigns |

**Metrics Calculated:**
```
delivery_rate = delivered / sent
open_rate = opened / delivered
click_rate = clicked / delivered
click_through_rate = clicked / opened
conversion_rate = converted / delivered
unsubscribe_rate = unsubscribed / delivered
total_revenue = sum(conversion_values)
```

---

## 4. Data Flow Diagrams

### 4.1 Daily Segment Refresh (6 AM UTC)

```
┌─────────────────────────────────────────────────────────────────────┐
│                    dailyAudienceRefresh                             │
└─────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│ fetchAllUsersForSegmentation()                                      │
│   ├─ Query users/ collection (batches of 1000)                     │
│   ├─ Extract: fcmToken, tutorial_*, activation_score, ai_use_count │
│   ├─ Calculate: days_since_install, last_active_date               │
│   └─ enrichWithSubscriptionData()                                  │
│       └─ Query subscriptions/ → subscription_status, tokens_remaining │
└─────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│ For each segment in campaign_segments/:                            │
│   ├─ computeSegmentUsers(users, segment)                           │
│   │   └─ userMatchesSegment() → evaluateCriterion()               │
│   ├─ Calculate: avg_activation_score, avg_ai_feature_usage         │
│   └─ Update segment stats in Firestore                            │
└─────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│ Return: { segments_updated, total_users, segment_counts }          │
└─────────────────────────────────────────────────────────────────────┘
```

### 4.2 Campaign Creation & Execution

```
┌───────────────────┐
│ createCampaign()  │
│   Input: name,    │
│   type, segments, │
│   content, etc.   │
└────────┬──────────┘
         │
         ▼
┌───────────────────┐     ┌───────────────────┐
│ Validate segments │────▶│ getMultiSegmentUsers() │
│ exist in Firestore│     │ Calculate audience │
└────────┬──────────┘     └────────┬──────────┘
         │                          │
         ▼                          ▼
┌───────────────────────────────────────────────┐
│ Save to campaigns/ with status: "draft"       │
│ Return: { campaign_id, status, audience_size }│
└───────────────────────────────────────────────┘
         │
         │ User approves
         ▼
┌───────────────────┐
│ approveCampaign() │
│ status → scheduled│
│ or executing      │
└────────┬──────────┘
         │
         │ Scheduler triggers (every 15 min)
         │ or immediate execution
         ▼
┌───────────────────────────────────────────────────────────────┐
│ executeCampaign()                                             │
│   ├─ Get campaign from Firestore                              │
│   ├─ Validate status is scheduled/executing                   │
│   ├─ Update status → "executing"                              │
│   ├─ getMultiSegmentUsers(segment_ids) → target users         │
│   └─ For each enabled channel:                                │
│       ├─ FCM: executeFCMDelivery()                           │
│       ├─ Email: deliverViaEmail() [not implemented]          │
│       └─ WhatsApp: deliverViaWhatsApp() [not implemented]    │
└───────────────────────────────────────────────────────────────┘
         │
         ▼
┌───────────────────────────────────────────────────────────────┐
│ executeFCMDelivery()                                          │
│   ├─ Filter users with valid FCM tokens                       │
│   ├─ Batch into groups of 500                                 │
│   ├─ Build MulticastMessage:                                  │
│   │   notification: { title, body }                           │
│   │   data: { campaign_id, cta_deep_link, campaign_type }    │
│   │   android: { priority, channelId }                       │
│   ├─ messaging.sendEachForMulticast(message)                 │
│   ├─ Track: sent, failed, invalidated counts                 │
│   └─ recordCampaignEvents() → campaign_events/               │
└───────────────────────────────────────────────────────────────┘
         │
         ▼
┌───────────────────────────────────────────────────────────────┐
│ Update campaign:                                              │
│   status → "completed"                                        │
│   analytics.total_sent, analytics.total_delivered             │
│   completed_at → now                                          │
└───────────────────────────────────────────────────────────────┘
```

### 4.3 Event Tracking & Analytics

```
┌─────────────────────────────────────────────────────────────────────┐
│                    MOBILE APP / FRONTEND                            │
└─────────────────────────────────────────────────────────────────────┘
         │                    │                    │
         │ opened             │ clicked            │ converted
         ▼                    ▼                    ▼
┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
│ POST /trackEvent │  │ POST /trackEvent │  │ POST /trackEvent │
│ event_type=opened│  │ event_type=clicked│  │ event_type=converted│
└────────┬─────────┘  └────────┬─────────┘  └────────┬─────────┘
         │                     │                     │
         ▼                     ▼                     ▼
┌─────────────────────────────────────────────────────────────────────┐
│ eventTracker.ts                                                     │
│   ├─ trackOpened() → recordEvent() + time_to_open_seconds          │
│   ├─ trackClicked() → recordEvent() + clicked_link                 │
│   └─ trackConversion() → recordEvent() + conversion_value          │
└─────────────────────────────────────────────────────────────────────┘
         │
         │ All events stored in campaign_events/
         ▼
┌─────────────────────────────────────────────────────────────────────┐
│ POST /aggregateCampaign                                             │
│   └─ aggregateCampaignMetrics(campaign_id)                         │
│       ├─ Query all events for campaign                             │
│       ├─ countEventsByType()                                       │
│       ├─ Calculate rates (delivery, open, click, conversion, etc.) │
│       ├─ analyzeSegmentPerformance() → breakdown by segment        │
│       ├─ Save to campaign_analysis/                                │
│       └─ Update campaign.analytics                                 │
└─────────────────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────────────┐
│ POST /generateInsights                                              │
│   └─ generateCampaignInsights(campaign, analysis, apiKey)          │
│       ├─ buildAnalysisPrompt() → Claude API prompt                 │
│       ├─ Call Claude API (claude-3-haiku)                          │
│       ├─ parseClaudeResponse() → structured insights               │
│       └─ Save to campaign_analysis.ai_insights                     │
└─────────────────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────────────┐
│ POST /syncCampaignToNotion                                          │
│   └─ syncCampaignToNotion(campaign, config)                        │
│       ├─ Build Notion page properties                              │
│       ├─ Check if page exists (by title)                           │
│       └─ Create or update page in Notion database                  │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 5. Use Case Flows

### 5.1 Marketing Campaign (Upsell Free Trial Users)

**Objective:** Convert users who exhausted free trial tokens to premium.

**Segment:** `Free Trial Exhausted`
- Criteria: `tokens_remaining <= 0 AND subscription_status != 'ACTIVE'`

**Template:** `Free Trial Exhausted`
```
Title: "Your free tokens are used up 😢"
Body: "Don't lose your smart typing superpower! Upgrade to Premium..."
CTA: "Go Premium" → wittykeys://premium?source=trial_exhausted
```

**Flow:**
```
1. Daily segment refresh identifies users with 0 tokens
2. Admin creates campaign targeting "Free Trial Exhausted" segment
3. Uses "Free Trial Exhausted" template
4. Approves campaign → status = scheduled
5. Scheduler executes → FCM push sent
6. User receives notification → opens app → upgrades
7. trackConversion() called with subscription value
8. aggregateCampaignMetrics() calculates conversion rate
9. generateInsights() provides AI recommendations
```

### 5.2 Retention Campaign (Win-Back Dormant Users)

**Objective:** Re-engage users inactive for 7-14 days.

**Segment:** `Dormant 7-14 Days`
- Criteria: `last_active_within_days: 14, min_days_since_install: 7`

**Template:** `Dormant User Win-Back`
```
Title: "We miss you! 👋"
Body: "WittyKeys has new features waiting for you..."
CTA: "See What's New" → wittykeys://whatsnew
```

**Flow:**
```
1. Segment refresh identifies inactive users (7-14 days)
2. Create campaign targeting dormant segment
3. Uses personalized template
4. Execute campaign via FCM
5. Track: sent → delivered → opened → clicked
6. Measure: Did user return? (track next session)
7. Analyze: Which dormant window responds best?
```

### 5.3 Survey Campaign (NPS Collection)

**Objective:** Collect NPS feedback from active users.

**Segment:** `High Activation` or `Power User`
- Criteria: `activation_score >= 75` or `ai_feature_use_count >= 20`

**Template:** `NPS Survey Request`
```
Title: "Quick question! ❓"
Body: "How likely are you to recommend WittyKeys to a friend?"
CTA: "Rate Now" → wittykeys://survey?type=nps
```

**Flow:**
```
1. Target high-engagement users (more likely to respond)
2. Send NPS request via FCM
3. User taps → opens in-app NPS survey
4. trackClicked() records survey start
5. In-app survey submits score (0-10)
6. trackConversion() with NPS score as value
7. Aggregate: Calculate NPS = %Promoters - %Detractors
```

### 5.4 Feedback Collection Campaign

**Objective:** Gather feedback on specific features.

**Segment:** Custom (users who used the feature)

**Template:** `Feature Feedback Request`
```
Title: "How's {{feature_name}}? 🤔"
Body: "We'd love your quick feedback on {{feature_name}}..."
CTA: "Share Feedback" → wittykeys://survey?type=feature&feature={{feature_id}}
```

**Flow:**
```
1. Create custom segment: `ai_feature_use_count > 5`
2. Render template with variables:
   - feature_name: "Smart Replies"
   - feature_id: "smart_reply"
3. Send campaign
4. Track responses via conversion events
5. Aggregate feedback for product decisions
```

### 5.5 Onboarding Campaign (Tutorial Completion)

**Objective:** Nudge users to complete tutorial.

**Segment:** `Tutorial Incomplete`
- Criteria: `tutorial_completed == false, max_days_since_install: 7`

**Template:** `Tutorial Completion Nudge`
```
Title: "Complete your WittyKeys setup 🚀"
Body: "You're almost there! Finish the tutorial..."
CTA: "Continue Tutorial" → wittykeys://tutorial?step={{tutorial_step}}
```

**Flow:**
```
1. Identify users who started but didn't finish tutorial
2. Send reminder 24-48 hours after install
3. Deep link resumes tutorial at last step
4. Track: Did they complete? (conversion = tutorial_completed)
5. Measure impact on activation score
```

---

## 6. Cloud Functions Reference

### 6.1 Scheduled Functions

| Function | Schedule | Description |
|----------|----------|-------------|
| `dailyAudienceRefresh` | `0 6 * * *` (6 AM UTC) | Recompute all segment membership |
| `campaignExecutionScheduler` | `*/15 * * * *` (every 15 min) | Execute campaigns where `scheduled_send_time <= now` |

### 6.2 HTTP Endpoints - Campaign Engine

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/refreshSegmentsHttp` | POST | Manual segment refresh |
| `/initializeSegmentsHttp` | POST | One-time: Create 10 predefined segments |
| `/initializeTemplatesHttp` | POST | One-time: Create 10 templates |
| `/executeCampaignHttp` | POST | Execute campaign by ID |
| `/getCampaignsHttp` | GET | List campaigns (query: `?status=draft`) |
| `/getCampaignHttp` | GET | Get single campaign (query: `?campaign_id=xxx`) |
| `/getSegmentUsersHttp` | POST | Get users for segment IDs |
| `/getTemplatesHttp` | GET | List templates (query: `?category=retention`) |
| `/trackEventHttp` | POST | Track campaign event |
| `/getCampaignEventsHttp` | GET | Get event counts (query: `?campaign_id=xxx`) |
| `/aggregateCampaignHttp` | POST | Aggregate metrics for campaign |
| `/getCampaignTrendsHttp` | GET | Performance trends (query: `?days=30`) |
| `/generateInsightsHttp` | POST | Generate Claude AI insights |
| `/syncCampaignToNotionHttp` | POST | Sync campaign to Notion |
| `/syncSegmentsToNotionHttp` | POST | Sync all segments to Notion |

### 6.3 HTTP Endpoints - Admin CRUD (for Notion Integration)

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/createCampaignHttp` | POST | Create campaign via HTTP (Notion webhook) |
| `/approveCampaignHttp` | POST | Approve campaign via HTTP |
| `/updateCampaignStatusHttp` | POST | Update campaign status |

### 6.4 HTTP Endpoints - Build 6.3 (SmartAssistantBar + Surveys)

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/proxyClaudeHttp` | POST | Claude API proxy for keyboard AI (smart replies, tone) |
| `/submitSurveyHttp` | POST | Submit survey response from app |
| `/getSurveyResponsesHttp` | GET | Get survey responses with NPS metrics |
| `/syncSurveyToNotionHttp` | POST | Sync surveys to Notion |

### 6.5 HTTP Endpoints - Notion Button Sync

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/syncFromNotionHttp` | GET | Notion → Firebase sync (button triggered) |

**Query Parameters:**
- `page_id`: Notion page ID (required)
- `action`: One of `create`, `approve`, `pause`, `resume`, `sync`, `cancel`

**Actions:**
| Action | Description |
|--------|-------------|
| `create` | Create campaign in Firebase from Notion page data |
| `approve` | Approve campaign, set to scheduled/executing |
| `pause` | Pause active campaign |
| `resume` | Resume paused campaign |
| `sync` | Pull latest metrics from Firebase to Notion |
| `cancel` | Cancel campaign |

**Notion Button Formula:**
```
"https://us-central1-tapai-e33d2.cloudfunctions.net/syncFromNotionHttp?page_id=" + replaceAll(id(), "-", "") + "&action=create"
```

### 6.6 Callable Functions

| Function | Description |
|----------|-------------|
| `createCampaignFunction` | Create new campaign (Firebase client SDK) |
| `approveCampaignFunction` | Approve campaign for execution |

---

## 7. Integration Points

### 7.1 Firebase Services
- **Firestore:** All data storage (7 collections including survey_responses)
- **Cloud Functions:** 2 scheduled + 23 HTTP + 2 callable = **27 total**
- **Cloud Messaging (FCM):** Push notification delivery
- **Cloud Scheduler:** Triggers scheduled functions

### 7.2 External APIs (Secrets Required)
- **Claude API:** `CLAUDE_API_KEY` - AI campaign analysis
- **Anthropic API:** `ANTHROPIC_API_KEY` - SmartAssistantBar (Build 6.3)
- **Notion API:** `NOTION_API_KEY`, `NOTION_CAMPAIGNS_DB`, `NOTION_SEGMENTS_DB`, `NOTION_SURVEYS_DB`

### 7.3 Pending Integrations
- **Mailchimp:** Email delivery (template ready in orchestrator)
- **WhatsApp Business API:** Messaging delivery (template ready)

### 7.4 Mobile App Integration Points

```typescript
// Campaign Event Tracking
trackEventHttp({ campaign_id, user_id, event_type: 'opened', channel: 'fcm' });
trackEventHttp({ campaign_id, user_id, event_type: 'clicked', channel: 'fcm', clicked_link: '...' });
trackEventHttp({ campaign_id, user_id, event_type: 'converted', channel: 'fcm', conversion_value: 149 });

// Build 6.3 - SmartAssistantBar
proxyClaudeHttp({ messages: [...], system: 'You are a reply assistant...', max_tokens: 256 });

// Build 6.3 - Survey Submission
submitSurveyHttp({
    user_id: '...',
    survey_type: 'nps',
    nps_score: 9,
    free_text: 'Love the smart replies!',
    triggered_by_campaign_id: '...',  // If from campaign
    app_version: '6.3'
});
```

---

## 8. Admin Interaction

See **ADMIN_INTERACTION_STRATEGY.md** for complete admin workflow documentation.

### Key Points:
- **Notion** is the primary admin interface
- Campaigns created/approved in Notion
- Firebase syncs metrics back to Notion automatically
- No separate admin dashboard needed

### Admin Workflow Summary:
```
1. Admin creates campaign in Notion → POST /createCampaignHttp
2. Admin approves campaign in Notion → POST /approveCampaignHttp
3. Campaign executes automatically → Metrics sync to Notion
4. Admin reviews results in Notion → Requests AI insights
```

---

## 9. Build 6.3 Integration

### 9.1 SmartAssistantBar (proxyClaudeHttp)

The keyboard's new AI features use `/proxyClaudeHttp`:
- Smart reply generation based on screen context
- Tone adjustment (Formal, Casual, Friendly)
- Grammar fixes
- Translation

### 9.2 Survey Collection (survey_responses/)

New Firestore collection for in-app surveys:
- NPS surveys (0-10 scale)
- Feature feedback (1-5 stars)
- Free text feedback
- Links to triggering campaign (if any)

### 9.3 Survey → Campaign Attribution

When a survey is triggered by a campaign deep link:
1. App includes `triggered_by_campaign_id` in submission
2. Backend records conversion event for the campaign
3. Metrics reflect survey completions as conversions

---

## Summary

The Campaign Automation Engine is a comprehensive system that:

1. **Segments users** based on behavior, subscription status, and engagement
2. **Creates campaigns** with templates and personalization
3. **Delivers messages** via FCM (with Email/WhatsApp pending)
4. **Tracks all events** for granular analytics
5. **Aggregates metrics** and ranks segment performance
6. **Generates AI insights** via Claude API
7. **Syncs to Notion** for team visibility and admin control
8. **Powers SmartAssistantBar** (Build 6.3) with Claude API proxy
9. **Collects surveys** and NPS feedback from users

The system is designed for autonomous operation with daily segment refreshes and 15-minute campaign execution checks, while providing Notion-based admin controls for campaign management.
