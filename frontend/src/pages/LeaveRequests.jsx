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
  MenuItem,
  Chip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Alert,
  TableSortLabel,
} from "@mui/material";

import SearchIcon from "@mui/icons-material/Search";

import { getLeaveRequests, reviewLeaveRequest } from "../api/leaveRequestApi";

const STATUS_COLOR = {
  "Chờ duyệt": "warning",
  "Đã duyệt": "success",
  "Không duyệt": "error",
};

function formatDay(iso) {
  const [y, m, d] = String(iso || "").slice(0, 10).split("-");
  return d ? `${d}/${m}/${y}` : iso || "--";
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

export default function LeaveRequests() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("Chờ duyệt");
  const [sortDir, setSortDir] = useState("asc"); // sắp xếp theo ngày nghỉ
  // Lọc ngày nghỉ "YYYY-MM-DD"; bỏ trống = không giới hạn phía đó
  // fromDay/toDay: khoảng đang áp dụng; draftFrom/draftTo: đang chọn trên ô,
  // chỉ áp dụng khi bấm "Xem".
  const [fromDay, setFromDay] = useState("");
  const [toDay, setToDay] = useState("");
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const draftChanged = draftFrom !== fromDay || draftTo !== toDay;

  function applyDays() {
    setFromDay(draftFrom);
    setToDay(draftTo);
  }

  function clearDays() {
    setDraftFrom("");
    setDraftTo("");
    setFromDay("");
    setToDay("");
  }
  const [review, setReview] = useState(null); // { item, duyet }
  const [lyDoAdmin, setLyDoAdmin] = useState("");
  const [saving, setSaving] = useState(false);
  const [dialogError, setDialogError] = useState("");

  useEffect(() => {
    load(statusFilter);
  }, [statusFilter]);

  async function load(filter = statusFilter) {
    setLoading(true);
    try {
      const res = await getLeaveRequests(filter);
      setItems(res.data.data || []);
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || "Không tải được yêu cầu nghỉ phép.");
    } finally {
      setLoading(false);
    }
  }

  function openReview(item, duyet) {
    setReview({ item, duyet });
    setLyDoAdmin("");
    setDialogError("");
  }

  async function submitReview() {
    if (!review) return;
    if (!review.duyet && !lyDoAdmin.trim()) {
      setDialogError("Nhập lý do không duyệt để tài xế biết.");
      return;
    }

    setSaving(true);
    setDialogError("");
    try {
      await reviewLeaveRequest(review.item.id, review.duyet, lyDoAdmin.trim());
      setReview(null);
      load();
    } catch (err) {
      setDialogError(err.response?.data?.message || "Lưu không thành công.");
    } finally {
      setSaving(false);
    }
  }

  // Sắp theo ngày nghỉ; cùng ngày thì yêu cầu gửi trước đứng trước.
  const sortedItems = items
    .filter((item) => {
      const day = String(item.ngay || "").slice(0, 10);
      return (!fromDay || day >= fromDay) && (!toDay || day <= toDay);
    })
    .sort((a, b) => {
    const byDay = String(a.ngay || "").localeCompare(String(b.ngay || ""));
    if (byDay) return sortDir === "asc" ? byDay : -byDay;
    return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
  });

  return (
    <Box sx={{ height: "100%", minHeight: 0, display: "flex", flexDirection: "column" }}>
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="center"
        mb={2}
        flexWrap="wrap"
        gap={1.5}
        sx={{ flexShrink: 0 }}
      >
        <Typography variant="h5" fontWeight={700}>
          Nghỉ phép tài xế
        </Typography>

        <Stack direction="row" gap={1.5} alignItems="center" flexWrap="wrap">
          <TextField
            select
            size="small"
            label="Trạng thái"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
            sx={{ minWidth: 180 }}
          >
            <MenuItem value="">Tất cả</MenuItem>
            <MenuItem value="Chờ duyệt">Chờ duyệt</MenuItem>
            <MenuItem value="Đã duyệt">Đã duyệt</MenuItem>
            <MenuItem value="Không duyệt">Không duyệt</MenuItem>
          </TextField>

          <TextField
            type="date"
            size="small"
            label="Nghỉ từ ngày"
            value={draftFrom}
            onChange={(e) => {
              const value = e.target.value;
              setDraftFrom(value);
              if (value && draftTo && draftTo < value) setDraftTo(value);
            }}
            onKeyDown={(e) => e.key === "Enter" && applyDays()}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ width: 170 }}
          />

          <TextField
            type="date"
            size="small"
            label="Đến ngày"
            value={draftTo}
            onChange={(e) => {
              const value = e.target.value;
              setDraftTo(value);
              if (value && draftFrom && draftFrom > value) setDraftFrom(value);
            }}
            onKeyDown={(e) => e.key === "Enter" && applyDays()}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: draftFrom || undefined } }}
            sx={{ width: 170 }}
          />

          <Button
            variant="contained"
            startIcon={<SearchIcon />}
            onClick={applyDays}
            disabled={!draftChanged}
          >
            Xem
          </Button>

          {(fromDay || toDay || draftFrom || draftTo) && (
            <Button size="small" onClick={clearDays}>
              Mọi ngày
            </Button>
          )}

          <Button variant="outlined" onClick={() => load()}>
            Tải lại
          </Button>
        </Stack>
      </Stack>

      <Paper sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <TableContainer sx={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <Table stickyHeader size="small" sx={{ minWidth: 1000 }}>
            <TableHead>
              <TableRow>
                <TableCell sortDirection={sortDir}>
                  <TableSortLabel
                    active
                    direction={sortDir}
                    onClick={() => setSortDir((dir) => (dir === "asc" ? "desc" : "asc"))}
                  >
                    Ngày nghỉ
                  </TableSortLabel>
                </TableCell>
                <TableCell>MSNV</TableCell>
                <TableCell>Họ tên</TableCell>
                <TableCell>SĐT</TableCell>
                <TableCell>Kho</TableCell>
                <TableCell>Lý do xin</TableCell>
                <TableCell>Gửi lúc</TableCell>
                <TableCell>Trạng thái</TableCell>
                <TableCell>Phản hồi admin</TableCell>
                <TableCell align="center">Thao tác</TableCell>
              </TableRow>
            </TableHead>

            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={10} align="center" sx={{ py: 6 }}>
                    <CircularProgress size={28} />
                  </TableCell>
                </TableRow>
              ) : sortedItems.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} align="center" sx={{ py: 4 }}>
                    {fromDay || toDay
                      ? `Không có yêu cầu nghỉ phép ${
                          fromDay && toDay
                            ? fromDay === toDay
                              ? `ngày ${formatDay(fromDay)}`
                              : `từ ${formatDay(fromDay)} đến ${formatDay(toDay)}`
                            : fromDay
                              ? `từ ngày ${formatDay(fromDay)}`
                              : `đến ngày ${formatDay(toDay)}`
                        }.`
                      : "Không có yêu cầu nghỉ phép."}
                  </TableCell>
                </TableRow>
              ) : (
                sortedItems.map((item) => (
                  <TableRow key={item.id} hover>
                    <TableCell sx={{ whiteSpace: "nowrap", fontWeight: 600 }}>
                      {formatDay(item.ngay)}
                      {item.phanCong && (
                        <Typography variant="caption" color="warning.dark" component="div">
                          Đã có phân công ngày này
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{item.Driver?.msnv || "--"}</TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{item.Driver?.hoTen || "--"}</TableCell>
                    <TableCell>{item.Driver?.soDienThoai || "--"}</TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{item.Driver?.kho || "--"}</TableCell>
                    <TableCell sx={{ maxWidth: 240 }}>{item.lyDoXin || "--"}</TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{formatDateTime(item.createdAt)}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        color={STATUS_COLOR[item.trangThai] || "default"}
                        label={item.trangThai}
                      />
                    </TableCell>
                    <TableCell sx={{ maxWidth: 240 }}>
                      {item.trangThai === "Chờ duyệt" ? "--" : item.lyDoAdmin || "--"}
                    </TableCell>
                    <TableCell align="center" sx={{ whiteSpace: "nowrap" }}>
                      {item.trangThai === "Chờ duyệt" ? (
                        <Stack direction="row" gap={1} justifyContent="center">
                          <Button
                            size="small"
                            variant="contained"
                            color="success"
                            onClick={() => openReview(item, true)}
                          >
                            Duyệt
                          </Button>
                          <Button
                            size="small"
                            variant="outlined"
                            color="error"
                            onClick={() => openReview(item, false)}
                          >
                            Không duyệt
                          </Button>
                        </Stack>
                      ) : (
                        <Stack alignItems="center" gap={0.5}>
                          <Typography variant="caption" color="text.secondary">
                            {item.reviewedBy ? `${item.reviewedBy} · ` : ""}
                            {formatDateTime(item.reviewedAt)}
                          </Typography>
                          {item.trangThai === "Đã duyệt" ? (
                            <Button
                              size="small"
                              variant="outlined"
                              color="error"
                              onClick={() => openReview(item, false)}
                            >
                              Hủy duyệt
                            </Button>
                          ) : (
                            <Button
                              size="small"
                              variant="outlined"
                              color="success"
                              onClick={() => openReview(item, true)}
                            >
                              Duyệt lại
                            </Button>
                          )}
                        </Stack>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      <Dialog open={Boolean(review)} onClose={() => !saving && setReview(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {review?.item?.trangThai && review.item.trangThai !== "Chờ duyệt"
            ? review?.duyet
              ? "Đổi quyết định: Duyệt nghỉ phép"
              : "Đổi quyết định: Hủy duyệt nghỉ phép"
            : review?.duyet
              ? "Duyệt nghỉ phép"
              : "Không duyệt nghỉ phép"}
        </DialogTitle>
        <DialogContent>
          <Typography sx={{ mb: 2 }}>
            {review?.item?.Driver?.hoTen} ({review?.item?.Driver?.msnv}) – ngày{" "}
            <b>{formatDay(review?.item?.ngay)}</b>
          </Typography>

          {review?.item?.trangThai && review.item.trangThai !== "Chờ duyệt" && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Hiện đang là "{review.item.trangThai}". Lưu xong, tài xế sẽ thấy quyết
              định mới trong app.
              {!review.duyet && " Tài xế có thể được xếp lịch lại ngày này."}
            </Alert>
          )}

          {review?.duyet && review?.item?.phanCong && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              Tài xế đã có phân công ngày này. Duyệt nghỉ xong nhớ đổi tài xế cho chuyến đó.
            </Alert>
          )}

          <TextField
            label={
              review?.duyet
                ? "Ghi chú (không bắt buộc)"
                : review?.item?.trangThai === "Đã duyệt"
                  ? "Lý do hủy duyệt"
                  : "Lý do không duyệt"
            }
            fullWidth
            multiline
            minRows={2}
            value={lyDoAdmin}
            onChange={(e) => setLyDoAdmin(e.target.value)}
            autoFocus
          />

          {dialogError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {dialogError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReview(null)} disabled={saving}>
            Hủy
          </Button>
          <Button
            variant="contained"
            color={review?.duyet ? "success" : "error"}
            onClick={submitReview}
            disabled={saving}
          >
            {saving
              ? "Đang lưu..."
              : review?.duyet
                ? "Duyệt"
                : review?.item?.trangThai === "Đã duyệt"
                  ? "Hủy duyệt"
                  : "Không duyệt"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
