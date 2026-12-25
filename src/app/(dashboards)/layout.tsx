import { PortalFeedback } from "@/components/portal-feedback";

export default function PortalLayout({ children }: { children: React.ReactNode }) {
    return <div id="portal"><PortalFeedback>{children}</PortalFeedback></div>;
}
