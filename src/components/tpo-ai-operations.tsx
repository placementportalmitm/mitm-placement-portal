"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle, Clock3, Coins, Gauge, Layers, Pause, Play, RefreshCw, ShieldCheck, ThumbsUp } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { byDay, features, latency, money, ratio, summarize, tools, warnings,
    type Limits, type Operations, type Settings, type Tool, type Usage } from "@/lib/ai-operations";
import { PanelLoading } from "./panel-loading";

type Update = Limits | { feature: Tool; paused: boolean };
const card = "min-w-0 rounded-3xl border border-slate-200/90 bg-white p-4 shadow-sm sm:p-6";
const button = "inline-flex min-h-10 shrink-0 whitespace-nowrap items-center justify-center gap-2 rounded-xl bg-indigo-50 px-3 text-sm font-semibold text-indigo-800 transition hover:bg-indigo-100 disabled:opacity-60";
const field = "min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900";
const hint = "text-xs leading-5 text-slate-500";
const num = (n: number) => n.toLocaleString("en-IN");
const date = (s: string) => new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const time = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function Trend({ data, selected, choose }: { data: Operations; selected: string; choose: (day: string) => void }) {
    const [unit, setUnit] = useState<"attempts" | "usd">("attempts");
    const [over, setOver] = useState("");
    const days = byDay(data);
    const peak = Math.max(...days.map(d => d[unit]));
    const point = days.find(d => d.day === (over || selected)) ?? days.filter(d => d.day <= data.today).at(-1)!;
    return <article className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-bold">Daily activity</h3>
            <div className="flex rounded-xl bg-slate-100 p-1">
                {(["attempts","usd"] as const).map(key => <button key={key} aria-pressed={key===unit}
                    className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm"
                    onClick={() => setUnit(key)}>{key==="usd" ? "Cost" : "Calls"}</button>)}
            </div>
        </div>
        <p className="my-4 text-sm tabular-nums text-slate-600">{date(point.day)} · <b>{num(point.attempts)} calls</b> · {money(point.usd)} · {num(point.avoided)} reused</p>
        <div className="relative flex h-36 items-stretch border-y border-slate-100 bg-[linear-gradient(to_bottom,#eef2ff_1px,transparent_1px)] bg-[size:100%_33.333%]" onMouseLeave={()=>setOver("")}>
            {!peak && <span className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-sm text-slate-500">
                {unit==="usd" ? "No estimated spend this month" : "No provider calls recorded this month"}</span>}
            {days.map(d => <button key={d.day} disabled={d.day > data.today || d.day < data.settings.since}
                className="group flex min-w-0 flex-1 items-end justify-center rounded-t-lg hover:enabled:bg-indigo-50" aria-pressed={selected===d.day}
                aria-label={date(d.day) + ", " + d.attempts + " calls, " + money(d.usd)}
                onMouseEnter={()=>setOver(d.day)} onFocus={()=>setOver(d.day)} onBlur={()=>setOver("")}
                onClick={()=>choose(d.day)}>
                <span className="w-3/4 rounded-t-md bg-indigo-400 transition-all group-hover:bg-indigo-600 group-aria-pressed:bg-indigo-800 group-disabled:bg-slate-100"
                    style={{ height: d[unit] ? Math.max(4,d[unit]/peak*100)+"%" : "2px" }}/>
            </button>)}
        </div>
        <div className={"mt-2 flex justify-between "+hint}>{[1, 8, 15, 22, days.length].map(day=><span key={day}>{day}</span>)}</div>
        <p className={hint}>Select a day to see its totals. The chart always shows the full month.</p>
    </article>;
}

