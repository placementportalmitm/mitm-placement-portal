import { Brand } from "./brand";

export function PanelLoading() {
    return <Skeleton/>;
}

export function Skeleton({ message = "Loading section" }: {message?: string}) {
    return <div className="rv-loading" role="status">
        <p><span className="rv-spinner" />{message}…</p>
        <div aria-hidden="true" className="rv-skeleton"><i/><i/><i/><i/><i/><i/><i/></div>
    </div>;
}

// Keep the launch artwork independent of user and role data until access resolves.
export function DashboardLoading() {
    return <main className="rv-boot" role="status">
        <div className="rv-launch">
            <div className="rv-flight" aria-hidden="true">
                <div className="rv-orbit"><i/><i/></div>
                <div className="rv-orbit rv-orbit-inner"><i/></div>
                <svg viewBox="0 0 132 120" width="128" height="120" fill="none">
                    <defs>
                        <linearGradient id="wing" x1="0" y1="0" x2=".88" y2=".9">
                            <stop stopColor="#ffe089"/><stop offset=".42" stopColor="#ff982c"/><stop offset="1" stopColor="#ff520c"/>
                        </linearGradient>
                        <linearGradient id="fold" x1=".8" y1="0" x2=".2" y2="1">
                            <stop stopColor="#fb5d0b"/><stop offset="1" stopColor="#b32707"/>
                        </linearGradient>
                    </defs>
                    <path d="M9 48 122 9 55 68Z" fill="url(#wing)"/>
                    <path d="M55 68 122 9 70 104Z" fill="url(#fold)"/>
                    <path d="M70 104 70 73 91 88Z" fill="#922900"/>
                    <path d="M65 72 122 9 101 102Z" fill="url(#wing)"/>
                    <path d="M65 72 70 104 82 86Z" fill="#ff8e4e"/>
                    <path d="M9 48 122 9 101 102M65 72 122 9" stroke="white" strokeWidth="2" strokeLinejoin="round"/>
                </svg>
                <i className="rv-glint"/><i className="rv-glint"/>
            </div>
            <Brand tagline/>
            <p className="sr-only">Opening your dashboard</p>
            <div className="rv-pulse" aria-hidden="true"><i/><i/><i/><i/></div>
        </div>
    </main>;
}
