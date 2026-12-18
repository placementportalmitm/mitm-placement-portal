import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { offerFields, offerStatus, type Offer } from "@/lib/placement-offers";
import { formatStageTime } from "@/lib/application-history";
import { useDriveClock } from "@/lib/use-drive-clock";

const badge = {
    Accepted: "bg-emerald-100 text-emerald-900",
    Pending: "bg-amber-100 text-amber-900",
    Declined: "bg-rose-100 text-rose-900",
    Expired: "bg-slate-100 text-slate-700",
};
const button = "rounded-lg border border-indigo-200 bg-white px-4 py-2 font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50";

type CardProps = {
    offer: Offer;
    now: number;
    candidate?: string;
    responding?: boolean;
    onRespond?: (id: string, accept: boolean) => void;
};

export function OfferCard({ offer, now, candidate, onRespond, responding }: CardProps) {
    const status = offerStatus(offer, now);
    const [downloading, setDownloading] = useState(false);
    const [error, setError] = useState(false);

    async function download() {
        setDownloading(true);
        setError(false);
        try {
            const { data, error } = await supabase.rpc("read_offer_letter", { p_offer_id: offer.id });
            if (error || !data) throw new Error();
            const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
            const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
            const link = document.createElement("a");
            link.href = url;
            link.download = "offer-" + offer.id.slice(0, 8) + ".pdf";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch {
            setError(true);
        } finally {
            setDownloading(false);
        }
    }

    return (
        <article className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
                <h3 className="mr-auto break-words text-lg font-bold text-slate-950">{candidate || offer.company_at_issue || "Campus placement"}</h3>
                <span className={"rounded-full px-3 py-1 text-xs font-semibold " + badge[status]}>{status}</span>
            </div>
            <p className="mt-1 font-medium text-indigo-800">{offer.jobs?.title ?? "Campus drive"} · {offer.offered_ctc} LPA · <span className="uppercase">{offer.tier}</span></p>
            <dl className="my-4 grid gap-3 border-y border-slate-100 py-4 sm:grid-cols-3">
                <Stamp label="Issued" date={offer.issued_at} />
                <Stamp label={status === "Pending" ? "Respond before" : "Response deadline"} date={offer.expires_at} />
                {offer.responded_at && <Stamp label={status} date={offer.responded_at} />}
                {offer.expired_at && <Stamp label="Expiry recorded" date={offer.expired_at} />}
            </dl>
            <div className="flex flex-wrap items-center gap-3">
                <button type="button" disabled={downloading} onClick={download} className={button + " mr-auto"}>
                    {downloading ? "Preparing…" : "Download letter (PDF)"}
                </button>
                {onRespond && status === "Pending" && <>
                    <button type="button" disabled={responding} onClick={() => onRespond(offer.id, false)}
                        className="rounded-lg px-4 py-2 font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Decline</button>
                    <button type="button" disabled={responding} onClick={() => onRespond(offer.id, true)}
                        className="rounded-lg bg-emerald-700 px-5 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">Accept</button>
                </>}
            </div>
            {error && <p role="alert" className="mt-2 text-rose-800">Offer letter unavailable. Try again or contact the placement office.</p>}
        </article>
    );
}

function Stamp({ label, date }: { label: string; date: string }) {
    return <div>
        <dt className="text-xs font-medium text-slate-500">{label}</dt>
        <dd className="mt-1 font-semibold"><time dateTime={date}>{formatStageTime(date)}</time></dd>
    </div>;
}

type Receipt = Offer & { students: { full_name: string; usn: string } | null };
const pageSize = 20;

export function HROfferHistory({ recruiterId, onBack }: { recruiterId: string; onBack: () => void }) {
    const [page, setPage] = useState(0);
    const [refresh, setRefresh] = useState(0);
    const [receipts, setReceipts] = useState<Receipt[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [now] = useDriveClock((receipts ?? []).map(o => ({ deadline: o.expires_at })));

    useEffect(() => {
        const request = new AbortController();
        const start = page * pageSize;
        void supabase.from("placement_offers").select(offerFields + ", students(full_name, usn)")
            .eq("issued_by", recruiterId).order("issued_at", { ascending: false }).order("id")
            .range(start, start + pageSize).abortSignal(request.signal)
            .then(({ data, error }) => {
                if (request.signal.aborted) return;
                setFailed(Boolean(error));
                setReceipts((data ?? []) as unknown as Receipt[]);
            });
        return () => request.abort();
    }, [page, recruiterId, refresh]);

    function load(index: number) {
        setReceipts(null);
        setFailed(false);
        setPage(index);
        setRefresh(n => n + 1);
    }

    return (
        <section aria-label="Offer history" className="space-y-4 text-sm text-slate-700">
            <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={onBack} className="font-semibold text-indigo-700">← Back to drives</button>
                <h2 className="mr-auto text-xl font-bold text-slate-950">Offer history</h2>
                <button type="button" className={button} disabled={!receipts} onClick={() => load(page)}>Refresh</button>
            </div>
            {failed ? <p role="alert">Couldn’t load offers. Select Refresh to try again.</p>
                : !receipts ? <p role="status">Loading offers…</p>
                : !receipts.length ? <p>No offers issued yet.</p>
                : receipts.slice(0, pageSize).map(o => <OfferCard key={o.id} offer={o} now={now}
                    candidate={o.students ? o.students.full_name + " · " + o.students.usn : "Applicant"} />)}
            {(page > 0 || (receipts?.length ?? 0) > pageSize) && (
                <div className="flex items-center justify-end gap-3">
                    <button type="button" className={button} disabled={!page || !receipts} onClick={() => load(page - 1)}>Previous</button>
                    Page {page + 1}
                    <button type="button" className={button} disabled={!receipts || receipts.length <= pageSize} onClick={() => load(page + 1)}>Next</button>
                </div>
            )}
        </section>
    );
}
