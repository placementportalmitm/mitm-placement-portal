"use client";

import { useState } from "react";
import { Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";

export function Credentials({email,password,setEmail,setPassword,register=false}:{
    email:string; password:string; setEmail:(v:string)=>void; setPassword:(v:string)=>void; register?:boolean;
}) {
    const [visible,setVisible] = useState(false);
    return <>
        <div>
            <label htmlFor="email">Email address</label>
            <div className="rv-field"><Mail size={19}/>
                <input id="email" name="email" type="email" required autoComplete="username"
                    value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com"/>
            </div>
        </div>
        <div>
            <label htmlFor="password">Password</label>
            <div className="rv-field"><LockKeyhole size={19}/>
                <input id="password" name="password" type={visible?"text":"password"} required minLength={6}
                    value={password} onChange={e=>setPassword(e.target.value)}
                    placeholder={register?"At least 6 characters":"Enter your password"} autoComplete={register?"new-password":"current-password"}/>
                <button type="button" aria-label={visible?"Hide password":"Show password"} aria-controls="password"
                    onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button>
            </div>
        </div>
    </>;
}
