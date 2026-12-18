import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { formatStageTime, fromCampusInput } from "@/lib/application-history";
import { offerDeadlineDefault, pdfPayload } from "@/lib/placement-offers";

type Props = {
    applicant: { id: string; student: { full_name: string; usn: string } | null };
    recruiter: { full_name: string; company_name: string; designation: string };
    job: { title: string; tier: string; ctc_lpa: number; location: string | null };
    onClose: () => void;
    onIssued: () => void;
    stale: boolean;
};

const input = "mt-1.5 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-normal";
const primary = "rounded-lg bg-indigo-600 px-4 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60";
type Review = { file: Blob; url: string; deadline: string; ctc: number };

export function IssueOffer({ applicant, job, recruiter, onClose, onIssued, stale }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [deadline] = useState(() => offerDeadlineDefault(Date.now()));
    const [upload, setUpload] = useState(false);
    const [review, setReview] = useState<Review | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        const element = dialog.current!;
        element.showModal();
        return () => element.close();
    }, []);
    useEffect(() => () => { if (review) URL.revokeObjectURL(review.url); }, [review]);

    async function prepare(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || !applicant.student) return;
        const form = new FormData(event.currentTarget);
        const read = (key: string) => String(form.get(key) ?? "").trim();
        const expires = fromCampusInput(read("deadline"));
        if (!expires || Date.parse(expires) <= Date.now()) return setError("Choose a future deadline in IST.");
        const ctc = Number(read("ctc"));
        if (read("joining") && read("joining") < read("deadline").slice(0, 10)) {
            return setError("The joining date must be on or after the response deadline.");
        }
        setBusy(true);
        setError("");
        try {
            let file: Blob;
            if (upload) {
                const original = form.get("letter");
                if (!(original instanceof File) || original.size > 5 * 1024 * 1024 || await original.slice(0, 5).text() !== "%PDF-") {
                    return setError("Choose a valid PDF up to 5 MB.");
                }
                file = original;
            } else {
                const { generateOfferLetter } = await import("@/lib/offer-letter");
                file = await generateOfferLetter({
                    company: recruiter.company_name, recruiter: recruiter.full_name, designation: recruiter.designation,
                    candidate: applicant.student.full_name, usn: applicant.student.usn, title: job.title, tier: job.tier,
                    ctc, location: read("location"), joining: read("joining"), notes: read("notes"),
                    deadline: expires, prepared: new Date().toISOString(),
                });
            }
            const pdf = file.slice(0, file.size, "application/pdf");
            setReview({ file: pdf, url: URL.createObjectURL(pdf), deadline: expires, ctc });
        } catch {
            setError("Could not prepare this PDF. Check the details and try again.");
        } finally {
            setBusy(false);
        }
    }

    async function issue() {
        if (busy || !review || stale) return;
        if (Date.parse(review.deadline) <= Date.now()) return setError("This deadline has passed. Edit the offer before issuing it.");
        setBusy(true);
        setError("");
        try {
            const { error } = await supabase.rpc("issue_placement_offer", {
                p_application_id: applicant.id, p_ctc: review.ctc,
                p_pdf: await pdfPayload(review.file), p_expires_at: review.deadline,
            });
            if (error) return setError(error.message);
            onIssued();
        } catch {
            setError("Could not confirm issuance. Check Offer history before trying again.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <dialog ref={dialog} aria-label="Issue job offer" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
            className="m-auto max-h-[94dvh] w-[min(94vw,40rem)] max-w-none rounded-2xl bg-white text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
            <div className="space-y-5 p-5 sm:p-7">
                <header>
                    <p className="font-semibold text-indigo-700">{job.title} · {job.tier}</p>
                    <h2 className="my-1 text-2xl font-bold text-slate-950">{review ? "Review offer" : "Issue job offer"}</h2>
                    <p>{applicant.student?.full_name} · {applicant.student?.usn}</p>
                </header>
                {stale && !busy && <div role="alert" className="space-y-3 rounded-lg bg-amber-50 p-4 text-amber-950">
                    <p>This application changed or is unavailable. Review its current stage before preparing another letter.</p>
                    <button type="button" className="font-bold underline" onClick={onClose}>Close draft</button>
                </div>}
                <form onSubmit={prepare} hidden={!!review || stale}>
                    <fieldset disabled={busy || !!review} className="min-w-0 space-y-4 font-medium">
                        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                            {["Generate PDF", "Upload PDF"].map((label, i) => (
                                <button key={label} type="button" aria-pressed={upload === Boolean(i)} onClick={() => { setUpload(Boolean(i)); setError(""); }}
                                    className="rounded-lg px-2 py-2 font-semibold aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm">{label}</button>
                            ))}
                        </div>
                        <div className="grid gap-4 sm:grid-cols-[1fr_1.45fr]">
                            <label className="min-w-0">Annual CTC (LPA)
                                <input name="ctc" type="number" min="0.01" max="999.99" step="0.01" required defaultValue={job.ctc_lpa} className={input} />
                            </label>
                            <label className="min-w-0">Response deadline (IST)
                                <input type="datetime-local" name="deadline" required defaultValue={deadline} className={input} />
                            </label>
                        </div>
                        {upload ? <label className="block">Company letter (PDF up to 5 MB)
                            <input name="letter" type="file" required accept="application/pdf,.pdf" className={input} />
                            <span className="mt-2 block text-xs text-slate-600">Check that the compensation and deadline match your PDF.</span>
                        </label> : <>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <label>Work location<input name="location" maxLength={160} className={input} defaultValue={job.location ?? ""} /></label>
                                <label>Joining date (optional)<input name="joining" type="date" className={input} /></label>
                            </div>
                            <label className="block">Additional terms (optional)
                                <textarea name="notes" rows={3} maxLength={1500} className={input} placeholder="Include any conditions or onboarding instructions." />
                            </label>
                            <p className="text-xs text-slate-600">Issued by {recruiter.full_name} · {recruiter.company_name}</p>
                        </>}
                        <div className="flex flex-wrap justify-end gap-4">
                            <button type="button" onClick={onClose}>Cancel</button>
                            <button className={primary}>{busy ? "Preparing…" : "Review letter"}</button>
                        </div>
                    </fieldset>
                </form>
                {review && !stale && <>
                    <div className="space-y-2 rounded-xl bg-indigo-50 p-4 text-indigo-950">
                        <p className="text-lg font-bold">{review.ctc.toFixed(2)} LPA</p>
                        <p>Respond before {formatStageTime(review.deadline)}</p>
                        <div className="flex flex-wrap gap-4 font-semibold text-indigo-700 underline">
                            <a href={review.url} target="_blank" rel="noopener noreferrer">Preview PDF ↗</a>
                            <a href={review.url} download="offer-letter.pdf">Download PDF</a>
                        </div>
                    </div>
                    <p className="leading-6">Issuing this letter immediately pauses other offers and new applications. Declining or expiry releases the hold. Acceptance permanently closes further applications.</p>
                    <div className="flex flex-wrap items-center justify-end gap-4">
                        <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
                        <button type="button" disabled={busy} onClick={() => { setReview(null); setError(""); }} className="font-semibold text-indigo-700">Edit details</button>
                        <button type="button" disabled={busy} onClick={issue} className={primary}>{busy ? "Issuing…" : "Confirm and issue"}</button>
                    </div>
                </>}
                {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
            </div>
        </dialog>
    );
}
