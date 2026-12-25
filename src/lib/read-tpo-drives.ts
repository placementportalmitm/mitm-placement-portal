import { supabase } from "./supabase";
import { managementFields } from "./drive-management";
import type { TpoDrive } from "./tpo-drives";

export async function readTpoDrives() {
    const jobs: TpoDrive[] = [];
    const limit = 250;
    for (;;) {
        const { data, count, error } = await supabase.from("jobs")
            .select(managementFields + ",recruiter_id,recruiters(company_name,full_name)", { count: "exact" })
            .order("created_at", { ascending: false }).order("id").range(jobs.length, jobs.length + limit - 1);
        if (error || !data || count == null) throw Error("Campus drives unavailable.");
        jobs.push(...data as unknown as TpoDrive[]);
        if (jobs.length === count && new Set(jobs.map(job => job.id)).size === count) return jobs;
        if (!data.length || jobs.length >= count) throw Error("Drive list changed while loading.");
    }
}
