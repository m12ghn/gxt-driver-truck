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
  TextField,
} from "@mui/material";

import RefreshIcon from "@mui/icons-material/Refresh";

import { getMyLeaveRequests, createLeaveRequest } from "../api/scheduleApi";
import BottomNav from "../components/BottomNav";
import NotificationBell from "../components/NotificationBell";

const TEAL = "#0F9B94";

const STATUS_COLOR = {
  "Chờ duyệt": "warning",
  "Đã duyệt": "success",
  "Không duyệt": "error",
};

function vietnamToday() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
}

function formatDay(iso) {
  const [y, m, d] = String(iso || "").slice(0, 10).split("-");
  return d ? `${d}/${m}/${y}` : iso;
}

export default function Leave() {
  const user = JSON.parse(localStorage.getItem("driverUser") || "null");
  const today = vietnamToday();

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [ngay, setNgay] = useState("");
  const [lyDoXin, setLyDoXin] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    setLoading(true);
    try {
      const res = await getMyLeaveRequests(user.msnv);
      setItems(res.data.data || []);
    } catch (err) {
      setError(err.response?.data?.message || "Không tải được danh sách nghỉ phép.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSuccess("");

    if (!ngay) {
      setError("Chọn ngày muốn nghỉ.");
      return;
    }

    setSaving(true);
    try {
      await createLeaveRequest({ msnv: user.msnv, ngay, lyDoXin });
      setSuccess(`Đã gửi xin nghỉ ngày ${formatDay(ngay)}. Chờ admin duyệt.`);
      setNgay("");
      setLyDoXin("");
      load();
    } catch (err) {
      setError(err.response?.data?.message || "Gửi xin nghỉ không thành công.");
    } finally {
      setSaving(false);
    }
  }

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
            Xin nghỉ phép
          </Typography>
        </Box>

        <Box>
          <NotificationBell />
          <IconButton onClick={load}>
            <RefreshIcon />
          </IconButton>
        </Box>
      </Box>

      <Paper component="form" onSubmit={handleSubmit} sx={{ p: 2, borderRadius: 3, mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Mỗi lần chọn 1 ngày. Muốn nghỉ nhiều ngày thì gửi nhiều lần.
        </Typography>

        <TextField
          label="Ngày nghỉ"
          type="date"
          fullWidth
          value={ngay}
          onChange={(e) => setNgay(e.target.value)}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: today } }}
          sx={{ mb: 1.5 }}
        />

        <TextField
          label="Lý do (không bắt buộc)"
          fullWidth
          multiline
          minRows={2}
          value={lyDoXin}
          onChange={(e) => setLyDoXin(e.target.value)}
          sx={{ mb: 1.5 }}
        />

        {error && (
          <Alert severity="error" sx={{ mb: 1.5 }}>
            {error}
          </Alert>
        )}
        {success && (
          <Alert severity="success" sx={{ mb: 1.5 }}>
            {success}
          </Alert>
        )}

        <Button
          type="submit"
          fullWidth
          variant="contained"
          size="large"
          disabled={saving}
          sx={{ bgcolor: TEAL, fontWeight: 700 }}
        >
          {saving ? "Đang gửi..." : "GỬI XIN NGHỈ"}
        </Button>
      </Paper>

      <Typography fontWeight={700} sx={{ mb: 1 }}>
        Các ngày đã xin
      </Typography>

      {loading && (
        <Box display="flex" justifyContent="center" mt={2}>
          <CircularProgress />
        </Box>
      )}

      {!loading && !items.length && (
        <Paper sx={{ p: 2, borderRadius: 3, textAlign: "center" }}>
          <Typography color="text.secondary">Chưa xin nghỉ ngày nào.</Typography>
        </Paper>
      )}

      {!loading &&
        items.map((item) => (
          <Paper key={item.id} sx={{ p: 2, borderRadius: 3, mb: 1.5 }}>
            <Box display="flex" justifyContent="space-between" alignItems="center">
              <Typography fontWeight={700}>{formatDay(item.ngay)}</Typography>
              <Chip
                size="small"
                color={STATUS_COLOR[item.trangThai] || "default"}
                label={item.trangThai}
              />
            </Box>

            {item.lyDoXin && (
              <Typography variant="body2" sx={{ mt: 0.75 }}>
                <b>Lý do:</b> {item.lyDoXin}
              </Typography>
            )}

            {item.trangThai !== "Chờ duyệt" && item.lyDoAdmin && (
              <Typography
                variant="body2"
                sx={{
                  mt: 0.75,
                  p: 1,
                  borderRadius: 1.5,
                  bgcolor: item.trangThai === "Đã duyệt" ? "#ecfdf5" : "#fef2f2",
                }}
              >
                <b>Admin phản hồi:</b> {item.lyDoAdmin}
              </Typography>
            )}
          </Paper>
        ))}

      <BottomNav />
    </Box>
  );
}
