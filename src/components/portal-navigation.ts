"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";

const change = "recruvia:navigate";
const read = () => window.location.hash.slice(1);
const empty = () => "";
const url = (hash: string) => location.pathname + location.search + (hash ? "#" + hash : "");

function subscribe(update: () => void) {
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    window.addEventListener(change, update);
    return () => {
        window.removeEventListener("hashchange", update);
        window.removeEventListener("popstate", update);
        window.removeEventListener(change, update);
    };
}

// Keep Next's router in charge of path changes. Only non-sensitive view keys
// and drive IDs belong in fragments. Never restore form values from history.
export function visit(hash: string, replace = false) {
    const current = read();
    const state = history.state;
    if (current === hash) {
        // A closing menu already consumes its own entry in the close handler.
        position(hash);
        return;
    }
    if (state?.rvPanel || replace) {
        history.replaceState({ rvFrom: state?.rvPanel ? current : state?.rvFrom }, "", url(hash));
    } else {
        history.replaceState({ rvFrom: state?.rvFrom, rvY: window.scrollY }, "", location.href);
        history.pushState({ rvFrom: current }, "", url(hash));
    }
    window.dispatchEvent(new Event(change));
}

export function returnTo(parent: string) {
    if (history.state?.rvFrom === parent) history.back();
    else visit(parent, true);
}

function position(hash: string, y?: number) {
    const target = /^(drive-|application-|official-offers$|professional-details$)/.test(hash)
        ? document.getElementById(hash) : null;
    if (target && y === undefined) target.scrollIntoView({ block: "start" });
    else window.scrollTo({top: y ?? 0, behavior:"instant"});
}

export function usePortalRoute(ready: boolean) {
    const hash = useSyncExternalStore(subscribe, read, empty);
    useLayoutEffect(() => {
        if (!ready) return;
        const y = history.state?.rvY;
        const frame = requestAnimationFrame(() => {
            if (read() !== hash || document.querySelector("dialog[open]")) return;
            position(hash, y);
            document.getElementById("workspace")?.focus({preventScroll:true});
        });
        return () => cancelAnimationFrame(frame);
    }, [hash, ready]);
    return hash;
}

type Panel = "navigation" | "agents" | "notifications" | "assistant";

export function openPanel(dialog: HTMLDialogElement | null, panel: Panel) {
    if (!dialog || dialog.open) return;
    dialog.showModal();
    if (history.state?.rvPanel !== panel) {
        const rvFrom = history.state?.rvFrom;
        history.replaceState({ rvFrom, rvY: window.scrollY }, "", location.href);
        history.pushState({ rvPanel:panel, rvFrom }, "", location.href);
    }
}

// The dialog remains native (focus trap, Esc and focus restoration). Closing
// through the UI consumes the overlay entry. Selecting a link replaces it.
export function usePanelHistory() {
    useEffect(() => {
        let previous = read();
        const remember = () => { previous = read(); };
        const restore = () => {
            // End transient reviews and confirmations before React detaches the
            // old screen. They must not reappear on Forward or submit anything.
            if (previous !== read()) {
                for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[open]:not([data-panel])")) {
                    if (dialog.dispatchEvent(new Event("cancel", {cancelable:true}))) dialog.close();
                }
                remember();
            }
            const panel = history.state?.rvPanel;
            for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[data-panel]")) {
                if (dialog.dataset.panel === panel) {
                    if (!dialog.open) dialog.showModal();
                } else if (dialog.open) dialog.close();
            }
        };
        const close = (event: Event) => {
            const dialog = event.target;
            if (dialog instanceof HTMLDialogElement && !dialog.open && dialog.dataset.panel &&
                history.state?.rvPanel === dialog.dataset.panel) history.back();
        };
        window.addEventListener(change, remember);
        window.addEventListener("popstate", restore, true);
        document.addEventListener("close", close, true);
        restore();
        return () => {
            window.removeEventListener(change, remember);
            window.removeEventListener("popstate", restore, true);
            document.removeEventListener("close", close, true);
        };
    }, []);
}
