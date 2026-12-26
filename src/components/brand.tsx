import { useId } from "react";

// Only the lettering and the folds paint pixels. The surrounding sky stays visible
// through the counters in the letters, including while the poster fades in.
export function Brand({ tagline = false }: { tagline?: boolean }) {
    const fold = useId();
    return <svg role="img" aria-label={tagline ? "Recruvia. Find your place." : "Recruvia"}
        className={tagline ? "rv-brand rv-brand-full" : "rv-brand"}
        viewBox={tagline ? "60 285 1420 470" : "60 285 1420 330"} fill="#070707" fillRule="evenodd">
        <defs>
            <linearGradient id={fold} x1="0" y1="1" x2=".9" y2=".2">
                <stop stopColor="#ed3c16"/><stop offset=".55" stopColor="#ff7200"/><stop offset="1" stopColor="#fa7700"/>
            </linearGradient>
        </defs>
        <path d="M72 580 133 360Q137 346 152 346H235C299 346 326 378 318 427Q308 490 244 510L287 576Q296 602 272 602H236Q222 602 214 590L172 518H153L133 589Q130 602 114 602H88Q68 602 72 580ZM168 462H203C250 462 257 422 247 409Q240 399 220 399H185Z"/>
        <path d="M361 528C365 558 408 556 440 540Q464 528 460 563Q460 583 447 590C394 621 286 609 302 505C314 425 392 387 453 412C490 427 495 471 472 505Q455 527 413 528ZM365 486H405C446 485 434 450 404 455Q377 458 365 486Z"/>
        <path d="M647 461Q637 481 623 470C597 449 553 463 545 506C538 546 578 561 616 535Q636 523 636 558Q636 581 621 589C572 622 472 609 484 512C494 423 582 380 650 418Q667 427 655 447Z"/>
        <path d="M641 582 673 424Q676 408 693 408H711Q733 408 727 434Q748 404 780 406Q799 406 792 425L783 459Q780 472 763 470Q726 466 718 505L700 588Q697 602 682 602H657Q637 602 641 582Z"/>
        <path d="M804 424Q807 407 824 407H848Q869 407 864 428L843 519C835 555 887 561 895 520L916 423Q919 407 934 407H946Q958 407 962 420L972 453 943 588Q940 602 925 602H904Q886 602 888 584C848 625 763 607 780 526Z"/>
        <path d="M968 408 1013 409Q1030 409 1035 425L1083 581Q1046 610 1024 598Z" fill="#f14318"/>
        <path d="M1058 361 1216 298 1097 560C1084 590 1043 612 1024 597L1104 382Z" fill={`url(#${fold})`}/>
        <path d="M1104 381 1216 298 1095 404Z" fill="#c53e01"/>
        <path d="M1024 596 1057 495 1083 581Q1044 611 1024 596Z" fill="#b92b00" opacity=".8"/>
        <circle cx="1233" cy="368" r="32"/>
        <path d="M1150 581 1186 425Q1189 409 1205 409H1230Q1252 409 1247 430L1211 587Q1208 603 1191 603H1167Q1146 603 1150 581Z"/>
        <path d="M1410 436Q1357 362 1272 455C1196 545 1262 651 1379 576Q1373 603 1391 603H1419Q1432 603 1435 587L1471 430Q1476 409 1456 409H1430Q1414 409 1410 436ZM1304 508C1315 450 1396 438 1387 505C1379 554 1293 572 1304 508Z"/>
        {tagline && <text x="770" y="725" textAnchor="middle" fontSize="90" fontWeight="560" letterSpacing="2">Find your place.</text>}
    </svg>;
}