function Breakdown({ rows, paused }: { rows: Usage[]; paused: Tool[] }) {
    const all = features.map(feature => ({ feature, ...summarize(rows.filter(r=>r.feature===feature)) }))
        .sort((a,b)=>b.attempts-a.attempts || b.avoided-a.avoided);
    return <section className={card}>
        <h3 className="text-lg font-bold">Feature breakdown</h3>
        <p className={hint}>Calls include retrieval, generation and retries. Open a feature for tokens, failures and student feedback.</p>
        <div className="mt-4 divide-y divide-slate-100">
            {all.map(r=><details className="group" key={r.feature}>
                <summary className="grid cursor-pointer grid-cols-[1fr_auto] items-center gap-2 py-3 text-sm tabular-nums lg:grid-cols-[minmax(11rem,2fr)_1fr_1fr_1fr_1fr]">
                    <span className="font-semibold"><span aria-hidden className="mr-2 inline-block text-indigo-600 transition-transform group-open:rotate-90">›</span>{tools[r.feature]}
                        {paused.includes(r.feature) && <span className="ml-2 rounded-full bg-amber-50 px-2 py-1 text-xs text-amber-900">Paused</span>}</span>
                    <span>{num(r.attempts)} {r.attempts===1?"call":"calls"}</span>
                    <span>{num(r.tokens)} tokens</span>
                    <span className="text-right lg:text-left">{money(r.usd)}</span>
                    <span className="hidden text-right text-slate-600 lg:block">{r.successRate} {r.attempts ? "success" : ""}</span>
                </summary>
                <div className="mb-4 grid gap-3 rounded-xl bg-slate-50 p-4 text-xs leading-5 text-slate-700 sm:grid-cols-2 lg:grid-cols-3">
                    <p><b>Tokens</b><br/>{num(r.input_tokens)} input · {num(r.output_tokens)} output<br/>{num(r.approx_tokens)} estimated input</p>
                    <p><b>Reliability</b><br/>{r.successes} successful · {r.failures} failed ({r.failureRate})<br/>{latency(r.average)} average · {r.timeouts} timed out</p>
                    <p><b>Reuse</b><br/>{r.hits} cached · {r.shared} shared<br/>{money(r.saved)} estimated savings</p>
                    <p><b>Access</b><br/>{r.limited} user limits · {r.pauses} paused<br/>{r.quota} quota errors · {r.cooldown} cooldowns</p>
                    <p><b>Reporting</b><br/>{r.unpriced} unpriced attempts<br/>{r.unavailable} access checks unavailable</p>
                    <p><b>Student feedback</b><br/>{r.helpful} helpful · {r.unhelpful} unhelpful<br/>{r.votes ? r.satisfaction + " helpful" : "No votes yet"}</p>
                </div>
            </details>)}
        </div>
    </section>;
}

