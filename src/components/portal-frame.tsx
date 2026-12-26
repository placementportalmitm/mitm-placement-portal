"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Check, ChevronRight, Command, GraduationCap, LogOut, Menu, Search, X, type LucideIcon } from "lucide-react";
import { Brand } from "./brand";
import { openPanel, usePanelHistory, visit } from "./portal-navigation";
import { SelectionGlide } from "./selection-glide";

export type Destination<T extends string> = {
    key: T; name: string; short?: string; icon: LucideIcon; badge?: number; group?: string;
};

interface FrameProps<T extends string> {
    role: string;
    name: string;
    detail: string;
    items: Destination<T>[];
    active: T;
    select: (key: T) => void;
    logout: () => void;
    actions?: ReactNode;
    children: ReactNode;
    title?: string;
    agentDock?: boolean;
}

export function PortalFrame<T extends string>({ role, name, detail, items, active, select, logout, actions, children, title, agentDock }: FrameProps<T>) {
    usePanelHistory();
    const menu = useRef<HTMLDialogElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState("");
    const [mode, setMode] = useState<"menu" | "search">("menu");
    const [leaving, setLeaving] = useState(false);
    const currentIndex = items.findIndex(i => i.key === active);
    const current = items[currentIndex];
    const previous = useRef({currentIndex, title});
    const workspace = useRef<HTMLElement>(null);
    useLayoutEffect(() => {
        const direction = Math.sign(currentIndex - previous.current.currentIndex)
            || Number(!!title) - Number(!!previous.current.title);
        previous.current = {currentIndex, title};
        const page = workspace.current?.querySelector<HTMLElement>(":scope > .rv-page");
        if (!direction || !page || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        // Slide the content only. The rail, live subscriptions and AI dock stay mounted.
        const phone = window.matchMedia("(max-width: 990px)").matches;
        const animation = page.animate([
            { opacity: .65, transform: phone ? `translateX(${direction * 16}px)` : `translateY(${direction * 10}px)` },
            { opacity: 1, transform: "translate(0,0)" }
        ], { duration: 300, easing: "cubic-bezier(.16,.82,.23,1)" });
        return () => animation.cancel();
    }, [currentIndex, title]);
    const matches = items.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
    const initials = name.trim().split(/\s+/).slice(0,2).map(p => p[0]).join("").toUpperCase();
    const open = (value: "menu" | "search") => {
        setMode(value);
        setQuery("");
        openPanel(menu.current, "navigation");
        if (value==="search") requestAnimationFrame(() => search.current?.focus());
    };
    useEffect(() => {
        const shortcut = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
                e.preventDefault();
                open("search");
            }
        };
        window.addEventListener("keydown",shortcut);
        return () => window.removeEventListener("keydown", shortcut);
    }, []);
    function go(key: T) {
        menu.current?.close();
        select(key);
        window.scrollTo({top:0,behavior:"instant"});
        requestAnimationFrame(() => document.getElementById("workspace")?.focus({preventScroll:true}));
    }
    const navigation = (links: Destination<T>[], compact=false, filtered=false) => links.map(({key, name, short, icon: Icon, badge, group}) =>
        <div key={key} className="rv-nav-item">
            {group && !compact && !filtered && <p>{group}</p>}
            <button type="button" aria-label={name} aria-pressed={active===key} onClick={()=>go(key)}>
                <Icon size={19} aria-hidden/><span>{compact ? short || name : name}</span>
                {!!badge && !compact && <b>{badge}</b>}
            </button>
        </div>);
    const account = <div className="rv-account">
        <span className="rv-avatar" aria-hidden>{initials}</span>
        <div><strong>{name}</strong><small>{detail}</small></div>
        <button type="button" aria-label="Logout" title="Logout" disabled={leaving}
            onClick={async()=>{setLeaving(true);try { await logout(); } finally { setLeaving(false); }}}>
            {leaving ? <span className="rv-spinner"/> : <LogOut size={17}/>}
        </button>
    </div>;
    return <div className="rv-app" onClick={event => {
        if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href^='#']") : null;
        if (link?.hash && !link.target && !link.hasAttribute("download")) {
            event.preventDefault();
            visit(link.hash.slice(1));
        }
    }}>
        <a className="rv-skip" href="#workspace" onClick={e=>{e.preventDefault();document.getElementById("workspace")?.focus();}}>Skip to dashboard</a>
        <aside className="rv-rail">
            <Brand/>
            <nav aria-label={role + " navigation"}>
                <SelectionGlide selected={active}/>
                {navigation(items)}
            </nav>
            <div className="rv-office"><GraduationCap size={21}/><div><strong>MIT Mysore</strong><small>Training &amp; Placement</small></div></div>
            {account}
        </aside>
        <div className="rv-body">
            <header className="rv-top">
                <div className="rv-crumb"><span>{role}</span><ChevronRight size={15}/><strong>{title || current?.name}</strong></div>
                <div className="rv-mobile-brand"><Brand/></div>
                <div className="rv-tools">
                    <button type="button" className="rv-jump" aria-label="Search navigation" aria-haspopup="dialog" onClick={()=>open("search")}>
                        <Search size={17}/><span>Jump to…</span><kbd><Command size={11}/> K</kbd>
                    </button>
                    {actions}
                    <button type="button" aria-label="Account and navigation" onClick={()=>open("menu")} className="rv-avatar">{initials}</button>
                </div>
            </header>
            <main ref={workspace} id="workspace" tabIndex={-1} className="rv-content">
                <h1 className="sr-only">{role} · {title || current?.name}</h1>
                {children}
            </main>
        </div>
        <nav className={"rv-dock"+(items.length===1?" rv-duo":"")} aria-label="Mobile navigation">
            <SelectionGlide selected={active}/>
            {navigation(items.slice(0,2),true)}
            {agentDock && <button type="button" className="rv-agent-tab" aria-label="AI agents" aria-haspopup="dialog"
                onClick={()=>openPanel(document.querySelector<HTMLDialogElement>("#ai-picker"), "agents")}>
                <span className="rv-orb"/><span>AI agents</span>
            </button>}
            {navigation(items.slice(2,agentDock?3:4),true)}
            <button type="button" aria-label="More sections" aria-pressed={!items.slice(0,agentDock?3:4).some(i=>i.key===active)}
                onClick={()=>open("menu")}><Menu size={20}/><span>More</span></button>
        </nav>
        <dialog data-panel="navigation" ref={menu} className="rv-command" aria-label="Portal navigation" onClick={e=>{
            if(e.target===menu.current) menu.current.close();
        }}>
            <div>
                <header><strong>{mode==="menu"?role:"Jump to a section"}</strong>
                    <button type="button" aria-label="Close navigation" onClick={()=>menu.current?.close()}><X size={20}/></button>
                </header>
                <form role="search" onSubmit={e=>{e.preventDefault(); if(matches.length) go(matches[0].key);}}>
                    <Search size={18}/><input ref={search} aria-label="Find a section" placeholder="Find a section" value={query} onChange={e=>setQuery(e.target.value)}/>
                </form>
                <nav aria-label="All sections">{navigation(matches, false, !!query)}
                    {!matches.length && <p role="status">No section matches. Try another name.</p>}
                </nav>
                {account}
            </div>
        </dialog>
    </div>;
}

