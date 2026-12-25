import { Brand } from "@/components/brand";

export default function PortalLayout({ children }: { children: React.ReactNode }) {
    return <>
        <a href="#portal" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3">Skip to dashboard</a>
        <header className="border-b border-slate-200 bg-white px-4 py-3 text-slate-950 sm:px-8">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-2">
                <Brand />
                <span className="text-sm font-medium text-slate-600">MIT Mysore<span className="hidden md:inline"> · Training and Placement Office</span></span>
            </div>
        </header>
        <div id="portal" tabIndex={-1}>{children}</div>
    </>;
}