function Analytics({ data, month }: { data: Operations; month: (m:string)=>void }) {
    const [selected, select] = useState("");
    const day = selected && selected.startsWith(data.month.slice(0,7)) ? selected : "";
    const rows = day ? data.rows.filter(r=>r.day===day) : data.rows;
    const total = summarize(rows);
    const rate = data.settings.inr_rate;
    const tiles = [
        { name: "Provider calls", value: num(total.attempts), sub: num(total.tokens)+" tokens · "+num(total.approx_tokens)+" estimated", icon: Activity },
        { name: "Estimated cost", value: money(total.usd), sub: money(total.usd*rate,true)+" at ₹"+rate+" per USD", icon: Coins },
        { name: "Success rate", value: total.successRate, sub: total.failures+" failed"+(total.attempts ? " · "+total.failureRate+" failure rate" : ""), icon: Gauge },
        { name: "Average response", value: latency(total.average), sub: total.timeouts+" timeouts · "+total.limited+" usage limits", icon: Clock3 },
    ];
    return <>
        <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">Month
                <input className={field} type="month" min={data.settings.since.slice(0,7)} max={data.today.slice(0,7)}
                    value={data.month.slice(0,7)} onChange={e=>{if(e.target.value&&e.target.validity.valid){select("");month(e.target.value+"-01");}}}/>
            </label>
            <div className="flex flex-wrap gap-2">
                <button className={button+" aria-pressed:bg-indigo-700 aria-pressed:text-white"} aria-pressed={!day} onClick={()=>select("")}>Full month</button>
                {data.today.startsWith(data.month.slice(0,7)) && <button className={button+" aria-pressed:bg-indigo-700 aria-pressed:text-white"} aria-pressed={day===data.today} onClick={()=>select(data.today)}>Today</button>}
                {day && <span className="self-center text-sm font-semibold text-indigo-800">{date(day)}</span>}
            </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
            {tiles.map(({name,value,sub,icon:Icon},i)=><article key={name} className={"min-w-0 rounded-2xl border p-3 sm:rounded-3xl sm:p-5 "+(i===1?"border-indigo-900 bg-gradient-to-br from-indigo-950 to-indigo-700 text-white":"border-slate-200 bg-white")}>
                <div className="flex items-center justify-between gap-1 text-xs font-semibold sm:text-sm">{name}<Icon size={18} className={i===1?"hidden text-indigo-200 sm:block":"hidden text-indigo-600 sm:block"}/></div>
                <p className="my-2 break-words text-lg font-bold sm:text-2xl tracking-tight tabular-nums">{value}</p>
                <p className={i===1?"text-xs leading-5 text-indigo-100":hint}>{sub}</p>
            </article>)}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(17rem,1fr)]">
            <Trend data={data} selected={day} choose={select}/>
            <article className={card+" space-y-4"}>
                <h3 className="flex items-center gap-2 font-bold"><Layers size={18} className="text-indigo-600"/>Cache & reuse</h3>
                <div className="flex flex-wrap justify-between gap-2 text-sm"><b>{total.reuseRate} reused</b><span>{total.hitRate} cache hits</span></div>
                <div className="flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                    {[total.hits,total.shared].map((n,i)=><div key={i} className={i?"bg-teal-500":"bg-indigo-600"} style={{width:100*n/(total.attempts+total.avoided||1)+"%"}}/>)}
                </div>
                <p className="text-sm"><b className="text-indigo-700">{total.hits} cached</b> · <b className="text-teal-700">{total.shared} shared</b><br/>
                    {money(total.saved)} ({money(total.saved*rate,true)}) estimated savings</p>
                <div className="border-t border-slate-100 pt-4">
                    <h3 className="flex items-center gap-2 font-bold"><ThumbsUp size={18} className="text-indigo-600"/>Student feedback</h3>
                    <p className="mt-2 text-sm">{total.votes ? total.satisfaction+" helpful · "+total.helpful+" of "+total.votes+" votes" : "No ratings in this period yet."}</p>
                </div>
            </article>
        </div>
        <section className={card}>
            <h3 className="font-bold">Current spending alerts</h3>
            <p className={hint}>College-wide estimates for {date(data.today)}. Warnings start at 80% and stay visible when reviewing earlier periods.</p>
            <div className="mt-4 grid gap-5 sm:grid-cols-2">
                {(["day","month"] as const).map(period=>{
                    const cost=data.current[period];
                    const limit=period==="day" ? data.settings.day_usd : data.settings.month_usd;
                    return <div key={period}>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-sm">
                            <b>{period==="day"?"Today":"This month"} · {ratio(cost,limit)}</b>
                            <span>{money(cost)} of {money(limit)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                            <div className={"h-full rounded-full "+(cost>=limit?"bg-rose-500":cost>=limit*0.8?"bg-amber-500":"bg-indigo-600")} style={{width:Math.min(100,100*cost/limit)+"%"}}/>
                        </div>
                    </div>;
                })}
            </div>
        </section>
        <Breakdown rows={rows} paused={data.settings.paused}/>
        <p className={hint}>Tracking began {data.settings.since} · India time. Provider success measures valid Gemini responses, independent of student ratings.
            Reuse compares saved calls with upstream attempts plus saved calls. Estimates use <a className="underline" href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noreferrer">standard Gemini prices</a> and the current planning rate.
            Embeddings without counts use roughly four characters per token. {total.unpriced} unpriced attempts excluded. Billing can differ.</p>
    </>;
}
const inputs: [keyof Limits,string,number,number,number][] = [
    ["minute_limit","Calls per minute",1,120,1], ["day_limit","Calls per 24 hours",1,5000,1],
    ["parallel_limit","Simultaneous calls",1,12,1], ["day_usd","Daily alert (USD)",0.0001,100000,0.0001],
    ["month_usd","Monthly alert (USD)",0.0001,100000,0.0001], ["inr_rate","INR per USD",1,1000,0.001],
];
function Controls({ settings, save, busy }: { settings: Settings; save: (update: Update)=>void; busy:boolean }) {
    const [confirm, setConfirm] = useState<Tool | null>(null);
    const [invalid, setInvalid] = useState("");
    return <>
        <form className={card} onSubmit={e=>{
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const next = Object.fromEntries(inputs.map(([key])=>[key,Number(form.get(key))])) as Limits;
            if(next.parallel_limit>next.minute_limit || next.minute_limit>next.day_limit) return setInvalid("Simultaneous calls must fit within the minute limit, and the minute limit within the daily limit.");
            if(next.month_usd<next.day_usd) return setInvalid("Set the monthly alert at least as high as the daily alert.");
            setInvalid("");
            save(next);
        }}>
            <h3 className="text-lg font-bold">Usage limits & spending alerts</h3>
            <p className="mt-1 text-sm leading-6 text-slate-600">Call limits apply to every account across all AI features. One action can use several calls. Reused results are free.
                Spending alerts appear here at 80% and 100% of college-wide thresholds. They do not stop requests.</p>
            <div className="my-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {inputs.map(([key,name,min,max,step])=><label key={key} className="grid gap-2 text-sm font-semibold">{name}
                    <input className={field} name={key} required type="number" min={min} max={max} step={step} defaultValue={settings[key]}/>
                </label>)}
            </div>
            {invalid && <p role="alert" className="mb-3 text-sm text-rose-800">{invalid}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <button className="rv-primary" type="submit" disabled={busy}>Save limits & alerts</button>
                <p className={hint}>Planning rate set manually · Updated {time(settings.changed_at)} IST</p>
            </div>
        </form>
        <section className={card}>
            <h3 className="text-lg font-bold">Feature controls</h3>
            <p className="mb-3 text-sm leading-6 text-slate-600">Pausing blocks new Gemini calls and cached results for everyone. Work already running can finish. Saved work and local alternatives stay available.</p>
            <div className="divide-y divide-slate-100">{features.map(feature=>{
                const paused = settings.paused.includes(feature);
                const action = paused ? "Resume" : "Pause";
                const Icon = paused ? Play : Pause;
                return <div key={feature} className="py-3">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2"><b className="text-sm">{tools[feature]}</b>
                            <span className={"rounded-full px-2 py-1 text-xs font-medium "+(paused?"bg-amber-50 text-amber-900":"bg-emerald-50 text-emerald-800")}>{paused?"Paused":"Enabled"}</span></div>
                        <button className={button} disabled={busy} onClick={()=>setConfirm(feature)} aria-label={action+" "+tools[feature]}><Icon size={15}/>{action}</button>
                    </div>
                    {confirm===feature && <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">
                        <span>{action} {tools[feature]} for all users?</span>
                        <button className="rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white" disabled={busy}
                            onClick={()=>save({feature,paused:!paused})}>Confirm {action.toLowerCase()}</button>
                        <button className="px-2 py-2 font-semibold underline" disabled={busy} onClick={()=>setConfirm(null)}>Cancel</button>
                    </div>}
                </div>;
            })}</div>
        </section>
    </>;
}

