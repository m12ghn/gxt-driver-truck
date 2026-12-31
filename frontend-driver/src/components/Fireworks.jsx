import { useEffect, useImperativeHandle, useRef } from "react";

const PALETTES = [
  ["#ffd98a", "#ffb347", "#fff4d6"],
  ["#4fe0d6", "#0f9b94", "#d8fffb"],
  ["#ff9a6b", "#ff6a3d", "#ffe1d1"],
  ["#ffffff", "#cfe3ff", "#9cc3ff"],
];
const MAX_SPARKS = 900;

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const between = (min, max) => min + Math.random() * (max - min);

// Lớp pháo hoa vẽ bằng canvas, không chặn thao tác bấm bên dưới.
// ref.launch(count) bắn count quả; ref.launchAt(clientX, clientY) bắn tới một điểm.
// auto: tự bắn, "calm" là thưa (lúc đếm ngược), "party" là dồn dập (sang năm mới). Chỉ chạy vòng vẽ khi đang có pháo để đỡ hao pin.
export default function Fireworks({ ref, auto }) {
  const canvasRef = useRef(null);
  const engineRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    let width = 0;
    let height = 0;
    let frame = 0;
    let last = 0;
    let rockets = [];
    let sparks = [];
    let flashes = [];
    const timers = new Set();

    function resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    function explode(rocket) {
      const colors = pick(PALETTES);
      const count = Math.min(70, MAX_SPARKS - sparks.length);
      const power = between(130, 230);
      const shape = pick(["ball", "ball", "ring", "willow"]);
      flashes.push({ x: rocket.x, y: rocket.y, radius: power * 0.6, color: colors[0], left: 0.28 });
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * Math.PI * 2 + between(-0.05, 0.05);
        const speed =
          power * (shape === "ring" ? between(0.88, 1) : Math.sqrt(between(0.08, 1)));
        const life = shape === "willow" ? between(1.6, 2.6) : between(0.9, 1.7);
        sparks.push({
          x: rocket.x,
          y: rocket.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          color: shape === "willow" ? pick(PALETTES[0]) : pick(colors),
          twinkle: Math.random() < 0.4,
          size: between(1, 2.2),
          life,
          left: life,
        });
      }
    }

    function draw(now) {
      const dt = Math.min((now - last) / 1000, 0.04);
      last = now;

      // Làm mờ dần khung trước để tạo vệt sáng.
      ctx.globalCompositeOperation = "destination-out";
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgba(0,0,0,0.2)";
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = "lighter";

      rockets = rockets.filter((rocket) => {
        rocket.t += dt / rocket.duration;
        const ease = 1 - (1 - Math.min(rocket.t, 1)) ** 2;
        rocket.x = rocket.fromX + (rocket.toX - rocket.fromX) * ease;
        rocket.y = height + (rocket.toY - height) * ease;
        ctx.fillStyle = "#ffe9b8";
        ctx.beginPath();
        ctx.arc(rocket.x, rocket.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
        if (rocket.t < 1) return true;
        explode(rocket);
        return false;
      });

      // Quầng sáng loé lên lúc pháo nổ
      flashes = flashes.filter((flash) => {
        flash.left -= dt;
        if (flash.left <= 0) return false;
        const glow = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, flash.radius);
        glow.addColorStop(0, flash.color);
        glow.addColorStop(1, "transparent");
        ctx.globalAlpha = flash.left * 0.5;
        ctx.fillStyle = glow;
        ctx.fillRect(flash.x - flash.radius, flash.y - flash.radius, flash.radius * 2, flash.radius * 2);
        return true;
      });

      const drag = Math.exp(-1.7 * dt);
      sparks = sparks.filter((spark) => {
        spark.left -= dt;
        if (spark.left <= 0) return false;
        spark.vx *= drag;
        spark.vy = spark.vy * drag + 70 * dt;
        spark.x += spark.vx * dt;
        spark.y += spark.vy * dt;
        const fade = Math.min(1, (spark.left / spark.life) * 1.6);
        ctx.globalAlpha = spark.twinkle ? fade * between(0.3, 1) : fade;
        ctx.fillStyle = spark.color;
        ctx.beginPath();
        ctx.arc(spark.x, spark.y, spark.size, 0, Math.PI * 2);
        ctx.fill();
        return true;
      });
      ctx.globalAlpha = 1;

      if (rockets.length || sparks.length || flashes.length) {
        frame = requestAnimationFrame(draw);
      } else {
        frame = 0;
        ctx.clearRect(0, 0, width, height);
      }
    }

    function shoot(toX, toY) {
      if (rockets.length > 12) return;
      rockets.push({
        fromX: toX + between(-40, 40),
        toX,
        toY,
        x: toX,
        y: height,
        t: 0,
        duration: between(0.7, 1),
      });
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(draw);
      }
    }

    function launch(count = 1) {
      for (let i = 0; i < count; i += 1) {
        const timer = setTimeout(() => {
          timers.delete(timer);
          shoot(between(width * 0.12, width * 0.88), between(height * 0.08, height * 0.5));
        }, i * 220);
        timers.add(timer);
      }
    }

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    engineRef.current = {
      launch,
      launchAt(clientX, clientY) {
        const box = canvas.getBoundingClientRect();
        shoot(clientX - box.left, clientY - box.top);
      },
    };

    return () => {
      cancelAnimationFrame(frame);
      timers.forEach(clearTimeout);
      observer.disconnect();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    // Máy bật "giảm chuyển động" thì không tự bắn, vẫn bắn được bằng nút.
    if (!auto || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const party = auto === "party";
    engineRef.current?.launch(party ? 6 : 2);
    const timer = setInterval(() => {
      if (!document.hidden) engineRef.current?.launch(party && Math.random() < 0.5 ? 2 : 1);
    }, party ? 1100 : 2600);
    return () => clearInterval(timer);
  }, [auto]);

  useImperativeHandle(ref, () => ({
    launch: (count) => engineRef.current?.launch(count),
    launchAt: (x, y) => engineRef.current?.launchAt(x, y),
  }), []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
      }}
    />
  );
}
