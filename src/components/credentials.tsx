"use client";

import { useState } from "react";
import { Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";

type CredentialProps = {
    register: true;
    email: string; password: string; setEmail: (v:string)=>void; setPassword: (v:string)=>void;
} | {
    register?: false;
    active: boolean;
    activate: () => void;
};

export function Credentials(props: CredentialProps) {
    const [visible,setVisible] = useState(false);
    const locked = !props.register && !props.active;
    // Password managers may ignore autocomplete="off". Keep the fields focusable
    // but read-only until the user enters the form, including by keyboard.
    const activate = locked ? props.activate : undefined;
    const field = {readOnly:locked, required:!locked, onPointerDown:activate, onFocus:activate};
    return <>
        <div>
            <label htmlFor="email">Email address</label>
            <div className="rv-field"><Mail size={19}/>
                <input {...field} id="email" name="email" type="email" autoComplete={props.register?"username":"off"}
                    value={props.register ? props.email : undefined}
                    onChange={props.register ? e=>props.setEmail(e.target.value) : undefined} placeholder="name@example.com"/>
            </div>
        </div>
        <div>
            <label htmlFor="password">Password</label>
            <div className="rv-field"><LockKeyhole size={19}/>
                <input {...field} id="password" name="password" type={visible?"text":"password"} minLength={6}
                    value={props.register ? props.password : undefined}
                    onChange={props.register ? e=>props.setPassword(e.target.value) : undefined}
                    placeholder={props.register?"At least 6 characters":"Enter your password"} autoComplete={props.register?"new-password":"off"}/>
                <button type="button" aria-label={visible?"Hide password":"Show password"} aria-controls="password"
                    disabled={locked} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button>
            </div>
        </div>
    </>;
}
