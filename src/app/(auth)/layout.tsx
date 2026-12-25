import { GraduationCap } from "lucide-react";
import { Brand } from "@/components/brand";

export default function AccessLayout({ children }: { children: React.ReactNode }) {
    return <div className="rv-access">
        <div className="rv-access-inner">
            <aside className="rv-poster">
                <Brand/>
                <div className="rv-poster-title">Your career<br/>takes <em>flight.</em></div>
                <div className="rv-poster-art" aria-hidden="true"/>
                <footer><GraduationCap size={26}/> <div><strong>MIT Mysore</strong><span>Training and Placement Office</span></div></footer>
            </aside>
            <div className="rv-login">{children}</div>
        </div>
    </div>;
}
