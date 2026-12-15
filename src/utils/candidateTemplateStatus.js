// Shared with CandidatesPage.jsx and UploadHistoryModal.jsx — extracted out
// so both compute a candidate's per-template status (and "Blocked" flag)
// the exact same way, rather than risking two copies drifting apart.
import { getInterviewsForCandidateTemplate } from "../api/firestore";
import { compareByInterviewDate } from "./dates";
import { timelineDetail } from "./candidateTimeline";
import { computeBlocked, isCandidateCausedCancel } from "./candidateBlocking";

// A candidate's LATEST interview for one template, plus which attempt
// number it represents — same "only a COMPLETED interview advances the
// count" rule the admin Interviews page's own attempt labeling already
// uses (see attemptLabelByInterviewId there), so the two never disagree.
// No interviews at all for this template yet -> "not_started".
export async function getLatestTemplateStatus(candidateId, templateId) {
  const list = await getInterviewsForCandidateTemplate(candidateId, templateId).catch(() => []);
  if (!list.length) return { status: "not_started", attemptNumber: 1, note: "", attemptsUsed: 0, noShowCount: 0, cancelCount: 0 };
  const sorted = [...list].sort(compareByInterviewDate);
  let n = 1, attemptNumber = 1, status = sorted[0].status, latest = sorted[0];
  let attemptsUsed = 0, noShowCount = 0, cancelCount = 0;
  for (const iv of sorted) {
    attemptNumber = n;
    status = iv.status;
    latest = iv;
    // Same three tallies the student dashboard itself counts against its
    // limits (api/sso-handler.js) — completed advances both the attempt
    // number AND the attempts-used count; no-show/candidate-cancelled
    // never advance the attempt number (a retry of the same attempt) but
    // still count toward their own separate limits.
    if (iv.status === "completed") { n++; attemptsUsed++; }
    else if (iv.status === "no_show") noShowCount++;
    else if (isCandidateCausedCancel(iv)) cancelCount++;
  }
  return { status, attemptNumber, note: timelineDetail(latest, "admin"), attemptsUsed, noShowCount, cancelCount };
}

// Every assigned template's latest status for one candidate, fetched in
// parallel — the thing the Status column and the Status filter both
// ultimately need. Bounded by how many templates a candidate actually has
// (almost always 1-3), not by the candidate list size. Fine for a handful
// of candidates (e.g. one Upload History date group); for a large bulk
// sweep across MANY candidates, use computeLatestStatusByPair +
// statusesFromBulkPairMap below instead — one bulk interview fetch instead
// of one read per (candidate, template) pair.
export async function getCandidateTemplateStatuses(candidate, templatesById) {
  const assignedIds = candidate.templateIds || [];
  const results = await Promise.all(assignedIds.map(tid => getLatestTemplateStatus(candidate.id, tid)));
  return assignedIds.map((tid, i) => {
    const template = templatesById.get(tid);
    return {
      templateId: tid,
      templateName: template?.name || tid,
      ...results[i],
      ...computeBlocked(template, tid, candidate, results[i], results[i].status),
    };
  });
}

// Same "only a COMPLETED interview advances the attempt count" rule as
// getLatestTemplateStatus above, computed for every (candidateId,
// templateId) pair found in one already-fetched interview list — O(n) in
// memory instead of one Firestore read per candidate. Keyed by
// "${candidateId}|${templateId}". Pair with getInterviewsForTemplates
// (api/interviews.ts), which fetches every interview across a set of
// templates in a handful of chunked queries regardless of how many
// candidates are assigned to them — this is what lets a bulk sweep scale
// with template count (bounded, tens not thousands) instead of candidate
// count.
export function computeLatestStatusByPair(interviews) {
  const byPair = new Map();
  interviews.forEach(iv => {
    if (!iv.candidateId || !iv.templateId) return;
    const key = `${iv.candidateId}|${iv.templateId}`;
    if (!byPair.has(key)) byPair.set(key, []);
    byPair.get(key).push(iv);
  });
  const result = new Map();
  byPair.forEach((list, key) => {
    const sorted = [...list].sort(compareByInterviewDate);
    let n = 1, attemptNumber = 1, status = sorted[0].status, latest = sorted[0];
    let attemptsUsed = 0, noShowCount = 0, cancelCount = 0;
    for (const iv of sorted) {
      attemptNumber = n;
      status = iv.status;
      latest = iv;
      if (iv.status === "completed") { n++; attemptsUsed++; }
      else if (iv.status === "no_show") noShowCount++;
      else if (isCandidateCausedCancel(iv)) cancelCount++;
    }
    // Reuses the exact same "who/why" wording CandidateTimeline/the
    // admin History modal already show (Cancelled by Admin/Interviewer/
    // Candidate — "reason", declined, dropped off, etc.) rather than a
    // second, differently-worded summary of the same fields.
    result.set(key, { status, attemptNumber, note: timelineDetail(latest, "admin"), attemptsUsed, noShowCount, cancelCount });
  });
  return result;
}

// Same output shape as getCandidateTemplateStatuses above, but reads from
// an already-computed bulk pair map (computeLatestStatusByPair) instead of
// making its own Firestore calls.
export function statusesFromBulkPairMap(candidate, templatesById, pairMap) {
  const assignedIds = candidate.templateIds || [];
  return assignedIds.map(tid => {
    const found = pairMap.get(`${candidate.id}|${tid}`);
    const template = templatesById.get(tid);
    const counts = found || { attemptsUsed: 0, noShowCount: 0, cancelCount: 0 };
    return {
      templateId: tid,
      templateName: template?.name || tid,
      status: found?.status || "not_started",
      attemptNumber: found?.attemptNumber || 1,
      note: found?.note || "",
      // Spreading `counts` (not just handing it to computeBlocked below)
      // is what's new here — without attemptsUsed/noShowCount/cancelCount
      // actually present on the returned entry, CandidatesPage.jsx's
      // "Completed (Any Attempt)"/"Never Completed" filters (which read
      // s.attemptsUsed) silently got `undefined` for every candidate
      // whose status came from this bulk path, instead of just for the
      // handful fetched one-by-one via getCandidateTemplateStatuses —
      // which is every candidate once any Search/Template/Date/Status
      // filter is active (see needsFullList there).
      ...counts,
      ...computeBlocked(template, tid, candidate, counts, found?.status),
    };
  });
}
