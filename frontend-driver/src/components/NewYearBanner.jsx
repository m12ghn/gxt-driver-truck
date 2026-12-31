import { useRef, useState } from "react";
import { Button, Dialog, Stack } from "@mui/material";

import NewYearScene from "./NewYearScene";
import { NEW_YEAR, OLD_YEAR, twoDigits, useCountdown, useNewYearPhase } from "../utils/newYear";

function BannerClock() {
  const { days, hours, minutes, seconds } = useCountdown();
  return (
    <>
      {days > 0 && `${days} ngày `}
      {twoDigits(hours)}:{twoDigits(minutes)}:{twoDigits(seconds)}
    </>
  );
}

// Thẻ đếm ngược ở trang chủ, bấm vào mở khung cảnh toàn màn hình.
export default function NewYearBanner() {
  const phase = useNewYearPhase();
  const [open, setOpen] = useState(false);
  const sceneRef = useRef(null);

  if (phase === "off") return null;
  const after = phase === "after";

  return (
    <>
      <button type="button" className="ny-banner" onClick={() => setOpen(true)}>
        <span>
          <span className="ny-banner-title">
            {after ? "Chúc mừng năm mới" : `Năm ${OLD_YEAR} kết thúc sau`}
          </span>
          <span className="ny-banner-value">{after ? NEW_YEAR : <BannerClock />}</span>
        </span>
        <span className="ny-banner-cta">Bắn pháo hoa</span>
      </button>

      <Dialog
        fullScreen
        open={open}
        onClose={() => setOpen(false)}
        slotProps={{
          paper: { sx: { maxWidth: 480, mx: "auto", bgcolor: "#060d16" } },
          transition: { onEntered: () => sceneRef.current?.launch(3) },
        }}
      >
        <NewYearScene ref={sceneRef} phase={phase}>
          <Stack direction="row" spacing={1.5}>
            <Button
              fullWidth
              size="large"
              variant="contained"
              onClick={() => sceneRef.current?.launch(5)}
              sx={{ bgcolor: "#ffc65c", color: "#1b1405", fontWeight: 700, "&:hover": { bgcolor: "#ffb833" } }}
            >
              Bắn pháo hoa
            </Button>
            <Button
              fullWidth
              size="large"
              variant="outlined"
              onClick={() => setOpen(false)}
              sx={{ color: "#eaf3fb", borderColor: "#55708a" }}
            >
              Về trang chủ
            </Button>
          </Stack>
        </NewYearScene>
      </Dialog>
    </>
  );
}
