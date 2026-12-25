import Image from "next/image";
import wordmark from "./recruvia-wordmark.png";

export function Brand({ tagline = false }: { tagline?: boolean }) {
    return <div className={tagline ? "rv-brand rv-brand-full" : "rv-brand"}>
        <Image src={wordmark} alt={tagline ? "Recruvia. Find your place." : "Recruvia"}
            loading="eager" sizes={tagline ? "320px" : "(max-width: 990px) 150px, 210px"} />
    </div>;
}
