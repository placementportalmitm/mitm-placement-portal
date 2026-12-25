"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, CircleAlert, X } from "lucide-react";
import { usePathname } from "next/navigation";

type Notice = { message: string; kind: "success" | "error" };
type Notify = (message: string, kind?: Notice["kind"]) => void;
const Feedback = createContext<Notify | null>(null);

export function useFeedback() {
    const notify = useContext(Feedback);
    if (!notify) throw new Error("Missing dashboard feedback provider");
    return notify;
}

export function PortalFeedback({ children }: { children: ReactNode }) {
    return <FeedbackScope key={usePathname()}>{children}</FeedbackScope>;
}

function FeedbackScope({ children }: { children: ReactNode }) {
    const [notice, setNotice] = useState<Notice | null>(null);
    const notify = useCallback<Notify>((message, kind = "error") => setNotice({ message, kind }), []);
    useEffect(() => {
        if (notice?.kind !== "success") return;
        const timeout = window.setTimeout(() => setNotice(null), 7000);
        return () => window.clearTimeout(timeout);
    }, [notice]);

    return <Feedback.Provider value={notify}>
        {children}
        {notice && <aside className="rv-notice" data-kind={notice.kind}>
            {notice.kind === "error" ? <CircleAlert size={21} aria-hidden /> : <CheckCircle2 size={21} aria-hidden />}
            <p role={notice.kind === "error" ? "alert" : "status"}>{notice.message}</p>
            <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)}><X size={18}/></button>
        </aside>}
    </Feedback.Provider>;
}

export function OfferConfirmation({ accept, cancel, confirm }: {
    accept: boolean;
    cancel: () => void;
    confirm: () => void;
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = ref.current!;
        dialog.showModal();
        return () => dialog.close();
    }, []);
    return <dialog className="rv-confirm" ref={ref} aria-labelledby="decision-heading"
        aria-describedby="decision-summary" onCancel={cancel}>
        <h2 id="decision-heading">{accept ? "Accept this offer?" : "Decline this offer?"}</h2>
        <p id="decision-summary">{accept
            ? "This permanently closes applications for all other drives, including higher tiers."
            : "This decision is final. You can then apply to eligible drives again."}</p>
        <footer>
            <button type="button" onClick={cancel}>Cancel</button>
            <button type="button" data-accept={accept} onClick={confirm}>
                {accept ? "Accept offer" : "Decline offer"}
            </button>
        </footer>
    </dialog>;
}
