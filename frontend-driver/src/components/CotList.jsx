import { Box, Typography, Chip } from "@mui/material";

const TEAL = "#0F9B94";

function timeRange(item) {
  if (item.timeIn && item.timeOut) return `${item.timeIn} – ${item.timeOut}`;
  return item.timeIn || item.timeOut || "";
}

// Danh sách cột chạy trong ngày: COT 1 = chuyến GXT, các cột sau = KTC.
export default function CotList({ cots, onlyKtc = false, title }) {
  const list = (cots || []).filter((item) => !onlyKtc || item.cot !== 1);
  if (!list.length) return null;

  return (
    <Box sx={{ mt: 1.5 }}>
      {title && (
        <Typography variant="body2" fontWeight={700} sx={{ mb: 0.75 }}>
          {title}
        </Typography>
      )}

      {list.map((item, index) => {
        const isGxt = item.cot === 1;
        return (
          <Box
            key={`${item.cot}-${item.ma}`}
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1,
              py: 0.75,
              px: 1.25,
              mb: 0.75,
              borderRadius: 2,
              bgcolor: isGxt ? "#eefaf8" : "#fff7ed",
              border: `1px solid ${isGxt ? "rgba(15,155,148,0.25)" : "rgba(239,108,0,0.25)"}`,
            }}
          >
            <Typography
              sx={{ fontWeight: 700, color: isGxt ? TEAL : "#ef6c00", minWidth: 18 }}
            >
              {index + 1}
            </Typography>

            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={700} sx={{ wordBreak: "break-all" }}>
                {item.ma}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {timeRange(item) || "Chưa có giờ"}
              </Typography>
            </Box>

            <Chip
              size="small"
              label={isGxt ? "GXT" : "KTC"}
              sx={{
                bgcolor: isGxt ? TEAL : "#ef6c00",
                color: "#fff",
                fontWeight: 700,
              }}
            />
          </Box>
        );
      })}
    </Box>
  );
}
