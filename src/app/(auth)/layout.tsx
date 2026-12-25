import { GraduationCap } from "lucide-react";
import { Brand } from "@/components/brand";

export default function AccessLayout({ children }: { children: React.ReactNode }) {
    return <div className="rv-access">
        <aside className="rv-poster">
            <Brand/>
            <div className="rv-poster-title">Find your<br/><em>place.</em></div>
            <FlightScene/>
            <footer><GraduationCap size={26}/> <div><strong>MIT Mysore</strong><span>Training and Placement Office</span></div></footer>
        </aside>
        <div className="rv-login">{children}</div>
    </div>;
}

// Keep the sky fluid while the plane and its path retain their proportions.
function FlightScene() {
    return <>
        <svg className="rv-ribbons" aria-hidden="true" viewBox="0 0 760 490" preserveAspectRatio="none" fill="none">
            <defs>
                <linearGradient id="haze" x2="1" y2=".1">
                    <stop stopColor="#8b83fe" stopOpacity="0"/><stop offset=".6" stopColor="#c3c6ff"/>
                    <stop offset="1" stopColor="#88d6ff"/>
                </linearGradient>
                <linearGradient id="blue-hour" x2=".64" y2="1">
                    <stop stopColor="#7976ef"/><stop offset=".58" stopColor="#5a65de"/>
                    <stop offset="1" stopColor="#eff3ff"/>
                </linearGradient>
            </defs>
            <g className="rv-clouds">
                <path d="M-80 300C250 0 467 174 830-50V560H-80Z" fill="url(#haze)" opacity=".42"/>
                <path d="M-80 337C212 80 535 222 830 4V560H-80Z" fill="url(#haze)" opacity=".73"/>
                <path d="M-80 368C211 200 590 241 830 69V560H-80Z" fill="#a1a1fc" opacity=".45"/>
                <path d="M-80 404C292 215 443 391 833 134V560H-80Z" fill="url(#haze)"/>
            </g>
            <path d="M-50 402C212 300 538 376 795 174V545H-50Z" fill="#76edf8" opacity=".65"/>
            <path d="M-50 455C210 300 590 414 808 214V555H-50Z" fill="url(#blue-hour)" opacity=".9"/>
            <path d="M-40 386C337 252 600 399 800 148" stroke="white" strokeOpacity=".68" strokeWidth="2"/>
        </svg>
        <div className="rv-poster-art" aria-hidden="true">
            <svg viewBox="0 0 700 385" fill="none">
                <defs>
                    <linearGradient id="paper-top" x2=".85" y2=".7">
                        <stop stopColor="#ffc341"/><stop offset="1" stopColor="#ff7100"/>
                    </linearGradient>
                    <linearGradient id="paper-front" x1=".7" y1="0" x2=".45" y2="1">
                        <stop stopColor="#ffac26"/><stop offset="1" stopColor="#ff510d"/>
                    </linearGradient>
                    <path id="shine" d="M0-19Q3-3 17 0Q3 3 0 19Q-3 3-17 0Q-3-3 0-19" fill="#fff"/>
                </defs>
                <path className="rv-route" d="M-60 282C-6 189 149 185 178 251C205 319 86 311 119 248S258 285 344 196"
                    stroke="white" strokeDasharray="8 13" strokeWidth="3" strokeLinecap="round"/>
                <g className="rv-aircraft">
                    <path d="M194 153 596 43 398 359 350 249Z" transform="translate(14 12)" fill="#464095" opacity=".14"/>
                    <path d="M158 139 593 27 330 211Z" fill="url(#paper-top)"/>
                    <path d="M330 211 593 27 383 350Z" fill="#e45104"/>
                    <path d="M383 350 593 27 391 245Z" fill="#a33201"/>
                    <path d="M370 237 593 27 520 339Z" fill="url(#paper-front)"/>
                    <path d="M370 237 383 350 432 279Z" fill="#ff8a40"/>
                    <path d="M158 139 593 27 520 339M370 237 593 27" stroke="#ffedb5" strokeWidth="3" strokeLinejoin="round"/>
                </g>
                <g className="rv-sparks">
                    <use href="#shine" x="125" y="66"/><use href="#shine" x="614" y="283"/>
                    <circle cx="657" cy="167" r="9" fill="#ffae53"/>
                    <circle cx="267" cy="317" r="6" fill="#edfbff"/>
                    <circle cx="387" cy="52" r="4" fill="#fff"/>
                </g>
            </svg>
        </div>
    </>;
}
