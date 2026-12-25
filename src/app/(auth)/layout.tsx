import { Brand } from "@/components/brand";

function Campus() {
    const arches = [28, 78, 128, 178, 228, 278, 328, 378, 428, 478, 528, 578];
    return <svg viewBox="0 0 650 370" aria-hidden="true" className="mt-auto hidden w-full md:block">
        <defs>
            <linearGradient id="sky" x1="0" x2="0.8" y1="0" y2="1">
                <stop stopColor="#99f6e4" /><stop offset="1" stopColor="#60a5fa" />
            </linearGradient>
        </defs>
        <circle cx="430" cy="144" r="115" fill="url(#sky)" />
        <path d="M0 159Q100 118 206 175T426 166T650 132V370H0Z" fill="#4147a7"/>
        <path d="M0 199Q86 152 180 189T410 200T650 175V370H0Z" fill="#312e81"/>
        <g fill="none" stroke="#bcc6ff" strokeWidth="2.7" strokeLinecap="round">
            <path d="M103 82q10-4 18 5q4-10 16-12m24-22q10-4 17 4q5-11 16-12M543 35q11-5 21 7q6-14 20-13"/>
        </g>
        <path d="M0 221h650v149H0Z" fill="#17194f"/>
        <g stroke="#818cf8" strokeWidth="2" fill="#23256a">
            {arches.map(x => <path key={x} d={`M${x} 344v-78a17 17 0 0 1 34 0v78Z`} />)}
            <path d="M0 232H650M0 220H650M0 345H650"/>
        </g>
        <g fill="#242560" stroke="#a5b4fc" strokeWidth="2.5">
            <path d="M253 344V165h144v179M241 165l84-45 84 45ZM325 120V61"/>
            <path d="M264 154l61-32 61 32ZM265 175h120M282 345v-85a43 43 0 0 1 86 0v85" fill="#17194f"/>
            <path d="M264 345V189m122 156V189M240 344h170m-188 9h206m-224 10h242"/>
        </g>
        <path d="M325 59l43 14-43 14z" fill="#5eead4"/>
        <circle cx="325" cy="193" r="11" fill="#a5b4fc"/>
        <path d="M325 185v9l6 3" stroke="#242560" fill="none" strokeWidth="2"/>
    </svg>;
}

export default function AccessLayout({ children }: { children: React.ReactNode }) {
    return <div className="min-h-dvh bg-white md:grid md:place-items-center md:bg-slate-100 md:p-6">
        <div className="grid w-full max-w-5xl overflow-hidden bg-white md:grid-cols-[0.95fr_1.05fr] md:rounded-3xl md:shadow-xl md:shadow-slate-200">
            <aside className="flex flex-col bg-linear-to-br from-[#17194f] to-[#3730a3] text-white">
                <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5 md:block md:p-10">
                    <Brand />
                    <p className="text-xs font-semibold uppercase tracking-widest text-teal-200 md:mt-14">MIT Mysore</p>
                    <p className="mt-3 hidden text-4xl font-semibold leading-tight tracking-tight md:block">Campus<br />placements</p>
                    <p className="mt-3 hidden text-sm leading-6 text-indigo-100 md:block">Maharaja Institute of Technology Mysore<br />Training and Placement Office</p>
                </div>
                <Campus />
            </aside>
            <div className="grid min-w-0 place-items-center px-6 py-10 sm:p-12">{children}</div>
        </div>
    </div>;
}
