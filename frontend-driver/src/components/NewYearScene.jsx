import { useImperativeHandle, useRef } from "react";

import Fireworks from "./Fireworks";
import { NEW_YEAR, OLD_YEAR, twoDigits, useCountdown } from "../utils/newYear";
import "./NewYearScene.css";

function Countdown() {
  const { days, hours, minutes, seconds } = useCountdown();
  const units = [
    ["giờ", hours],
    ["phút", minutes],
    ["giây", seconds],
  ];
  if (days > 0) units.unshift(["ngày", days]);

  // 10 giây cuối: đếm to giữa màn hình
  if (days + hours + minutes === 0 && seconds <= 10) {
    return (
      <div className="ny-final" role="timer" key={seconds}>
        {seconds}
      </div>
    );
  }

  return (
    <div className="ny-clock" role="timer">
      {units.map(([label, value]) => (
        <div className="ny-unit" key={label}>
          <b key={value}>{twoDigits(value)}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

function Truck() {
  return (
    <svg className="ny-truck" viewBox="0 0 124 48">
      <path d="M116 33 L124 30 V42 L116 38Z" fill="#ffe9a8" opacity="0.8" />
      <rect x="2" y="4" width="78" height="34" rx="2" fill="#0f9b94" />
      <path d="M2 6a2 2 0 0 1 2-2h12L30 21 16 38H4a2 2 0 0 1-2-2Z" fill="#0b1118" />
      <text x="54" y="27" textAnchor="middle" fontSize="17" fontWeight="700" fill="#fff" fontFamily="Roboto, sans-serif">
        GHN
      </text>
      <path d="M82 12h18l13 13 3 3v10H82Z" fill="#16202b" stroke="#3d566b" />
      <path d="M88 16h11l9 10H88Z" fill="#9fd4ea" />
      <rect x="2" y="37" width="114" height="3" fill="#05080c" />
      {[20, 96].map((x) => (
        <g key={x}>
          <circle cx={x} cy="40" r="7" fill="#05080c" stroke="#5c7285" />
          <circle cx={x} cy="40" r="2.5" fill="#a9bccb" />
        </g>
      ))}
    </svg>
  );
}

// Đèn trời: [vị trí ngang %, cỡ px, số giây bay, trễ]
const LANTERNS = [
  [8, 20, 19, -3], [24, 13, 25, -14], [41, 17, 22, -8],
  [60, 12, 27, -21], [76, 21, 20, -12], [91, 15, 24, -18],
];

function Lanterns() {
  return (
    <div className="ny-lanterns" aria-hidden="true">
      {LANTERNS.map(([left, size, duration, delay]) => (
        <i
          key={left}
          style={{
            left: `${left}%`,
            width: size,
            height: size * 1.3,
            animationDuration: `${duration}s, 5s`,
            animationDelay: `${delay}s, ${delay}s`,
          }}
        />
      ))}
    </div>
  );
}

// [x, rộng, cao] của từng toà nhà
const BUILDINGS = [
  [0, 34, 40], [30, 22, 58], [56, 40, 34], [92, 20, 70], [116, 34, 46],
  [152, 26, 62], [182, 44, 30], [222, 18, 78], [244, 36, 50], [284, 24, 64],
  [312, 42, 38], [350, 22, 72], [376, 36, 44], [416, 24, 60], [444, 36, 36],
];

function City() {
  return (
    <svg className="ny-city" viewBox="0 0 480 84" preserveAspectRatio="xMidYMax slice">
      {BUILDINGS.map(([x, w, h], index) => (
        <g key={x}>
          <rect x={x} y={84 - h} width={w} height={h} fill={index % 2 ? "#0b2233" : "#0e2a3d"} />
          {Array.from({ length: Math.floor((h - 8) / 10) }, (_, row) =>
            Array.from({ length: Math.floor((w - 6) / 8) }, (_, col) =>
              (index * 7 + row * 5 + col * 3) % 4 === 0 ? (
                <rect
                  key={`${row}-${col}`}
                  x={x + 5 + col * 8}
                  y={84 - h + 6 + row * 10}
                  width="3"
                  height="4"
                  fill="#ffd98a"
                  className={(row + col + index) % 3 === 0 ? "ny-window ny-blink" : "ny-window"}
                  style={{ animationDelay: `${-((index * 3 + row * 2 + col) % 9)}s` }}
                />
              ) : null
            )
          )}
        </g>
      ))}
    </svg>
  );
}

// Khung cảnh giao thừa. children là phần bên dưới (form đăng nhập, nút...).
export default function NewYearScene({ ref, phase, children }) {
  const fireworksRef = useRef(null);
  const after = phase === "after";

  useImperativeHandle(ref, () => ({
    launch: (count) => fireworksRef.current?.launch(count),
  }), []);

  return (
    <div className={after ? "ny ny-after" : "ny"}>
      <div className="ny-stars" />
      <div className="ny-stars ny-stars-2" />
      <div className="ny-meteor" />
      <Lanterns />
      <Fireworks ref={fireworksRef} auto={after ? "party" : "calm"} />

      <div
        className="ny-top"
        onClick={(e) => fireworksRef.current?.launchAt(e.clientX, e.clientY)}
      >
        <div className="ny-year">{after ? NEW_YEAR : OLD_YEAR}</div>
        <div className="ny-lead">{after ? "Chúc mừng năm mới!" : "kết thúc sau"}</div>
        {!after && <Countdown />}
        <p className="ny-thanks">
          {after
            ? "Chúc anh em tài xế năm mới nhiều sức khỏe, vạn dặm bình an."
            : `Cảm ơn anh em tài xế đã giữ hàng chạy suốt năm ${OLD_YEAR}.`}
        </p>
      </div>

      <div className="ny-road" aria-hidden="true">
        <div className="ny-beams">
          <div className="ny-beam" />
          <div className="ny-beam" />
          <div className="ny-beam" />
        </div>
        <City />
        <div className="ny-asphalt" />
        <Truck />
        <Truck />
      </div>

      <div className="ny-body">{children}</div>
    </div>
  );
}
