# Interview Coordinator → Edge Portal: Interview Results

Interview Coordinator (IC) shares interview results with the Edge portal for
**Edge 2.0 interviews only**, in two ways. Both send the **same object**:

| Way | Who starts it | When |
|---|---|---|
| **Automatic push** | IC | Every status change, and when the recording or transcript link becomes available |
| **Manual sync** | Edge (its "Sync results" button) | Whenever an Edge admin clicks it — also recovers any push Edge missed |

## The result object

```json
{
  "interviewId": "Kx81fQ2mZpR0aB7c",
  "uid": "STU-2024-001",
  "program": "Edge 2.0",
  "template": "MERN Full Stack",
  "status": "completed",
  "finalVerdict": 4.3,
  "dsaBruteToOptimalRating": 4,
  "recordingUrl": "https://drive.google.com/file/d/.../view",
  "transcriptUrl": "https://docs.google.com/document/d/.../edit",
  "updatedAt": "2026-12-08T11:05:00.000Z"
}
```

| Key | Type | `null` when |
|---|---|---|
| `interviewId` | string | never — IC's id for the interview; **store one row per interviewId** |
| `uid` | string \| null | the student has no UID in IC |
| `program` | string | never — always `"Edge 2.0"` |
| `template` | string | never — the stack the interview was for |
| `status` | string | never — see values below |
| `finalVerdict` | number 0–5 \| null | no feedback yet, or the score is incomplete |
| `dsaBruteToOptimalRating` | number 0–5 \| null | no feedback yet |
| `recordingUrl` | string \| null | recording not ready yet (or interview cancelled) |
| `transcriptUrl` | string \| null | transcript not ready yet (or interview cancelled) |
| `updatedAt` | ISO-8601 UTC | never — when the interview last changed |

`status` values: `pending_acceptance`, `scheduled`, `declined`, `completed`,
`partially_completed`, `no_show`, `dropped_off`, `cancelled`.

`null` means "not available", not zero. A result can arrive several times for
the same interview (e.g. once when completed, again when the recording is
ready, again when the transcript is ready) — each one is the full current
state, so just overwrite.

### Rules for Edge
1. Upsert by `interviewId`.
2. If you already hold a row with a **newer** `updatedAt`, ignore the
   incoming one (an equal `updatedAt` is fine to apply).

## 1. Automatic push (IC → Edge)

```
POST https://NxtWave-Edge.replit.app/api/coordinator/interview-results
Content-Type: application/json
x-api-key: <EDGE_RESULTS_API_KEY>

<the result object>
```

Reply with any `2xx` to accept. IC doesn't retry a failed push — use the
manual sync to catch up.

## 2. Manual sync (Edge → IC)

Call **from Edge's server**, never the browser — the token must stay secret.

```
GET https://interview-coordinator.vercel.app/api/sync/edge-results
Authorization: Bearer <EDGE_SYNC_RESULTS_TOKEN>
```

| Param | Description |
|---|---|
| `lastSyncTime` | ISO-8601. Only interviews changed after this. **Use this for the button.** |
| `uid` | Only this student's interviews (all of them, one page). |
| `pageSize` | 1–200, default 50. |
| `cursor` | From the previous page's `pagination.nextCursor`. |

No `lastSyncTime` and no `uid` → every Edge 2.0 interview (full resync).

### Response `200`

```json
{
  "success": true,
  "data": [ /* result objects */ ],
  "pagination": { "pageSize": 50, "nextCursor": "eyJ2Ijoi...", "hasMore": true },
  "meta": { "syncedAt": "2026-12-08T12:00:00.000Z", "program": "Edge 2.0" }
}
```

### Button flow

```
lastSyncTime = (saved value, or empty on the very first sync)
cursor = empty
loop:
  GET /api/sync/edge-results?lastSyncTime=<lastSyncTime>&cursor=<cursor>
  upsert each item in data (rules above)
  remember meta.syncedAt from the FIRST page
  if pagination.hasMore: cursor = pagination.nextCursor, repeat
save the remembered syncedAt as the next lastSyncTime
```

Keep `lastSyncTime` the same on every page — only `cursor` changes. A page
can occasionally come back with fewer items than `pageSize` (even zero)
while `hasMore` is still `true`; keep paging.

### Errors

Every error is `{ "success": false, "error": "...", "message": "..." }`.

| Status | `error` | Meaning |
|---|---|---|
| 400 | `invalid_parameter` | Bad `lastSyncTime` / `pageSize` / `cursor` |
| 401 | `unauthorized` | Missing or wrong token |
| 405 | `method_not_allowed` | Not a GET |
| 500 | `server_misconfigured` / `internal_error` | Retry later |

## Setup (IC side)

Vercel environment variables (server-only, no `VITE_` prefix):

| Variable | Purpose |
|---|---|
| `EDGE_RESULTS_URL` | Edge's receiving URL for the push |
| `EDGE_RESULTS_API_KEY` | Key Edge issued; sent as `x-api-key` |
| `EDGE_SYNC_RESULTS_TOKEN` | Token Edge's backend sends to the manual sync |
| `EDGE_PUSH_INTERNAL_SECRET` | Secret the Apps Script sends when a recording link is saved |

## How it's wired in IC

- `api/_lib/edgeResults.js` — builds the result object (both directions) and
  sends the push. Edge 2.0 = the interview's template is assigned to the
  "Edge 2.0" program. The DSA rating is the domain rating of the template's
  section whose name contains "DSA" ("DSA — brute to optimal").
- `POST /api/push-edge-result` — called by the IC frontend after every
  status, feedback or recording/transcript change (`pushToEdgeIfApplicable`
  in `src/api/interviews.ts`). Served by `api/sync/edge-results.js` via a
  rewrite in `vercel.json` (the Hobby plan allows only 12 functions).
- `api/_lib/aiReportSweep.js` — pushes when the sweep finds a transcript.
- Apps Script recording sweep — after saving a recording link, calls
  `POST /api/push-edge-result` with `x-internal-secret:
  <EDGE_PUSH_INTERNAL_SECRET>` and `{ "interviewId": "..." }`.
- Nothing Academy uses (its push, its sync endpoint, its auth) is changed.
- `api/sync/edge-results.js` — the manual sync endpoint (GET, own token
  check, not the Academy one) and the push trigger (POST).
