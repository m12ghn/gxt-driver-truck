import { useEffect, useState } from "react";
import {
  Box,
  Typography,
  Paper,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableContainer,
  CircularProgress,
  Button,
  Stack,
  TextField,
  Alert,
} from "@mui/material";

import { getBroadcasts, createBroadcast, deleteBroadcast } from "../api/notificationApi";

function formatDateTime(value) {
  if (!value) return "--";
  return new Date(value).toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export default function DriverNotifications() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tieuDe, setTieuDe] = useState("");
  const [noiDung, setNoiDung] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null); // { type, text }

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    try {
      const res = await getBroadcasts();
      setItems(res.data.data || []);
    } catch (err) {
      console.error(err);
      setMessage({ type: "error", text: err.response?.data?.message || "Không tải được thông báo." });
    } finally {
      setLoading(false);
    }
  }

  async function handleSend(e) {
    e.preventDefault();
    if (!tieuDe.trim()) {
      setMessage({ type: "error", text: "Nhập tiêu đề thông báo." });
      return;
    }
    if (!window.confirm("Gửi thông báo này cho TẤT CẢ tài xế?")) return;

    setSaving(true);
    setMessage(null);
    try {
      await createBroadcast({ tieuDe: tieuDe.trim(), noiDung: noiDung.trim() });
      setTieuDe("");
      setNoiDung("");
      setMessage({ type: "success", text: "Đã gửi. Tài xế sẽ thấy popup khi mở app." });
      load();
    } catch (err) {
      setMessage({ type: "error", text: err.response?.data?.message || "Gửi không thành công." });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(item) {
    if (!window.confirm(`Thu hồi thông báo "${item.tieuDe}"? Tài xế sẽ không còn thấy thông báo này.`)) {
      return;
    }
    try {
      await deleteBroadcast(item.id);
      load();
    } catch (err) {
      alert(err.response?.data?.message || "Thu hồi không thành công.");
    }
  }

  return (
    <Box sx={{ height: "100%", minHeight: 0, display: "flex", flexDirection: "column" }}>
      <Typography variant="h5" fontWeight={700} mb={2} sx={{ flexShrink: 0 }}>
        Thông báo tài xế
      </Typography>

      <Paper component="form" onSubmit={handleSend} sx={{ p: 2, mb: 2, flexShrink: 0 }}>
        <Typography fontWeight={600} mb={1.5}>
          Soạn thông báo gửi toàn bộ tài xế
        </Typography>

        <Stack gap={1.5}>
          <TextField
            label="Tiêu đề"
            size="small"
            value={tieuDe}
            onChange={(e) => setTieuDe(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 250 } }}
            fullWidth
          />
          <TextField
            label="Nội dung"
            multiline
            minRows={3}
            value={noiDung}
            onChange={(e) => setNoiDung(e.target.value)}
            fullWidth
          />

          {message && <Alert severity={message.type}>{message.text}</Alert>}

          <Box>
            <Button type="submit" variant="contained" disabled={saving}>
              {saving ? "Đang gửi..." : "Gửi cho tất cả tài xế"}
            </Button>
          </Box>
        </Stack>

        <Typography variant="body2" color="text.secondary" mt={1.5}>
          Thông báo về nghỉ phép và thay đổi lịch chạy được hệ thống tự gửi riêng cho từng tài xế.
        </Typography>
      </Paper>

      <Paper sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <TableContainer sx={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <Table stickyHeader size="small" sx={{ minWidth: 800 }}>
            <TableHead>
              <TableRow>
                <TableCell>Gửi lúc</TableCell>
                <TableCell>Tiêu đề</TableCell>
                <TableCell>Nội dung</TableCell>
                <TableCell>Người gửi</TableCell>
                <TableCell align="center">Đã đọc</TableCell>
                <TableCell align="center">Thao tác</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} align="center" sx={{ py: 6 }}>
                    <CircularProgress size={28} />
                  </TableCell>
                </TableRow>
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} align="center" sx={{ py: 4 }}>
                    Chưa gửi thông báo chung nào.
                  </TableCell>
                </TableRow>
              ) : (
                items.map((item) => (
                  <TableRow key={item.id} hover>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{formatDateTime(item.createdAt)}</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>{item.tieuDe}</TableCell>
                    <TableCell sx={{ maxWidth: 360, whiteSpace: "pre-line" }}>{item.noiDung || "--"}</TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{item.createdBy || "--"}</TableCell>
                    <TableCell align="center">{item.soDaDoc} tài xế</TableCell>
                    <TableCell align="center">
                      <Button size="small" color="error" variant="outlined" onClick={() => handleDelete(item)}>
                        Thu hồi
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
    </Box>
  );
}