export function AiOperations() {
    const [data,setData] = useState<Operations | null>(null);
    const [controls,setControls] = useState(false);
    const [error,setError] = useState("");
    const [notice,setNotice] = useState("");
    const [busy,setBusy] = useState(false);
    const status = useRef<HTMLDivElement>(null);
    useEffect(()=>{
        if(notice || error) status.current?.scrollIntoView({block:"center"});
    },[notice,error]);
    const pending = useRef<AbortController | null>(null);
    const month = data?.month ?? null;
    async function load(period: string | null, change?: Update, revision?: number, quiet = false) {
        if (pending.current) return;
        const request = new AbortController();
        pending.current = request;
        if(!quiet){setBusy(true); setNotice("");}
        try {
            const {data: result,error: problem} = await supabase.rpc("ai_operations",{
                p_month:period, p_revision: revision ?? null, p_change:change ?? null,
            }).abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(12000)]));
            if(request.signal.aborted) return;
            if(problem?.code==="42501") { setData(null); return setError("Only active, approved placement officers can view this dashboard."); }
            if(problem?.code==="PT409") return setError("Another officer changed the settings. Refresh before trying again.");
            if(problem || !result?.settings || !Array.isArray(result.rows)) throw Error();
            setData(result); setError("");
            if(change) setNotice("feature" in change ? tools[change.feature]+(change.paused?" paused.":" resumed.") : "Usage limits and alerts saved.");
        } catch {
            if(!request.signal.aborted) setError(change ? "Could not confirm the change. Refresh before trying again." : "Could not update usage. Refresh to try again.");
        } finally {
            if(pending.current===request){pending.current=null; setBusy(false);}
        }
    }
    useEffect(()=>{
        const initial = setTimeout(() => void load(null), 0);
        return ()=>{clearTimeout(initial);pending.current?.abort(); pending.current=null;};
    },[]);
    useEffect(()=>{
        if(controls || !month) return;
        const timer = setInterval(()=>{if(!document.hidden) void load(month,undefined,undefined,true);},60000);
        return ()=>clearInterval(timer);
    },[controls,month]);
    const alerts = data ? warnings(data) : [];
    return <>
        <div className="rv-page-title">
            <div><h2>AI Operations</h2><p>Gemini usage across Recruvia · India time</p></div>
            <button className={button} disabled={busy} onClick={()=>void load(month)}><RefreshCw size={16} className={busy?"animate-spin":""}/>Refresh</button>
        </div>
        <div ref={status} className="empty:hidden">
        {error && <p role="alert" className="rounded-2xl bg-rose-50 p-4 text-sm text-rose-900">{error}</p>}
        {notice && <p role="status" className="rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-900">{notice}</p>}
        </div>
        {!data && !error && <PanelLoading/>}
        {data && <>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex rounded-2xl border border-slate-200 bg-white p-1 shadow-sm">
                    {["Overview","Controls"].map((name,i)=>{const Icon = i ? ShieldCheck : Activity;return <button key={name}
                        aria-pressed={controls===!!i} disabled={busy} onClick={()=>{setControls(!!i);setNotice("");}}
                        className="flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-600 transition aria-pressed:bg-indigo-600 aria-pressed:text-white">
                        <Icon size={16}/>{name}</button>;})}
                </div>
                <span className={hint}>{data.current.last_event ? "Latest activity · "+time(data.current.last_event) : "No activity yet this month"} · {data.settings.paused.length} paused</span>
            </div>
            {alerts.length>0 && <aside role="status" className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <AlertTriangle size={18} className="mt-0.5 shrink-0"/><div><b>Current alerts · {date(data.today)}</b>
                {alerts.map(a=><p key={a} className="mt-1">{a}</p>)}</div>
            </aside>}
            {controls ? <Controls key={data.settings.revision} settings={data.settings} save={change=>void load(month,change,data.settings.revision)} busy={busy}/>
                : <Analytics data={data} month={m=>void load(m)}/>}
        </>}
    </>;
}
