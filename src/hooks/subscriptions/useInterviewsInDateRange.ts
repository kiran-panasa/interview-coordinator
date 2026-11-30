import { useState, useEffect } from "react";
import { subscribeToInterviewsInDateRange } from "../../api/firestore";
import type { Interview } from "../../types";

export interface InterviewsInDateRangeResult {
  interviews: Interview[];
  // True from the moment dateFrom/dateTo changes until the NEW range's
  // snapshot actually lands. `interviews` itself stays at the previous
  // range's rows the whole time (see the comment below) — this is what lets
  // a caller dim that stale render instead of either flashing it to empty
  // or leaving it looking like settled, correct data for the new range
  // while it's still mid-fetch (the dataviz skill's "refetch keeps the
  // frame: hold the previous render at reduced opacity" pattern).
  loading: boolean;
}

// Re-subscribes whenever dateFrom/dateTo change, so the admin Interviews
// page only ever reads the currently-selected date window instead of the
// full collection. See subscribeToInterviewsInDateRange in api/interviews.ts.
//
// Deliberately does NOT clear interviews to [] the moment dateFrom/dateTo
// changes — that used to flash every KPI/table/count to zero on every
// switch (e.g. VendorAnalyticsPage's Day/Week/Month quick-picks) until the
// new range's snapshot arrived. Left as the PREVIOUS range's rows until the
// new ones actually land is a brief, harmless overlap — paired with
// `loading` above so a caller can still show that it's mid-refresh.
export function useInterviewsInDateRange(dateFrom: string, dateTo: string): InterviewsInDateRangeResult {
  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setLoading(true);
    return subscribeToInterviewsInDateRange(dateFrom, dateTo, list => {
      setInterviews(list);
      setLoading(false);
    });
  }, [dateFrom, dateTo]);
  return { interviews, loading };
}
