"use client";

import { useLayoutEffect, useRef } from "react";

// The highlight moves independently of the buttons, preserving focus and hit areas.
export function SelectionGlide({ selected }: { selected: string | number }) {
    const ref = useRef<HTMLSpanElement>(null);
    useLayoutEffect(() => {
        const marker = ref.current!;
        const container = marker.parentElement!;
        const button = container.querySelector<HTMLElement>('button[aria-pressed="true"]');
        if (!button) {
            marker.hidden = true;
            return;
        }
        const position = () => {
            marker.hidden = !button.offsetWidth;
            if (marker.hidden) return;
            marker.style.width = button.offsetWidth + "px";
            marker.style.height = button.offsetHeight + "px";
            marker.style.transform = `translate(${button.offsetLeft}px, ${button.offsetTop}px)`;
        };
        position();
        const observer = new ResizeObserver(position);
        observer.observe(container);
        observer.observe(button);
        return () => observer.disconnect();
    }, [selected]);
    return <span className="rv-glide" ref={ref} aria-hidden="true"/>;
}
