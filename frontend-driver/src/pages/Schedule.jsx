import { useEffect, useState } from "react";
import {
  Box,
  Paper,
  Typography,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  Alert,
} from "@mui/material";

import RefreshIcon from "@mui/icons-material/Refresh";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";

import { getSchedule, confirmLich } from "../api/scheduleApi";
import BottomNav from "../components/BottomNav";
import NotificationBell from "../components/NotificationBell";
import CotList from "../components/CotList";

const TEAL = "#0F9B94";
const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayLabel(iso, today) {
  const [y, m, d] = String(iso).split("-");
  const weekday = WEEKDAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()];
  const date = `${weekday}, ${d}/${m}/${y}`;
  if (iso === today) return `Hôm nay – ${date}`;
  if (today && iso === addDays(today, 1)) return `Ngày mai – ${date}`;
  return date;
}

function formatDateTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}

export default function Schedule() {
  const user = JSON.parse(localStorage.getItem("driverUser") || "null");

  const [items, setItems] = useState([]);
  const [today, setToday] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState(null);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await getSchedule(user.msnv);
      setItems(res.data.data || []);
      setToday(res.data.today || "");
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Không tải được lịch. Vui lòng thử lại sau."
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirm(item) {
    setSavingId(item.id);
    setError("");
    try {
      const res = await confirmLich(item.id, user.msnv);
      setItems((list) =>
        list.map((row) =>
          row.id === item.id
            ? {
                ...row,
                lichXacNhan: true,
                lichXacNhanAt: res.data.data?.lichXacNhanAt || new Date().toISOString(),
              }
            : row
        )
      );
    } catch (err) {
      setError(err.response?.data?.message || "Xác nhận lịch không thành công.");
    } finally {
      setSavingId(null);
    }
  }

  const pending = items.filter((item) => !item.lichXacNhan).length;

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "#f4f6f8", p: 2, pb: 9 }}>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Typography
            sx={{ color: TEAL, fontWeight: 700, fontSize: 11, letterSpacing: 1.2, mb: 0.25 }}
          >
            GHN DRIVER
          </Typography>
          <Typography variant="h6" fontWeight="bold">
            Lịch chạy
          </Typography>
        </Box>

        <Box>
          <NotificationBell />
          <IconButton onClick={load}>
            <RefreshIcon />
          </IconButton>
        </Box>
      </Box>

      {pending > 0 && !loading && (
        <Alert severity="warning" sx={{ mb: 2, borderRadius: 2 }}>
          Bạn có {pending} lịch chưa xác nhận. Phải xác nhận lịch thì tới ngày
          chạy mới thấy chuyến để Check In.
        </Alert>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }}>
          {error}
        </Alert>
      )}

      {loading && (
        <Box display="flex" justifyContent="center" mt={4}>
          <CircularProgress />
        </Box>
      )}

      {!loading && !items.length && !error && (
        <Paper sx={{ p: 3, borderRadius: 3, textAlign: "center" }}>
          <Typography color="text.secondary">Chưa có lịch mới.</Typography>
        </Paper>
      )}

      {!loading &&
        items.map((item) => (
          <Paper key={item.id} sx={{ p: 2, borderRadius: 3, mb: 2 }}>
            <Box display="flex" justifyContent="space-between" alignItems="center" gap={1}>
              <Typography fontWeight={700}>{dayLabel(item.ngay, today)}</Typography>
              {item.lichXacNhan ? (
                <Chip size="small" color="success" label="Đã xác nhận" />
              ) : (
                <Chip size="small" color="warning" label="Chưa xác nhận" />
              )}
            </Box>

            <Typography variant="body2" sx={{ mt: 1 }}>
              <b>{item.duAn === "VUNG_HCM" ? "Bưu cục" : "Kho"}:</b> {item.kho}
            </Typography>
            <Typography variant="body2">
              <b>Xe:</b> {item.Vehicle?.bienSo || "—"}
              {item.Vehicle?.loaiXe ? ` (${item.Vehicle.loaiXe})` : ""}
              {"  ·  "}
              <b>Ca:</b> {item.ca}
            </Typography>

            {item.cots?.length ? (
              <CotList cots={item.cots} />
            ) : (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Chỉ chạy chuyến chính trong ca.
              </Typography>
            )}

            {item.lichXacNhan ? (
              item.lichXacNhanAt && (
                <Typography
                  variant="body2"
                  sx={{ mt: 1, color: "success.main", display: "flex", alignItems: "center", gap: 0.5 }}
                >
                  <CheckCircleIcon fontSize="small" />
                  Đã xác nhận lúc {formatDateTime(item.lichXacNhanAt)}
                </Typography>
              )
            ) : (
              <Button
                fullWidth
                variant="contained"
                size="large"
                sx={{ mt: 1.5, bgcolor: TEAL, fontWeight: 700 }}
                disabled={savingId === item.id}
                onClick={() => handleConfirm(item)}
              >
                {savingId === item.id ? "Đang xác nhận..." : "XÁC NHẬN LỊCH"}
              </Button>
            )}
          </Paper>
        ))}

      <BottomNav />
    </Box>
  );
}
