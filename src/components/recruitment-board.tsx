import { useEffect, useRef, useState, type PointerEvent } from "react";
import { branchOf, canDecide, type Application } from "@/lib/applicant-search";
import { formatInterviewTime, type Interview } from "@/lib/application-history";
import { canMove, columns, groupByStage, moveAction } from "@/lib/recruitment-board";
import { compareSkills } from "@/lib/skill-matching";
import { EvaluationButton } from "./interview-evaluations";
import { InterviewEditor } from "./interview-editor";
import { DocumentDownload } from "./student-document";

type Props = {
    rows: Application[];
    required: string[];
    enabled: boolean;
    selection: Map<string, string>;
    toggle: (app: Application) => void;
    evaluate: (app: Application) => void;
    changeStage: (app: Application, stage: string) => Promise<void>;
    schedule: (app: Application, details: Interview) => Promise<"conflict" | void>;
};

type Drag = { app: Application; pointer: number; x: number; y: number; started: boolean };
const limit = 24;
const nav = "rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50";

export function RecruitmentBoard({ rows, required, enabled, selection, toggle, evaluate, changeStage, schedule }: Props) {
    const lanes = useRef<HTMLDivElement>(null);
    const drag = useRef<Drag | null>(null);
    const ghost = useRef<HTMLDivElement>(null);
    const [moving, setMoving] = useState<Application | null>(null);
    const [over, setOver] = useState("");
    const [editing, setEditing] = useState<Application | null>(null);
    const [saving, setSaving] = useState("");
    const [message, setMessage] = useState("");
    const [limits, setLimits] = useState<Record<string, number>>({});
    const groups = groupByStage(rows);
    const currentEdit = editing && enabled && rows.find(row => row.id === editing.id && row.updated_at === editing.updated_at);

    function cancel() {
        drag.current = null;
        setMoving(null);
        setOver("");
    }

    function stageAt(x: number, y: number) {
        const lane = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-lane]");
        return lane && lanes.current?.contains(lane) ? lane.dataset.lane ?? "" : "";
    }

    useEffect(() => {
        if (!moving) return;
        const escape = (event: KeyboardEvent) => { if (event.key === "Escape") cancel(); };
        // Follow the pointer across a wide drive without requiring a second hand
        // on the scrollbar. Only scroll while near the edge of the board.
        const timer = window.setInterval(() => {
            const point = drag.current;
            const board = lanes.current;
            if (!point || !board) return;
            const box = board.getBoundingClientRect();
            if (point.y < box.top || point.y > box.bottom) return;
            const dx = point.x - box.left < 50 ? -16 : box.right - point.x < 50 ? 16 : 0;
            if (dx) {
                board.scrollLeft += dx;
                setOver(stageAt(point.x, point.y));
            }
        }, 24);
        window.addEventListener("keydown", escape);
        window.addEventListener("blur", cancel);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener("keydown", escape);
            window.removeEventListener("blur", cancel);
        };
    }, [moving]);

    async function move(app: Application, stage: string) {
        if (!enabled || saving || app.status === stage || !stage) return;
        const action = moveAction(app, stage);
        if (!rows.some(row => row.id === app.id && row.updated_at === app.updated_at)) {
            return setMessage("This application changed. Review the latest stage and try again.");
        }
        if (!action) return setMessage("That move is unavailable. Check the applicant’s stage and placement status.");
        setMessage("");
        setEditing(null);
        if (action === "schedule") return setEditing(app);
        const name = app.student?.full_name;
        const label = columns.find(([key]) => key === stage)?.[1];
        if (action === "confirm" && !window.confirm("Move " + name + " to " + label + "?" +
            (app.interview_at ? " This clears the scheduled interview." : "") + " The student will see this change.")) return;
        setSaving(app.id);
        try {
            await changeStage(app, stage);
        } finally {
            setSaving("");
        }
    }

    function start(event: PointerEvent, app: Application) {
        const target = event.target as HTMLElement;
        if (!enabled || saving || !canMove(app) || event.button !== 0 || !event.isPrimary ||
            target.closest("button, input, select, a, label") ||
            (event.pointerType === "touch" && !target.closest("[data-grip]"))) return;
        lanes.current?.setPointerCapture(event.pointerId);
        drag.current = { app, pointer: event.pointerId, x: event.clientX, y: event.clientY, started: false };
    }

    function track(event: PointerEvent) {
        const d = drag.current;
        if (!d || event.pointerId !== d.pointer) return;
        if (!d.started && Math.hypot(event.clientX - d.x, event.clientY - d.y) < 5) return;
        d.started = true;
        d.x = event.clientX;
        d.y = event.clientY;
        setMoving(d.app);
        setOver(stageAt(d.x, d.y));
        if (ghost.current) ghost.current.style.transform = "translate(" + (d.x + 12) + "px," + (d.y + 12) + "px)";
    }

    function drop(event: PointerEvent) {
        const d = drag.current;
        if (event.pointerId !== d?.pointer) return;
        cancel();
        if (d.started) void move(d.app, stageAt(event.clientX, event.clientY));
    }

    return (
        <section aria-label="Recruitment board" className="bg-slate-50 text-slate-700">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-3 text-xs sm:px-6">
                <p className="mr-auto leading-5">Drag a card or choose <strong>Move to</strong>. On touchscreens, drag the dotted handle.</p>
                <select aria-label="Jump to stage" value="" className={nav} onChange={e => {
                    const lane = lanes.current?.querySelector<HTMLElement>('[data-lane="' + e.target.value + '"]');
                    lane?.scrollIntoView({ block: "nearest", inline: "start" });
                }}>
                    <option value="" disabled>Jump to stage</option>
                    {groups.map(g => <option key={g.stage} value={g.stage}>{g.label} ({g.rows.length})</option>)}
                </select>
                <button type="button" className={nav} aria-label="Previous columns" onClick={() => lanes.current?.scrollBy({ left: -284, behavior: "smooth" })}>←</button>
                <button type="button" className={nav} aria-label="Next columns" onClick={() => lanes.current?.scrollBy({ left: 284, behavior: "smooth" })}>→</button>
            </div>
            <p aria-live="polite" className="bg-indigo-50 text-indigo-900 empty:hidden px-5 py-2 text-sm">
                {saving ? "Updating application…" : editing && !currentEdit ? "The application changed. Review the current stage before scheduling." : message}
            </p>
            <div ref={lanes} tabIndex={0} aria-label="Stage columns" onPointerMove={track} onPointerUp={drop}
                onLostPointerCapture={cancel} onPointerCancel={cancel}
                className="flex gap-3 overflow-x-auto overscroll-x-contain p-3 outline-indigo-500 sm:p-4">
                {groups.map(({ stage, label, color, rows: cards }) => {
                    const allowed = moving && moveAction(moving, stage);
                    const highlight = moving && over === stage && moving.status !== stage;
                    const count = limits[stage] ?? limit;
                    return (
                        <section key={stage} data-lane={stage} aria-label={label}
                            className={"flex min-h-72 w-[min(17rem,75vw)] shrink-0 flex-col rounded-xl border p-2 transition-colors " +
                                (highlight ? allowed ? "border-indigo-500 bg-indigo-100 ring-2 ring-indigo-200" : "border-rose-300 bg-rose-50" : "border-slate-200 bg-slate-100")}>
                            <div className="flex items-center gap-2 px-1.5 py-2.5">
                                <span className={"size-2.5 rounded-full " + color} />
                                <h4 className="mr-auto font-bold text-slate-900">{label}</h4>
                                <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-bold tabular-nums">{cards.length}</span>
                            </div>
                            <div className="max-h-[62vh] space-y-2.5 overflow-y-auto p-0.5">
                                {!cards.length && <p className="rounded-lg border border-dashed border-slate-300 px-2 py-7 text-center text-xs text-slate-600">
                                    {highlight && allowed ? "Drop here" : stage === "offered" ? "Drop here to prepare a letter" : "No applicants"}
                                </p>}
                                {cards.slice(0, count).map(app => {
                                    const student = app.student;
                                    const editable = enabled && canMove(app);
                                    const matched = compareSkills(required, student?.extracted_skills_text ?? "").matched;
                                    return (
                                        <article key={app.id} aria-label={student?.full_name ?? "Unavailable applicant"}
                                            onPointerDown={e => start(e, app)}
                                            className={"space-y-3 rounded-xl border border-slate-200 bg-white p-3 text-xs leading-5 shadow-sm [overflow-wrap:anywhere] " +
                                                (moving?.id === app.id ? "opacity-40" : editable ? "cursor-grab select-none hover:border-indigo-300" : "")}>
                                            <div className="flex items-start gap-2">
                                                {editable && <span data-grip="" aria-hidden="true" className="-ml-2 -mt-1 touch-none p-1.5 text-slate-500">
                                                    <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor">
                                                        {[3,9,15].map(y => <g key={y}><circle cx="3" cy={y} r="1.6" /><circle cx="9" cy={y} r="1.6" /></g>)}
                                                    </svg>
                                                </span>}
                                                <div className="mr-auto min-w-0">
                                                    <h5 className="text-sm font-bold text-slate-950">{student?.full_name ?? "Profile unavailable"}</h5>
                                                    <p className="text-slate-500">{student?.usn}</p>
                                                </div>
                                                {editable && canDecide(app, "rejected") && <input type="checkbox" className="mt-1 size-4 shrink-0 cursor-pointer accent-indigo-600"
                                                    aria-label={"Select " + student?.full_name + " " + student?.usn}
                                                    checked={selection.get(app.id) === app.updated_at} onChange={() => toggle(app)} />}
                                            </div>
                                            <div>
                                                <div className="flex flex-wrap items-center justify-between gap-1 font-semibold">
                                                    <span className="rounded-md bg-indigo-50 px-2 py-1 text-indigo-800">{app.match_score == null ? "Match unavailable" : app.match_score + "% AI match"}</span>
                                                    <span>CGPA {student?.cgpa ?? "—"}</span>
                                                </div>
                                                <p className="mt-1.5">{branchOf(app)}</p>
                                                {!!required.length && <p className="text-slate-600">{matched.length}/{required.length} skills matched{matched.length > 0 && " · " + matched.join(", ")}</p>}
                                            </div>
                                            {app.interview_at && <div className="rounded-lg bg-violet-50 p-2 font-medium text-violet-950">
                                                <p>{app.interview_round}</p>
                                                <p>{formatInterviewTime(app.interview_at, app.interview_end_at)}</p>
                                                <p>{app.interview_location}</p>
                                            </div>}
                                            {enabled && <DocumentDownload field="resume_url" path={student?.resume_url ?? null} />}
                                            <EvaluationButton onClick={() => evaluate(app)} />
                                            {editable && <>
                                                {student && (student.is_placed || student.has_pending_offer) &&
                                                    <p className="text-amber-900">{student.is_placed ? "Already placed" : "Another offer is pending"}</p>}
                                                <div className="flex items-center gap-2 border-t border-slate-100 pt-2">
                                                    <select aria-label={"Move " + student?.full_name + " to"} disabled={!!saving}
                                                        className="min-w-0 flex-1 cursor-pointer rounded-lg border border-slate-300 bg-white px-2 py-2 font-semibold text-slate-800"
                                                        value="" onChange={e => void move(app, e.target.value)}>
                                                        <option value="" disabled>Move to…</option>
                                                        {columns.filter(([key]) => moveAction(app, key)).map(([key, name]) =>
                                                            <option key={key} value={key}>{key === "offered" ? "Issue offer" : name}</option>)}
                                                    </select>
                                                    {stage === "interviewing" && <button type="button" className="font-semibold text-indigo-700"
                                                        onClick={() => setEditing(app)}>{app.interview_at ? "Edit time" : "Schedule"}</button>}
                                                </div>
                                            </>}
                                        </article>
                                    );
                                })}
                                {cards.length > count && <button type="button" className={nav + " w-full"}
                                    onClick={() => setLimits(prev => ({ ...prev, [stage]: count + limit }))}>Show more ({cards.length - count})</button>}
                            </div>
                        </section>
                    );
                })}
            </div>
            <div ref={ghost} aria-hidden="true" className={"pointer-events-none fixed left-0 top-0 z-50 max-w-56 rounded-xl border border-indigo-300 bg-white px-4 py-3 font-semibold text-slate-900 shadow-lg " + (moving ? "" : "hidden")}>
                {moving?.student?.full_name}
            </div>
            {currentEdit && <InterviewEditor key={currentEdit.updated_at} interview={currentEdit} name={currentEdit.student?.full_name}
                onDismiss={() => setEditing(null)} onSave={async details => {
                    const result = await schedule(currentEdit, details);
                    if (result !== "conflict") setEditing(null);
                    return result;
                }} />}
        </section>
    );
}
