import { useEffect, useRef, useState } from "react";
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
  IconButton,
  FormControlLabel,
  Checkbox,
  Chip,
} from "@mui/material";
import PushPinIcon from "@mui/icons-material/PushPin";
import CloseIcon from "@mui/icons-material/Close";
import AddPhotoAlternateIcon from "@mui/icons-material/AddPhotoAlternate";

import {
  getBroadcasts,
  createBroadcast,
  deleteBroadcast,
  uploadBroadcastImage,
  pinBroadcast,
} from "../api/notificationApi";
import LinkifiedText from "../components/LinkifiedText";

const MAX_IMAGES = 6;

function ImageThumbs({ urls, size = 72, onRemove }) {
  if (!urls?.length) return null;
  return (
    <Stack direction="row" gap={1} flexWrap="wrap">
      {urls.map((url, index) => (
        <Box key={url} sx={{ position: "relative" }}>
          <Box
            component="a"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            sx={{ display: "block" }}
          >
            <Box
              component="img"
              src={url}
              alt={`Ảnh ${index + 1}`}
              sx={{
                width: size,
                height: size,
                objectFit: "cover",
                borderRadius: 1.5,
                border: "1px solid",
                borderColor: "divider",
                display: "block",
              }}
            />
          </Box>
          {onRemove && (
            <IconButton
              size="small"
              onClick={() => onRemove(url)}
              sx={{
                position: "absolute",
                top: -8,
                right: -8,
                bgcolor: "background.paper",
                boxShadow: 1,
                p: 0.25,
                "&:hover": { bgcolor: "background.paper" },
              }}
            >
              <CloseIcon sx={{ fontSize: 16 }} />
            </IconButton>
          )}
        </Box>
      ))}
    </Stack>
  );
}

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
  const [images, setImages] = useState([]); // URL ảnh đã tải lên
  const [ghim, setGhim] = useState(false);
  const [uploading, setUploading] = useState(0); // số ảnh đang tải
  const fileInputRef = useRef(null);

  async function addImageFiles(files) {
    const list = [...files].filter((file) => file.type.startsWith("image/"));
    if (!list.length) return;

    const room = MAX_IMAGES - images.length - uploading;
    if (room <= 0) {
      setMessage({ type: "error", text: `Tối đa ${MAX_IMAGES} hình cho một thông báo.` });
      return;
    }

    const batch = list.slice(0, room);
    setMessage(
      list.length > room
        ? { type: "warning", text: `Chỉ thêm được ${room} hình nữa (tối đa ${MAX_IMAGES}).` }
        : null
    );
    setUploading((count) => count + batch.length);

    await Promise.all(
      batch.map(async (file) => {
        try {
          const url = await uploadBroadcastImage(file);
          setImages((prev) => [...prev, url]);
        } catch (err) {
          setMessage({
            type: "error",
            text: err.response?.data?.message || "Tải hình lên không thành công.",
          });
        } finally {
          setUploading((count) => count - 1);
        }
      })
    );
  }

  function handlePaste(event) {
    const files = [...(event.clipboardData?.files || [])].filter((file) =>
      file.type.startsWith("image/")
    );
    if (!files.length) return; // dán chữ -> để ô nhập xử lý bình thường
    event.preventDefault();
    addImageFiles(files);
  }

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
    if (uploading > 0) {
      setMessage({ type: "warning", text: "Đợi tải hình xong rồi gửi." });
      return;
    }
    if (!window.confirm("Gửi thông báo này cho TẤT CẢ tài xế?")) return;

    setSaving(true);
    setMessage(null);
    try {
      await createBroadcast({
        tieuDe: tieuDe.trim(),
        noiDung: noiDung.trim(),
        hinhAnh: images,
        ghim,
      });
      setTieuDe("");
      setNoiDung("");
      setImages([]);
      setGhim(false);
      setMessage({ type: "success", text: "Đã gửi. Tài xế sẽ thấy popup khi mở app." });
      load();
    } catch (err) {
      setMessage({ type: "error", text: err.response?.data?.message || "Gửi không thành công." });
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePin(item) {
    try {
      await pinBroadcast(item.id, !item.ghim);
      load();
    } catch (err) {
      alert(err.response?.data?.message || "Không ghim được thông báo.");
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

      <Paper
        component="form"
        onSubmit={handleSend}
        onPaste={handlePaste}
        sx={{ p: 2, mb: 2, flexShrink: 0 }}
      >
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
            helperText="Có thể dán link (https://...), tài xế bấm vào được. Dán hình (Ctrl + V) vào khung này để đính kèm."
            fullWidth
          />

          <Stack direction="row" gap={1.5} alignItems="center" flexWrap="wrap">
            <Button
              variant="outlined"
              startIcon={<AddPhotoAlternateIcon />}
              onClick={() => fileInputRef.current?.click()}
              disabled={images.length + uploading >= MAX_IMAGES}
            >
              Thêm hình
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                addImageFiles(e.target.files || []);
                e.target.value = "";
              }}
            />
            {uploading > 0 && (
              <Stack direction="row" gap={1} alignItems="center">
                <CircularProgress size={18} />
                <Typography variant="body2" color="text.secondary">
                  Đang tải {uploading} hình...
                </Typography>
              </Stack>
            )}
            {images.length > 0 && (
              <Typography variant="body2" color="text.secondary">
                {images.length}/{MAX_IMAGES} hình
              </Typography>
            )}
          </Stack>

          <ImageThumbs
            urls={images}
            onRemove={(url) => setImages((prev) => prev.filter((item) => item !== url))}
          />

          {message && <Alert severity={message.type}>{message.text}</Alert>}

          <FormControlLabel
            control={<Checkbox checked={ghim} onChange={(e) => setGhim(e.target.checked)} />}
            label="Ghim thông báo này (luôn nằm ở mục Đã ghim của tài xế, không tự ẩn sau 30 ngày)"
          />

          <Box>
            <Button type="submit" variant="contained" disabled={saving || uploading > 0}>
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
                    <TableCell sx={{ fontWeight: 600 }}>
                      {item.ghim && (
                        <Chip
                          icon={<PushPinIcon sx={{ fontSize: 14 }} />}
                          label="Đã ghim"
                          size="small"
                          color="warning"
                          sx={{ mr: 1, mb: 0.5 }}
                        />
                      )}
                      {item.tieuDe}
                    </TableCell>
                    <TableCell sx={{ maxWidth: 360, whiteSpace: "pre-line" }}>
                      {item.noiDung ? <LinkifiedText text={item.noiDung} /> : !item.hinhAnh?.length && "--"}
                      {item.hinhAnh?.length > 0 && (
                        <Box mt={item.noiDung ? 1 : 0}>
                          <ImageThumbs urls={item.hinhAnh} size={48} />
                        </Box>
                      )}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{item.createdBy || "--"}</TableCell>
                    <TableCell align="center">{item.soDaDoc} tài xế</TableCell>
                    <TableCell align="center">
                      <Stack direction="row" gap={1} justifyContent="center">
                        <Button
                          size="small"
                          variant={item.ghim ? "contained" : "outlined"}
                          color="warning"
                          startIcon={<PushPinIcon />}
                          onClick={() => handleTogglePin(item)}
                          sx={{ whiteSpace: "nowrap" }}
                        >
                          {item.ghim ? "Bỏ ghim" : "Ghim"}
                        </Button>
                        <Button size="small" color="error" variant="outlined" onClick={() => handleDelete(item)}>
                          Thu hồi
                        </Button>
                      </Stack>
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
