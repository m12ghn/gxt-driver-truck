import { useEffect, useState } from "react";

// Mốc theo giờ Việt Nam, không phụ thuộc múi giờ của điện thoại.
export const OLD_YEAR = 2026;
export const NEW_YEAR = 2027;
const NEW_YEAR_AT = Date.parse("2027-01-01T00:00:00+07:00");
// Hết ngày 03/01/2027 thì giao diện tự trở về như cũ.
const HIDE_AT = Date.parse("2027-01-04T00:00:00+07:00");

function currentPhase() {
  const now = Date.now();
  if (now >= HIDE_AT) return "off";
  return now >= NEW_YEAR_AT ? "after" : "before";
}

function currentParts() {
  const total = Math.max(0, Math.ceil((NEW_YEAR_AT - Date.now()) / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

// "before": đang đếm ngược, "after": đã sang năm mới, "off": hết dịp.
export function useNewYearPhase() {
  const [phase, setPhase] = useState(currentPhase);
  useEffect(() => {
    const timer = setInterval(() => setPhase(currentPhase()), 500);
    return () => clearInterval(timer);
  }, []);
  return phase;
}

export function useCountdown() {
  const [parts, setParts] = useState(currentParts);
  useEffect(() => {
    const timer = setInterval(() => {
      const next = currentParts();
      setParts((prev) =>
        prev.seconds === next.seconds && prev.minutes === next.minutes ? prev : next
      );
    }, 250);
    return () => clearInterval(timer);
  }, []);
  return parts;
}

export const twoDigits = (value) => String(value).padStart(2, "0");
