"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, ShieldCheck, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { PanelLoading } from "./panel-loading";

type Account = {
    id: string; email: string; role: "hr" | "student" | "tpo"; name: string | null; company: string | null;
    usn: string | null; active: boolean; confirmed: boolean; restricted: boolean; mismatch: boolean;
    approved: boolean; profile: boolean; version: number; restorable: boolean;
};
type Directory = { total: number; count: number; review: number; inactive: number; unlinked: number; rulebook: number; rows: Account[] };
type Decision = { id: number; actor: string | null; reason: string; enabled: boolean; recorded_at: string };
const roleLabel = { hr: "Recruiter", student: "Student", tpo: "TPO" };
const filters = { all: "All accounts", student: "Students", hr: "Recruiters", tpo: "TPOs", inactive: "Disabled", review: "Needs review" };
const control = "rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900";
const button = control + " inline-flex items-center justify-center gap-2 font-semibold hover:bg-slate-50 disabled:opacity-50";
function status(a: Account) {
    if (a.mismatch) return "Email mismatch";
    if (a.restricted) return "Sign-in restricted";
    if (!a.confirmed) return "Email unconfirmed";
    if (!a.profile) return "Profile incomplete";
    if (a.role === "student") return a.approved ? "Academics verified" : "Academics pending";
    return a.approved ? "Approved" : "Approval required";
}

