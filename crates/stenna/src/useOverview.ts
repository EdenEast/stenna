import { useEffect, useState } from "react";
import { api, on } from "./api";
import type { Overview } from "./bindings";

/** The newest overview. One that arrives late is ignored. */
export function useOverview() {
  const [overview, setOverview] = useState<Overview>();
  useEffect(() => {
    const take = (next: Overview) => setOverview((now) => (now && now.seq > next.seq ? now : next));
    const { ready, stop } = on("overview", take);
    // Ask only once listening, so no change is missed in between.
    void ready.then(api.overview).then(take);
    return stop;
  }, []);
  return overview;
}
