import type { ReactNode } from "react";

function gearPath(cx: number, cy: number, rIn: number, rOut: number, teeth: number, rot = 0): string {
  const pts: string[] = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = rot + i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.34;
    const a3 = a0 + step * 0.66;
    const a4 = a0 + step * 0.78;
    const push = (r: number, a: number) =>
      pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
    push(rIn, a0);
    push(rIn, a1);
    push(rOut, a2);
    push(rOut, a3);
    push(rIn, a4);
  }
  return `M${pts.join(" L")} Z`;
}

function renderSchematic(num: number, c: string): ReactNode {
  const aux = "var(--thumb-aux)";
  const hi = "var(--thumb-hi)";
  const ink = "var(--thumb-ink)";

  switch (num) {
    case 1: // 车刀标注角度
      return (
        <g>
          <rect x="24" y="28" width="76" height="52" rx="4" fill={aux} fillOpacity="0.16" stroke={aux} strokeWidth="1.5" />
          <ellipse cx="100" cy="54" rx="10" ry="26" fill={aux} fillOpacity="0.24" stroke={aux} strokeWidth="1.5" />
          <line x1="16" y1="54" x2="220" y2="54" stroke={aux} strokeDasharray="5 3" strokeWidth="1" />
          <polygon points="104,54 156,30 198,38 198,66 144,78" fill={c} fillOpacity="0.24" stroke={c} strokeWidth="2" strokeLinejoin="round" />
          <line x1="104" y1="54" x2="156" y2="30" stroke={hi} strokeWidth="2.6" strokeLinecap="round" />
          <line x1="104" y1="54" x2="144" y2="78" stroke={c} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M128,54 A24,24 0 0 0 125,43" fill="none" stroke={hi} strokeWidth="1.8" />
          <path d="M104,54 C112,38 124,30 136,22" fill="none" stroke={hi} strokeWidth="1.6" strokeDasharray="3 2" />
          <circle cx="104" cy="54" r="3" fill={hi} />
        </g>
      );
    case 2: // 渐开线齿轮啮合
      return (
        <g>
          <path d={gearPath(86, 56, 21, 28, 12, 0.12)} fill={c} fillOpacity="0.2" stroke={c} strokeWidth="1.8" />
          <path d={gearPath(147, 56, 31, 38, 18, 0.18)} fill={hi} fillOpacity="0.18" stroke={hi} strokeWidth="1.8" />
          <circle cx="86" cy="56" r="24.5" fill="none" stroke={c} strokeDasharray="4 3" strokeWidth="1.1" />
          <circle cx="147" cy="56" r="34.5" fill="none" stroke={hi} strokeDasharray="4 3" strokeWidth="1.1" />
          <circle cx="86" cy="56" r="7" fill="none" stroke={ink} strokeWidth="1.5" />
          <circle cx="147" cy="56" r="9" fill="none" stroke={ink} strokeWidth="1.5" />
          <line x1="92" y1="31" x2="132" y2="81" stroke="#ef4444" strokeWidth="1.8" strokeDasharray="3 2" />
          <circle cx="111.5" cy="56" r="3.2" fill="#ef4444" />
        </g>
      );
    case 3: // 平面四杆机构
      return (
        <g>
          <line x1="56" y1="80" x2="176" y2="80" stroke={aux} strokeWidth="2" strokeDasharray="5 3" />
          <circle cx="68" cy="80" r="26" fill="none" stroke={c} strokeDasharray="3 3" strokeWidth="1.1" />
          <line x1="68" y1="80" x2="86" y2="61" stroke={c} strokeWidth="4" strokeLinecap="round" />
          <line x1="86" y1="61" x2="158" y2="34" stroke={hi} strokeWidth="4" strokeLinecap="round" />
          <line x1="158" y1="34" x2="168" y2="80" stroke={ink} strokeWidth="4" strokeLinecap="round" />
          <path d="M145,39 A15,15 0 0 0 160,49" fill="none" stroke={c} strokeWidth="1.6" />
          {[[68, 80], [86, 61], [158, 34], [168, 80]].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="4.2" fill="var(--thumb-bg)" stroke={i < 2 ? c : hi} strokeWidth="2" />
          ))}
        </g>
      );
    case 4: // 凸轮机构与运动规律
      return (
        <g>
          <path
            d="M96,42 C112,42 124,56 124,70 C124,87 110,95 96,95 C82,95 68,87 68,70 C68,56 80,42 96,42 Z"
            fill={c}
            fillOpacity="0.22"
            stroke={c}
            strokeWidth="2"
          />
          <circle cx="96" cy="70" r="18" fill="none" stroke={aux} strokeDasharray="3 3" strokeWidth="1.1" />
          <circle cx="96" cy="70" r="4" fill={c} />
          <circle cx="96" cy="34" r="7" fill="var(--thumb-bg)" stroke={hi} strokeWidth="2.2" />
          <line x1="96" y1="12" x2="96" y2="27" stroke={hi} strokeWidth="3.2" strokeLinecap="round" />
          <rect x="88" y="14" width="16" height="9" rx="2" fill="none" stroke={aux} strokeWidth="1.4" />
          <path d="M146,78 C158,78 164,38 178,38 C192,38 198,78 212,78" fill="none" stroke={hi} strokeWidth="2" />
          <line x1="144" y1="78" x2="216" y2="78" stroke={aux} strokeWidth="1.1" />
        </g>
      );
    case 5: // 行星齿轮减速器 (2K-H)
      return (
        <g>
          <circle cx="120" cy="56" r="41" fill={aux} fillOpacity="0.1" stroke={c} strokeWidth="2.2" />
          <circle cx="120" cy="56" r="35" fill="none" stroke={c} strokeDasharray="3 2.5" strokeWidth="1.6" />
          <path d={gearPath(120, 56, 11, 15, 10)} fill={hi} fillOpacity="0.28" stroke={hi} strokeWidth="1.7" />
          {[0, 120, 240].map((deg) => {
            const rad = ((deg - 90) * Math.PI) / 180;
            const px = 120 + 25 * Math.cos(rad);
            const py = 56 + 25 * Math.sin(rad);
            return (
              <g key={deg}>
                <line x1="120" y1="56" x2={px} y2={py} stroke={ink} strokeWidth="2" />
                <circle cx={px} cy={py} r="9.5" fill={c} fillOpacity="0.24" stroke={c} strokeWidth="1.8" />
                <circle cx={px} cy={py} r="2.6" fill={hi} />
              </g>
            );
          })}
          <circle cx="120" cy="56" r="4" fill={ink} />
        </g>
      );
    case 6: // 蜗轮蜗杆传动
      return (
        <g>
          <line x1="48" y1="28" x2="192" y2="28" stroke={ink} strokeWidth="5" strokeLinecap="round" />
          <rect x="74" y="18" width="92" height="20" rx="3" fill={c} fillOpacity="0.22" stroke={c} strokeWidth="1.8" />
          {[-32, -16, 0, 16, 32].map((dx) => (
            <line key={dx} x1={120 + dx - 5} y1="18" x2={120 + dx + 5} y2="38" stroke={c} strokeWidth="2.2" />
          ))}
          <path d={gearPath(120, 72, 26, 33, 16, 0.1)} fill={hi} fillOpacity="0.22" stroke={hi} strokeWidth="1.8" />
          <circle cx="120" cy="72" r="9" fill="none" stroke={hi} strokeWidth="1.6" />
          <circle cx="120" cy="72" r="3.2" fill={ink} />
        </g>
      );
    case 7: // 曲柄滑块机构
      return (
        <g>
          <circle cx="66" cy="58" r="24" fill="none" stroke={c} strokeDasharray="3 3" strokeWidth="1.2" />
          <line x1="40" y1="58" x2="206" y2="58" stroke={aux} strokeDasharray="5 3" strokeWidth="1" />
          <rect x="136" y="42" width="66" height="32" rx="4" fill="none" stroke={aux} strokeWidth="1.4" />
          <rect x="154" y="46" width="32" height="24" rx="4" fill={hi} fillOpacity="0.25" stroke={hi} strokeWidth="2" />
          <line x1="66" y1="58" x2="83" y2="41" stroke={c} strokeWidth="4" strokeLinecap="round" />
          <line x1="83" y1="41" x2="170" y2="58" stroke={ink} strokeWidth="3.6" strokeLinecap="round" />
          {[[66, 58], [83, 41], [170, 58]].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="3.8" fill="var(--thumb-bg)" stroke={i === 2 ? hi : c} strokeWidth="2" />
          ))}
        </g>
      );
    case 8: // 槽轮间歇运动机构
      return (
        <g>
          <circle cx="84" cy="56" r="25" fill={c} fillOpacity="0.16" stroke={c} strokeWidth="1.8" />
          <path d="M84,42 A14,14 0 1 0 98,56" fill="none" stroke={c} strokeWidth="2.4" />
          <circle cx="104" cy="44" r="3.8" fill={hi} />
          <circle cx="154" cy="56" r="31" fill={hi} fillOpacity="0.16" stroke={hi} strokeWidth="1.8" />
          {[0, 90, 180, 270].map((deg) => {
            const rad = ((deg + 25) * Math.PI) / 180;
            return (
              <line
                key={deg}
                x1={154 + 10 * Math.cos(rad)}
                y1={56 + 10 * Math.sin(rad)}
                x2={154 + 31 * Math.cos(rad)}
                y2={56 + 31 * Math.sin(rad)}
                stroke={hi}
                strokeWidth="3.2"
                strokeLinecap="round"
              />
            );
          })}
          <circle cx="84" cy="56" r="3.2" fill={c} />
          <circle cx="154" cy="56" r="4" fill={hi} />
        </g>
      );
    case 9: // 滚珠丝杠副
      return (
        <g>
          <rect x="28" y="48" width="184" height="16" rx="3" fill={aux} fillOpacity="0.2" stroke={ink} strokeWidth="1.6" />
          {Array.from({ length: 11 }, (_, i) => 40 + i * 15).map((x) => (
            <line key={x} x1={x} y1="48" x2={x + 6} y2="64" stroke={c} strokeWidth="1.6" />
          ))}
          <rect x="92" y="34" width="56" height="44" rx="5" fill={c} fillOpacity="0.22" stroke={c} strokeWidth="2" />
          <rect x="86" y="28" width="10" height="56" rx="3" fill={c} fillOpacity="0.35" stroke={c} strokeWidth="1.6" />
          <path d="M106,34 L106,24 L136,24 L136,34" fill="none" stroke={hi} strokeWidth="2.4" strokeLinejoin="round" />
          {[110, 118, 126, 134].map((x) => (
            <circle key={x} cx={x} cy="24" r="2.6" fill={hi} />
          ))}
        </g>
      );
    case 10: // 圆锥齿轮正交传动
      return (
        <g>
          <line x1="42" y1="52" x2="146" y2="52" stroke={aux} strokeDasharray="4 3" strokeWidth="1.1" />
          <line x1="146" y1="52" x2="146" y2="100" stroke={aux} strokeDasharray="4 3" strokeWidth="1.1" />
          <polygon points="74,30 112,40 112,64 74,74" fill={c} fillOpacity="0.25" stroke={c} strokeWidth="2" strokeLinejoin="round" />
          <line x1="44" y1="52" x2="74" y2="52" stroke={ink} strokeWidth="5" strokeLinecap="round" />
          <polygon points="116,64 176,64 190,84 102,84" fill={hi} fillOpacity="0.24" stroke={hi} strokeWidth="2" strokeLinejoin="round" />
          <line x1="146" y1="84" x2="146" y2="100" stroke={ink} strokeWidth="6" strokeLinecap="round" />
          <circle cx="146" cy="52" r="3" fill="#ef4444" />
        </g>
      );
    case 11: // 棘轮单向间歇机构
      return (
        <g>
          <path d={gearPath(124, 58, 25, 34, 12, 0.2)} fill={c} fillOpacity="0.22" stroke={c} strokeWidth="1.8" />
          <circle cx="124" cy="58" r="7" fill="none" stroke={ink} strokeWidth="1.6" />
          <line x1="124" y1="58" x2="68" y2="82" stroke={hi} strokeWidth="3.5" strokeLinecap="round" />
          <line x1="68" y1="82" x2="98" y2="42" stroke={hi} strokeWidth="3" strokeLinecap="round" />
          <line x1="66" y1="26" x2="104" y2="31" stroke={ink} strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="68" cy="82" r="3.6" fill="var(--thumb-bg)" stroke={hi} strokeWidth="2" />
          <circle cx="66" cy="26" r="3.4" fill={ink} />
        </g>
      );
    case 12: // 万向节 (虎克铰)
      return (
        <g>
          <line x1="32" y1="56" x2="88" y2="56" stroke={c} strokeWidth="4.5" strokeLinecap="round" />
          <path d="M88,38 L112,38 L112,74 L88,74" fill="none" stroke={c} strokeWidth="3.2" strokeLinejoin="round" />
          <line x1="112" y1="36" x2="112" y2="76" stroke={hi} strokeWidth="3" />
          <line x1="98" y1="56" x2="126" y2="56" stroke={hi} strokeWidth="3" />
          <g transform="translate(112 56) rotate(22)">
            <path d="M24,-18 L0,-18 L0,18 L24,18" fill="none" stroke={ink} strokeWidth="3.2" strokeLinejoin="round" />
            <line x1="24" y1="0" x2="82" y2="0" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />
          </g>
          <circle cx="112" cy="56" r="4" fill={hi} />
        </g>
      );
    case 13: // 汽车锥齿轮差速器
      return (
        <g>
          <line x1="28" y1="56" x2="86" y2="56" stroke={c} strokeWidth="4.5" strokeLinecap="round" />
          <line x1="154" y1="56" x2="212" y2="56" stroke={hi} strokeWidth="4.5" strokeLinecap="round" />
          <rect x="86" y="26" width="68" height="60" rx="8" fill={aux} fillOpacity="0.14" stroke={ink} strokeWidth="1.8" />
          <rect x="76" y="20" width="10" height="72" rx="2" fill={c} fillOpacity="0.3" stroke={c} strokeWidth="1.8" />
          <polygon points="88,43 98,48 98,64 88,69" fill={c} fillOpacity="0.35" stroke={c} strokeWidth="1.5" />
          <polygon points="152,43 142,48 142,64 152,69" fill={hi} fillOpacity="0.35" stroke={hi} strokeWidth="1.5" />
          <polygon points="108,28 132,28 127,38 113,38" fill={ink} fillOpacity="0.3" stroke={ink} strokeWidth="1.5" />
          <polygon points="108,84 132,84 127,74 113,74" fill={ink} fillOpacity="0.3" stroke={ink} strokeWidth="1.5" />
          <line x1="120" y1="84" x2="120" y2="102" stroke={ink} strokeWidth="4" strokeLinecap="round" />
        </g>
      );
    case 14: // 摆动导杆机构 (牛头刨床)
      return (
        <g>
          <rect x="72" y="18" width="104" height="14" rx="3" fill={hi} fillOpacity="0.26" stroke={hi} strokeWidth="1.8" />
          <circle cx="120" cy="60" r="19" fill="none" stroke={c} strokeDasharray="3 3" strokeWidth="1.2" />
          <line x1="120" y1="96" x2="146" y2="25" stroke={ink} strokeWidth="5.5" strokeLinecap="round" />
          <line x1="120" y1="96" x2="146" y2="25" stroke="var(--thumb-bg)" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="120" y1="60" x2="133" y2="60" stroke={c} strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="133" cy="60" r="4" fill={hi} />
          <circle cx="120" cy="96" r="4.2" fill="var(--thumb-bg)" stroke={ink} strokeWidth="2" />
        </g>
      );
    case 15: // 同步带传动
      return (
        <g>
          <circle cx="68" cy="54" r="20" fill={c} fillOpacity="0.2" stroke={c} strokeWidth="2" />
          <circle cx="172" cy="54" r="28" fill={hi} fillOpacity="0.2" stroke={hi} strokeWidth="2" />
          <circle cx="116" cy="78" r="10" fill="var(--thumb-bg)" stroke={ink} strokeWidth="2" />
          <path
            d="M64,34 L168,26 A28,28 0 1 1 168,82 L118,68 L68,74 A20,20 0 1 1 64,34 Z"
            fill="none"
            stroke={c}
            strokeWidth="2.6"
          />
          <circle cx="68" cy="54" r="4" fill={c} />
          <circle cx="172" cy="54" r="5" fill={hi} />
        </g>
      );
    case 16: // 深沟球滚动轴承
      return (
        <g>
          <circle cx="120" cy="56" r="40" fill={c} fillOpacity="0.14" stroke={c} strokeWidth="2.2" />
          <circle cx="120" cy="56" r="31" fill="none" stroke={c} strokeWidth="1.4" />
          <circle cx="120" cy="56" r="20" fill={c} fillOpacity="0.18" stroke={c} strokeWidth="2" />
          <circle cx="120" cy="56" r="11" fill="var(--thumb-bg)" stroke={ink} strokeWidth="1.8" />
          {Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4).map((a, i) => (
            <circle
              key={i}
              cx={120 + 25.5 * Math.cos(a)}
              cy={56 + 25.5 * Math.sin(a)}
              r="4.6"
              fill={i >= 1 && i <= 3 ? "#ef4444" : hi}
              fillOpacity={i >= 1 && i <= 3 ? "0.85" : "0.75"}
            />
          ))}
        </g>
      );
    case 17: // 齿轮齿条转向机构
      return (
        <g>
          <rect x="74" y="64" width="92" height="10" rx="2" fill={c} fillOpacity="0.24" stroke={c} strokeWidth="1.8" />
          <circle cx="120" cy="52" r="12" fill={hi} fillOpacity="0.26" stroke={hi} strokeWidth="2" />
          <line x1="74" y1="69" x2="50" y2="50" stroke={ink} strokeWidth="2.4" />
          <line x1="166" y1="69" x2="186" y2="54" stroke={ink} strokeWidth="2.4" />
          <g transform="translate(46 42) rotate(22)">
            <rect x="-7" y="-18" width="14" height="36" rx="4" fill={c} fillOpacity="0.32" stroke={c} strokeWidth="2" />
          </g>
          <g transform="translate(194 42) rotate(15)">
            <rect x="-7" y="-18" width="14" height="36" rx="4" fill={c} fillOpacity="0.32" stroke={c} strokeWidth="2" />
          </g>
        </g>
      );
    case 18: // 螺旋千斤顶
      return (
        <g>
          <polygon points="86,96 154,96 142,60 98,60" fill={aux} fillOpacity="0.22" stroke={ink} strokeWidth="2" strokeLinejoin="round" />
          <rect x="102" y="52" width="36" height="10" rx="2" fill={hi} fillOpacity="0.32" stroke={hi} strokeWidth="1.8" />
          <rect x="112" y="24" width="16" height="30" rx="2" fill={c} fillOpacity="0.25" stroke={c} strokeWidth="1.8" />
          {[30, 37, 44].map((y) => (
            <line key={y} x1="112" y1={y} x2="128" y2={y + 3} stroke={c} strokeWidth="1.6" />
          ))}
          <rect x="102" y="16" width="36" height="8" rx="3" fill={c} stroke={c} strokeWidth="1.5" />
          <line x1="120" y1="32" x2="184" y2="32" stroke={hi} strokeWidth="3.2" strokeLinecap="round" />
          <circle cx="184" cy="32" r="3.5" fill={hi} />
        </g>
      );
    case 19: // 滚子链传动与多边形效应
      return (
        <g>
          <polygon
            points="66,34 83,44 83,64 66,74 49,64 49,44"
            fill={c}
            fillOpacity="0.22"
            stroke={c}
            strokeWidth="2"
          />
          <circle cx="172" cy="54" r="28" fill={hi} fillOpacity="0.2" stroke={hi} strokeWidth="2" />
          <line x1="68" y1="34" x2="170" y2="26" stroke={ink} strokeWidth="3" strokeDasharray="7 3" />
          <path d="M68,74 Q120,90 170,82" fill="none" stroke={ink} strokeWidth="3" strokeDasharray="7 3" />
          <circle cx="66" cy="54" r="4" fill={c} />
          <circle cx="172" cy="54" r="5" fill={hi} />
        </g>
      );
    case 20: // 十字滑块联轴器 (欧德汉姆)
      return (
        <g>
          <ellipse cx="66" cy="60" rx="14" ry="28" fill={c} fillOpacity="0.22" stroke={c} strokeWidth="2" />
          <line x1="66" y1="32" x2="66" y2="88" stroke={c} strokeWidth="3" />
          <ellipse cx="120" cy="52" rx="14" ry="28" fill={hi} fillOpacity="0.26" stroke={hi} strokeWidth="2" />
          <line x1="120" y1="24" x2="120" y2="80" stroke={hi} strokeWidth="2.6" />
          <line x1="106" y1="52" x2="134" y2="52" stroke={hi} strokeWidth="2.6" />
          <ellipse cx="174" cy="52" rx="14" ry="28" fill={ink} fillOpacity="0.18" stroke={ink} strokeWidth="2" />
          <line x1="160" y1="52" x2="188" y2="52" stroke={ink} strokeWidth="3" />
          <line x1="26" y1="60" x2="52" y2="60" stroke={c} strokeWidth="4.5" strokeLinecap="round" />
          <line x1="188" y1="52" x2="214" y2="52" stroke={ink} strokeWidth="4.5" strokeLinecap="round" />
        </g>
      );
    case 21: // 不完全齿轮间歇机构
      return (
        <g>
          <circle cx="84" cy="56" r="24" fill={c} fillOpacity="0.16" stroke={c} strokeWidth="1.8" />
          <path d="M98,37 A24,24 0 0 1 108,68" fill="none" stroke={hi} strokeWidth="4.5" strokeDasharray="5 3" />
          <circle cx="154" cy="56" r="30" fill={hi} fillOpacity="0.18" stroke={hi} strokeWidth="1.8" />
          <path d="M126,45 A18,18 0 0 1 126,67" fill="var(--thumb-bg)" stroke={c} strokeWidth="2.2" />
          <circle cx="84" cy="56" r="3.5" fill={c} />
          <circle cx="154" cy="56" r="4" fill={hi} />
        </g>
      );
    case 22: // 单片摩擦离合器
      return (
        <g>
          <line x1="26" y1="56" x2="72" y2="56" stroke={ink} strokeWidth="5" strokeLinecap="round" />
          <rect x="72" y="22" width="14" height="68" rx="3" fill={c} fillOpacity="0.28" stroke={c} strokeWidth="2" />
          <rect x="96" y="26" width="9" height="60" rx="2" fill={hi} fillOpacity="0.38" stroke={hi} strokeWidth="1.8" />
          <rect x="114" y="26" width="12" height="60" rx="3" fill={c} fillOpacity="0.22" stroke={c} strokeWidth="1.8" />
          <path d="M132,26 L146,45 M132,86 L146,67" stroke={hi} strokeWidth="2.8" strokeLinecap="round" />
          <rect x="148" y="42" width="12" height="28" rx="3" fill={ink} fillOpacity="0.28" stroke={ink} strokeWidth="1.8" />
          <line x1="105" y1="56" x2="212" y2="56" stroke={hi} strokeWidth="4" strokeLinecap="round" />
        </g>
      );
    case 23: // 平行连杆机械手夹爪
    default:
      return (
        <g>
          <rect x="104" y="14" width="32" height="16" rx="3" fill={ink} fillOpacity="0.25" stroke={ink} strokeWidth="1.8" />
          <line x1="108" y1="30" x2="82" y2="58" stroke={c} strokeWidth="3" strokeLinecap="round" />
          <line x1="108" y1="22" x2="82" y2="50" stroke={c} strokeWidth="2.2" strokeLinecap="round" />
          <line x1="132" y1="30" x2="158" y2="58" stroke={c} strokeWidth="3" strokeLinecap="round" />
          <line x1="132" y1="22" x2="158" y2="50" stroke={c} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M82,48 L82,88 L94,88" fill="none" stroke={hi} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M158,48 L158,88 L146,88" fill="none" stroke={hi} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="102" y="64" width="36" height="24" rx="3" fill={c} fillOpacity="0.22" stroke={c} strokeWidth="1.8" />
        </g>
      );
  }
}

export function MechanismThumb({ num, tone }: { num: number; tone: string }) {
  return (
    <div className="mech-thumb" style={{ ["--thumb-tone" as string]: tone }} aria-hidden="true">
      <svg viewBox="0 0 240 112" className="mech-thumb-svg">
        <defs>
          <pattern id={`bp-grid-${num}`} width="16" height="16" patternUnits="userSpaceOnUse">
            <path d="M 16 0 L 0 0 0 16" fill="none" stroke="var(--thumb-grid)" strokeWidth="0.8" />
          </pattern>
        </defs>
        <rect width="240" height="112" fill={`url(#bp-grid-${num})`} />
        {renderSchematic(num, tone)}
      </svg>
    </div>
  );
}