function AccountReview({ account: a, close, saved }: {
    account: Account; close: () => void; saved: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [history, setHistory] = useState<Decision[]>([]);
    const [cursor, setCursor] = useState<number | null>(null);
    const [more, setMore] = useState(false);
    const [ready, setReady] = useState(false);
    const [reason, setReason] = useState("");
    const [confirmed, setConfirmed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const restorable = a.restorable && a.confirmed && !a.restricted && !a.mismatch;
    const action = a.active ? "Disable access" : "Restore access";
    useEffect(() => {
        const el = dialog.current!;
        el.showModal();
        return () => el.close();
    }, []);
    useEffect(() => {
        const control = new AbortController();
        async function read() {
            const { data, error } = await supabase.rpc("tpo_account_history", {
                p_subject: a.id, p_before: cursor,
            }).abortSignal(control.signal);
            if (control.signal.aborted) return;
            if (error || !Array.isArray(data)) return setError("History unavailable. Close and refresh the directory.");
            if (!cursor && (data[0]?.id ?? 0) !== a.version) return setError("This account changed. Refresh the directory.");
            setHistory(rows => cursor ? [...rows, ...data] : data);
            setReady(true);
            setMore(data.length === 10);
        }
        void read();
        return () => control.abort();
    }, [a.id, a.version, cursor]);

    async function submit() {
        if (!confirmed || !ready || saving || reason.trim().length < 5) return;
        setSaving(true);
        const result = await supabase.rpc("set_account_access", {
            p_subject: a.id, p_version: a.version, p_enabled: !a.active, p_reason: reason.trim(),
        });
        if (!result.error) return saved();
        setReady(false);
        setSaving(false);
        setError(result.error.code === "PAV01" ? "This account changed. Refresh before trying again." :
            "Change unconfirmed. Close and refresh the directory to check access.");
    }

    return <dialog ref={dialog} aria-labelledby="access-title" onCancel={e => { e.preventDefault(); if (!saving) close(); }}
        className="m-auto max-h-[88dvh] w-[min(94vw,32rem)] max-w-none rounded-3xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
        <header className="flex items-center justify-between gap-2">
            <h2 id="access-title" className="text-xl font-semibold">Account access</h2>
            <button className="rounded-full bg-slate-100 p-2" onClick={close} disabled={saving} aria-label="Close account"><X size={18}/></button>
        </header>
        <p className="mt-3 break-all font-semibold">{a.email}</p>
        <p className="mb-4 text-sm text-slate-600">{roleLabel[a.role]} · {a.active ? "Active" : "Disabled"} · {status(a)}</p>
        {a.role === "tpo" ? <p className="text-sm">Only the institution’s Supabase administrator can change TPO access.</p> :
        !a.active && !restorable ? <p className="text-sm">An administrator must review this account before it can be restored.</p> :
        <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
            <p className="rounded-xl bg-slate-50 p-3 text-sm leading-6">
                {a.active ? "This blocks portal access. Existing applications, documents and deadlines stay in place." :
                    "This restores portal access. Placement suspensions and verification requirements still apply."}
                {a.role === "hr" && (a.active ? " Recruiter approval will be revoked. Review active drives for reassignment." :
                    " Approve this recruiter separately before they can manage drives.")}
            </p>
            <label className="grid gap-1 text-sm font-medium">Reason for the access log
                <textarea className={control} rows={2} required maxLength={400} minLength={5} value={reason}
                    placeholder="Use a short reason without private documents or passwords" onChange={e => setReason(e.target.value)}/>
            </label>
            <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="size-4 accent-indigo-600"/>
                I checked this account against the college roster.
            </label>
            <button className={"rounded-xl p-3 text-sm font-semibold text-white disabled:opacity-50 " + (a.active ? "bg-rose-700" : "bg-indigo-700")}
                disabled={!ready || saving || !confirmed || reason.trim().length < 5}>{saving ? "Saving…" : action}</button>
        </form>}
        {error && <p role="alert" className="mt-3 text-sm text-rose-800">{error}</p>}
        <h3 className="mt-6 border-t border-slate-200 pt-4 font-semibold">Access history</h3>
        {!history.length && !error && <p className="mt-2 text-sm text-slate-600">{ready ? "No access changes recorded." : "Loading history…"}</p>}
        {history.map(event => <article key={event.id} className="mt-3 text-sm wrap-anywhere">
            <strong>{event.enabled ? "Restored" : "Disabled"}</strong> · {new Date(event.recorded_at).toLocaleString("en-IN", {
                dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata",
            })} IST
            <p className="text-slate-600">{event.actor || "Former TPO"}</p>
            <p>{event.reason}</p>
        </article>)}
        {more && <button className={button+" mt-3"} onClick={() => { setMore(false); setCursor(history[history.length-1].id); }}>Older changes</button>}
    </dialog>;
}

export function TpoAccounts({ onRevoke }: { onRevoke: (id: string) => void }) {
    const [query,setQuery] = useState({ search:"",filter:"all",page:0 });
    const [reload,setReload] = useState(0);
    const [result,setResult] = useState<Directory | null>(null);
    const [busy,setBusy] = useState(true);
    const [current,setCurrent] = useState<Account | null>(null);
    const [notice,setNotice] = useState("");
    function change(next: Partial<typeof query>) {
        setBusy(true);
        setQuery(q => ({ ...q, page:0, ...next }));
    }
    function refresh() { setBusy(true); setReload(n => n + 1); }
    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            const { data, error } = await supabase.rpc("tpo_accounts", {
                p_search:query.search.trim(), p_filter:query.filter, p_page:query.page,
            }).abortSignal(controller.signal);
            if (controller.signal.aborted) return;
            setResult(error || !Array.isArray(data?.rows) ? null : data);
            setBusy(false);
        }
        const timer = window.setTimeout(load, query.search ? 240 : 0);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [query, reload]);

    return <section aria-label="Account directory" className="grid min-w-0 gap-5">
        <div className="flex items-start justify-between gap-3">
            <div><h2 className="text-2xl font-bold tracking-tight">Portal accounts</h2>
                <p className="mt-1 text-sm text-slate-600">Review sign-in details and manage student and recruiter access.</p></div>
            <button className={button} onClick={refresh} disabled={busy} aria-label="Refresh accounts"><RefreshCw size={17}/></button>
        </div>
        {result && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([["all","Portal accounts",result.total],["inactive","Disabled",result.inactive],["review","Needs review",result.review],["tpo","Rulebook","v"+result.rulebook]] as const)
                .map(([key,label,value])=>key==="tpo" ?
                <div key={key} className="rounded-2xl bg-indigo-600 p-4 text-white"><span className="text-sm">{label}</span>
                    <p className="mt-1 flex items-center gap-2 text-2xl font-semibold"><ShieldCheck size={23}/>{value}</p></div> :
                <button key={key} aria-pressed={query.filter===key} onClick={()=>change({filter:key,search:""})}
                    className={"rounded-2xl border bg-white p-4 text-left "+(query.filter===key?"border-indigo-500 ring-1 ring-indigo-500":"border-slate-200")}>
                    <span className="text-sm text-slate-600">{label}</span><p className="mt-1 text-2xl font-semibold">{value}</p>
                </button>)}
        </div>}
        {result && result.unlinked>0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
            {result.unlinked} {result.unlinked===1?"login has":"logins have"} no portal role. Dashboard access is blocked. Ask the college administrator to review ownership before linking any records.
        </p>}
        <div className="flex flex-wrap gap-3">
            <input className={control+" min-w-0 flex-auto"} type="search" aria-label="Find accounts" placeholder="Name, USN, email or company"
                maxLength={120} value={query.search} onChange={e=>change({search:e.target.value})}/>
            <select className={control} aria-label="Filter accounts" value={query.filter} onChange={e=>change({filter:e.target.value})}>
                {Object.entries(filters).map(([id,label])=><option value={id} key={id}>{label}</option>)}
            </select>
        </div>
        {notice && <p role="status" className="text-sm font-medium text-emerald-800">{notice}</p>}
        {busy ? <PanelLoading/> : !result ? <p role="alert">Directory unavailable. Refresh or sign in again.</p> :
            <div className="min-w-0 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-4">
                {!result.rows.length && <p className="py-5 text-sm text-slate-600">No matching accounts.</p>}
                {result.rows.map(a=><article key={a.id} className="flex flex-wrap items-center gap-3 py-4">
                    <div className="min-w-0 flex-1 basis-48 wrap-anywhere">
                        <h3 className="font-semibold">{a.name || roleLabel[a.role]} {a.usn && "· "+a.usn}</h3>
                        <p className="text-sm text-slate-600">{a.email}</p>
                        <p className="mt-1 text-xs text-slate-600">{roleLabel[a.role]} · {a.company && a.company+" · "}{status(a)}</p>
                    </div>
                    <span className={"rounded-full px-3 py-1 text-xs font-semibold "+(a.active?"bg-emerald-50 text-emerald-800":"bg-slate-100 text-slate-700")}>
                        {a.active?"Active":"Disabled"}</span>
                    <button className={button} onClick={()=>{ setNotice(""); setCurrent(a); }}>{a.role==="tpo"?"View":"Manage"}</button>
                </article>)}
                <footer className="flex items-center justify-between gap-2 py-3 text-sm">
                    <span>{result.count} matching · Page {query.page+1}</span>
                    <div className="flex gap-1">
                        <button className={button} aria-label="Previous accounts" disabled={!query.page} onClick={()=>change({page:query.page-1})}><ChevronLeft size={17}/></button>
                        <button className={button} aria-label="Next accounts" disabled={(query.page+1)*20>=result.count} onClick={()=>change({page:query.page+1})}><ChevronRight size={17}/></button>
                    </div>
                </footer>
            </div>}
        {current && <AccountReview account={current} close={()=>setCurrent(null)} saved={()=>{
            if(current.role==="hr" && current.active) onRevoke(current.id);
            setNotice((current.active?"Disabled":"Restored")+" access for "+current.email+".");
            setCurrent(null);
            refresh();
        }}/>}
    </section>;
}
