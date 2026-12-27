import { PortalFeedback } from "@/components/portal-feedback";
import { AccessMonitor } from "@/components/access-monitor";

export default function PortalLayout({ children }: { children: React.ReactNode }) {
    return <div id="portal"><AccessMonitor/><PortalFeedback>{children}</PortalFeedback></div>;
}
