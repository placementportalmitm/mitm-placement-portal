"use client";

import { useState } from "react";

const colors = ["#5555e6","#13a393","#ffad50","#e5678d","#88a1c1"];
type Slice={label:string; count:number};
export function BreakdownChart({items,unit}: {items:Slice[]; unit:string}) {
    const [selected,select]=useState<string|null>(null);
    const total=items.reduce((a,s)=>a+s.count,0);
    const item=items.find(s=>s.label===selected);
    return <div className="rv-chart">
        <div className="rv-chart-ring">
            <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle cx="60" cy="60" r="50" fill="none" stroke="#eef1f8" strokeWidth="12"/>
                {items.map((s,i)=>{
                    if (!s.count||!total) return null;
                    const offset=100*items.slice(0,i).reduce((a,x)=>a+x.count,0)/total;
                    const length=100*s.count/total;
                    return <circle key={s.label} cx="60" cy="60" r="50" fill="none" transform="rotate(-90 60 60)"
                        pathLength="100" strokeDasharray={Math.max(length-(length===100?0:Math.min(length/5,.85)),.01)+" 100"}
                        strokeDashoffset={-offset} strokeWidth={item===s?16:12}
                        stroke={colors[i%colors.length]} opacity={item&&item!==s?0.34:1}/>;
                })}
            </svg>
            <div aria-live="polite"><strong>{item && total ? Math.round(item.count*100/total)+"%" : total}</strong>
                <span>{item?.label??unit}</span></div>
        </div>
        <div>{items.map((s,i)=><button type="button" aria-pressed={item===s} key={s.label}
            onClick={()=>select(s===item?null:s.label)}>
            <i style={{background:colors[i%colors.length]}}/><span>{s.label}</span><strong>{s.count}</strong>
            <small>{total?(s.count*100/total).toFixed(1).replace(/\.0$/,"")+"%":"—"}</small>
        </button>)}</div>
    </div>;
}
