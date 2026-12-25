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

export function DashboardLoading() {
    return <div className="rv-boot"><Brand/><Skeleton message="Opening your dashboard"/></div>;
}