export function Welcome({label, title, copy, action, onAction}:{
    label:string; title:string; copy:string; action?:string; onAction?:()=>void
}) {
    return <section className="rv-hero">
        <div className="rv-sky" aria-hidden="true"/>
        <div className="rv-intro">
            <p>{label}</p>
            <h2>{title}</h2>
            <div>{copy}</div>
            {action && <button type="button" onClick={onAction}>{action}<ArrowRight size={17}/></button>}
        </div>
    </section>;
}

type Stat = { label:string; value:number|string; icon:LucideIcon; action?:()=>void };
export function Metrics({items}: {items: Stat[]}) {
    return <div className="rv-metrics">{items.map(({label,value,icon:Icon,action})=>{
        const content = <><i><Icon size={21}/></i><div><strong>{value}</strong><span>{label}</span></div>{action&&<ArrowUpRight size={15}/>}</>;
        return action ? <button type="button" key={label} onClick={action}>{content}</button> : <div key={label}>{content}</div>;
    })}</div>;
}

export function Empty({icon: Icon=Check, title, children}: {icon?:LucideIcon; title:string; children: ReactNode}) {
    return <div className="rv-empty"><i><Icon size={23}/></i><strong>{title}</strong><div>{children}</div></div>;
}

export function Monogram({name}: {name:string}) {
    return <span aria-hidden="true" className={"rv-mono rv-mono-"+(Array.from(name).reduce((n,x)=>n+x.charCodeAt(0),0)%5)}>
        {name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase()}
    </span>;
}
