import { useEffect, useRef, useState } from "react";

import {
  Box,
  Typography,
  Paper,
  Table,
  TableContainer,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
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
  LinearProgress,
  Tooltip,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";

import AssignmentDialog from "../components/AssignmentDialog";
import WarehouseRejectDialog from "../components/WarehouseRejectDialog";
import WarehouseConfirmDialog from "../components/WarehouseConfirmDialog";
import WarehouseDetailDialog from "../components/WarehouseDetailDialog";
import AssignmentDetailDialog from "../components/AssignmentDetailDialog";

import {
  getAssignments,
  importAssignmentExcel,
  downloadAssignmentTemplate,
  deleteAssignment,
  exportAssignmentExcel,
  backfillOdoAi,
} from "../api/assignmentApi";
import { getWarehouses } from "../api/warehouseApi";
import {
  formatKhoLabel,
  parseKhoList,
  officialKhoName,
  khoMatches,
  officialWarehouseNames,
} from "../constants/warehouses";
import { DU_AN_GXT, isVungHcm } from "../constants/projects";
import { isLocationScoped } from "../utils/userScope";

function tripKm(item) {
  const start = Number(item?.odoCheckIn);
  const end = Number(item?.odoCheckOut);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round(end - start);
}

export default function Assignment({ duAn = DU_AN_GXT }) {

  const user = JSON.parse(
    localStorage.getItem("user") || "{}"
  );

  const isAdmin =
    user?.quyen === "SUPER_ADMIN" ||
    user?.quyen === "ADMIN";

  const isWarehouse =
    user?.quyen === "WAREHOUSE";
  const isScoped = isLocationScoped(user);

  const hcm = isVungHcm(duAn);
  const locationLabel = hcm ? "Bưu cục" : "Kho";
  const confirmLabel = hcm ? "AM xác nhận" : "Kho xác nhận";

  const userKhoList = parseKhoList(user?.khoList || user?.kho);

  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
  });

  // ==========================
  // Khoảng ngày xem
  // Mặc định chỉ xem ngày hôm nay
  // ==========================

  const [fromDate, setFromDate] =
    useState(today);

  const [toDate, setToDate] =
    useState(today);

  const [assignments, setAssignments] =
    useState([]);

  const [loading, setLoading] =
    useState(true);

  const [loadError, setLoadError] = useState("");

  const [openDialog, setOpenDialog] =
    useState(false);

  const [editingAssignment, setEditingAssignment] =
    useState(null);

  // ==========================
  // Kho xác nhận
  // ==========================

  const [openReject, setOpenReject] =
    useState(false);

  const [openConfirm, setOpenConfirm] =
    useState(false);

  const [openWarehouseDetail, setOpenWarehouseDetail] =
    useState(false);

  const [openAssignmentDetail, setOpenAssignmentDetail] =
    useState(false);

  const [selectedAssignment, setSelectedAssignment] =
    useState(null);

  // ==========================
  // Filter
  // ==========================

  const [search, setSearch] =
    useState("");

  const [statusFilter, setStatusFilter] =
    useState("");

  const [warehouseFilter, setWarehouseFilter] =
    useState("");

  const [khoFilter, setKhoFilter] = useState("");
  const [managedKhoList, setManagedKhoList] = useState(userKhoList);
  const [importState, setImportState] = useState(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!isScoped) return;
    getWarehouses()
      .then((res) => {
        const list = officialWarehouseNames(res.data?.data || []);
        if (list.length) setManagedKhoList(list);
      })
      .catch(() => {});
  }, [isScoped]);

  useEffect(() => {
    loadAssignments();
  }, [duAn]);

  async function loadAssignments() {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError("");

    try {
      const res = await getAssignments(fromDate, toDate, duAn);
      if (requestId !== requestIdRef.current) return;
      setAssignments(res.data?.data || []);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      console.error(err);
      setAssignments([]);
      setLoadError(
        err.response?.data?.message ||
          "Không tải được danh sách phân công."
      );
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }

  // Super Admin: quét lại ảnh ODO 7 ngày gần nhất bằng AI (chia lô, lặp tới khi xong)
  const [scanning, setScanning] = useState(false);

  async function handleScanOdoAi(retryMismatch = false) {
    const end = new Date();
    const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
    const fmt = (d) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(d);
    const from = fmt(start);
    const to = fmt(end);

    const question = retryMismatch
      ? `Đọc lại bằng AI các ảnh ODO đang bị LỆCH / không đọc được, từ ${from} đến ${to}?`
      : `Quét lại ảnh ODO bằng AI cho các chuyến từ ${from} đến ${to}?`;
    if (!window.confirm(question)) return;

    setScanning(true);
    const total = { scanned: 0, read: 0, unreadable: 0, failed: 0, mismatch: 0 };
    try {
      let afterId = 0;
      for (let i = 0; i < 100; i += 1) {
        const { data } = await backfillOdoAi({ from, to, afterId, limit: 6, retryMismatch });
        for (const key of Object.keys(total)) total[key] += data[key] || 0;
        afterId = data.nextAfterId;
        if (!data.remaining) break;
      }
      alert(
        `Đã quét ${total.scanned} chuyến: đọc được ${total.read}, không đọc được ${total.unreadable}, ` +
          `lệch ${total.mismatch}, lỗi ${total.failed}.`
      );
      loadAssignments();
    } catch (err) {
      console.error(err);
      alert(err?.response?.data?.message || "Quét ODO bằng AI thất bại.");
    } finally {
      setScanning(false);
    }
  }

  async function handleExportExcel() {

    try {

      const res =
        await exportAssignmentExcel(fromDate, toDate, duAn);

      const url = window.URL.createObjectURL(
        new Blob([res.data])
      );

      const link = document.createElement("a");

      link.href = url;
      link.setAttribute(
        "download",
        `phan-cong-${hcm ? "vung-hcm" : "gxt"}-${fromDate}_${toDate}.xlsx`
      );

      document.body.appendChild(link);
      link.click();
      link.remove();

      window.URL.revokeObjectURL(url);

    } catch (err) {

      console.error(err);

      alert("Xuất Excel thất bại.");

    }

  }

  async function handleDownloadTemplate() {
    try {
      const res = await downloadAssignmentTemplate(duAn);
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute(
        "download",
        hcm ? "mau-phan-cong-vung-hcm.xlsx" : "mau-phan-cong-gxt.xlsx"
      );
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      alert("Tải mẫu Excel thất bại.");
    }
  }

  function formatDate(date) {

    return new Date(date + "T00:00:00")
      .toLocaleDateString("vi-VN")
      .replace(/\//g, "-");

  }

  function formatTime(time) {

    if (!time) return "--";

    return new Date(time)
      .toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
      });

  }

  async function handleImport(event) {

    const file = event.target.files[0];
    event.target.value = "";

    if (!file) return;

    const busy = ["uploading", "processing"];
    setImportState({
      status: "uploading",
      fileName: file.name,
      percent: 0,
      imported: 0,
      errors: [],
      message: "Đã nhận file. Đang tải lên...",
    });

    try {

      const res = await importAssignmentExcel(file, (event) => {
        const total = event.total || file.size || 0;
        const percent = total
          ? Math.min(100, Math.round((event.loaded * 100) / total))
          : 0;
        setImportState((prev) => {
          if (!prev || !busy.includes(prev.status)) return prev;
          const done = percent >= 100;
          return {
            ...prev,
            status: done ? "processing" : "uploading",
            percent,
            message: done
              ? "Đã nhận file. Đang đọc Excel và lưu phân công..."
              : `Đã nhận file. Đang tải lên... ${percent}%`,
          };
        });
      }, duAn);

      setImportState((prev) => ({
        ...(prev || {}),
        status: "success",
        percent: 100,
        imported: res.data.imported || 0,
        errors: res.data.errors || [],
        message: `Import thành công ${res.data.imported || 0} dòng.${
          res.data.updated ? ` Cập nhật lịch ${res.data.updated} chuyến (tài xế cần xác nhận lại).` : ""
        }`,
      }));

      loadAssignments();

    } catch (err) {

      console.error(err);

      setImportState((prev) => ({
        ...(prev || {}),
        status: "error",
        percent: 0,
        imported: 0,
        errors: [],
        message: err.response?.data?.message || "Import thất bại.",
      }));

    }

  }

  async function handleDelete(item) {

    if (
      !window.confirm(
        "Bạn có chắc muốn xóa phân công này?"
      )
    ) {
      return;
    }

    try {

      await deleteAssignment(item.id);

      alert("Xóa thành công.");

      loadAssignments();

    } catch (err) {

      console.error(err);

      alert("Xóa thất bại.");

    }

  }

  function handleAssignmentSuccess() {

    loadAssignments();

  }

  function handleConfirmWarehouse(item) {
    setSelectedAssignment(item);
    setOpenWarehouseDetail(false);
    setOpenConfirm(true);
  }

  const khoOptions = [
    ...new Set(
      assignments
        .map((item) => (hcm ? item.kho : officialKhoName(item.kho)))
        .filter(Boolean)
    ),
  ].sort((a, b) => a.localeCompare(b, "vi"));

  const filteredAssignments = assignments.filter((item) => {

    const keyword = search.toLowerCase();

    const matchSearch =
      item.Vehicle?.bienSo?.toLowerCase().includes(keyword) ||
      item.Vehicle?.loaiXe?.toLowerCase().includes(keyword) ||
      item.Driver?.msnv?.toLowerCase().includes(keyword) ||
      item.Driver?.hoTen?.toLowerCase().includes(keyword) ||
      item.Driver?.soDienThoai?.toLowerCase().includes(keyword);

    const matchStatus =
      statusFilter === "" ||
      (statusFilter === "ODO_CANH_BAO"
        ? item.odoCanhBao?.length > 0
        : item.trangThai === statusFilter);

    const matchWarehouse =
      warehouseFilter === "" ||
      item.warehouseStatus === warehouseFilter;

    const matchKho = khoMatches(item.kho, khoFilter);

    return (
      matchSearch &&
      matchStatus &&
      matchWarehouse &&
      matchKho
    );

  });

  return (

    <Box sx={{ height: "100%", display: "flex", flexDirection: "column", minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>

      <Box sx={{ flexShrink: 0 }}>

      <Box
        display="flex"
        justifyContent="space-between"
        alignItems="center"
        mb={3}
        flexWrap="wrap"
        gap={2}
      >

        <Typography
          variant="h4"
          noWrap
        >
          {hcm ? "Phân công - Vùng HCM" : "Phân công - GXT"}
        </Typography>

        {isAdmin && (

          <Stack
            direction="row"
            spacing={1}
            flexWrap="nowrap"
            flexShrink={0}
          >

            <Button
              variant="outlined"
              size="small"
              onClick={() => {
                setEditingAssignment(null);
                setOpenDialog(true);
              }}
            >
              + PHÂN CÔNG
            </Button>

            <Button
              variant="outlined"
              size="small"
              onClick={handleDownloadTemplate}
            >
              TẢI MẪU
            </Button>

            <Button
              variant="contained"
              size="small"
              component="label"
              disabled={
                importState?.status === "uploading" ||
                importState?.status === "processing"
              }
            >
              {importState?.status === "uploading" ||
              importState?.status === "processing"
                ? "ĐANG IMPORT..."
                : "IMPORT EXCEL"}

              <input
                hidden
                type="file"
                accept=".xlsx,.xls"
                disabled={
                  importState?.status === "uploading" ||
                  importState?.status === "processing"
                }
                onChange={handleImport}
              />

            </Button>

          </Stack>

        )}

      </Box>

      <Paper
        sx={{
          p: 2,
          mb: 3,
        }}
      >

        <Stack
          component="form"
          direction="row"
          spacing={2}
          flexWrap="wrap"
          alignItems="center"
          mb={2}
          onSubmit={(e) => {
            e.preventDefault();
            loadAssignments();
          }}
        >

          <TextField
            type="date"
            size="small"
            label="Từ ngày"
            InputLabelProps={{ shrink: true }}
            value={fromDate}
            onChange={(e) =>
              setFromDate(e.target.value)
            }
          />

          <TextField
            type="date"
            size="small"
            label="Đến ngày"
            InputLabelProps={{ shrink: true }}
            value={toDate}
            onChange={(e) =>
              setToDate(e.target.value)
            }
          />

          <TextField
            size="small"
            label="Tìm BSX / Loại xe / MSNV / Tên / SĐT"
            value={search}
            onChange={(e) =>
              setSearch(e.target.value)
            }
            sx={{ width: 250 }}
          />

          {isScoped && managedKhoList.length <= 1 ? (
            <TextField
              size="small"
              label={locationLabel}
              value={formatKhoLabel(managedKhoList) || "Chưa gán kho"}
              InputProps={{ readOnly: true }}
              sx={{ minWidth: 180, maxWidth: 280 }}
            />
          ) : (
            <TextField
              select
              size="small"
              label={locationLabel}
              value={khoFilter}
              onChange={(e) =>
                setKhoFilter(e.target.value)
              }
              sx={{ minWidth: 180, maxWidth: 280 }}
            >
              <MenuItem value="">
                {isScoped ? `Tất cả ${locationLabel.toLowerCase()} phụ trách` : `Tất cả ${locationLabel.toLowerCase()}`}
              </MenuItem>

              {(isScoped ? managedKhoList : khoOptions).map((kho) => (
                <MenuItem key={kho} value={kho}>
                  {hcm ? kho : officialKhoName(kho)}
                </MenuItem>
              ))}
            </TextField>
          )}

          <TextField
            select
            size="small"
            label="Trạng thái chuyến"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value)
            }
            sx={{ width: 180 }}
          >

            <MenuItem value="">
              Tất cả
            </MenuItem>

            <MenuItem value="Chưa thực hiện">
              Chưa thực hiện
            </MenuItem>

            <MenuItem value="Đã Check In">
              Đã Check In
            </MenuItem>

            <MenuItem value="Chưa hoàn thành">
              Chưa hoàn thành
            </MenuItem>

            <MenuItem value="Hoàn thành">
              Hoàn thành
            </MenuItem>

            <MenuItem value="ODO_CANH_BAO">
              ODO cần kiểm tra
            </MenuItem>

          </TextField>

          <TextField
            select
            size="small"
            label="Trạng thái kho"
            value={warehouseFilter}
            onChange={(e) =>
              setWarehouseFilter(e.target.value)
            }
            sx={{ width: 180 }}
          >

            <MenuItem value="">
              Tất cả
            </MenuItem>

            <MenuItem value="Chờ xác nhận">
              Chờ xác nhận
            </MenuItem>

            <MenuItem value="Đã xác nhận">
              Đã xác nhận
            </MenuItem>

            <MenuItem value="Không xác nhận">
              Không xác nhận
            </MenuItem>

          </TextField>

          <Button
            type="submit"
            variant="contained"
            size="small"
            startIcon={<SearchIcon />}
            disabled={loading}
            sx={{ height: 40 }}
          >
            {loading ? "ĐANG TẢI..." : "XEM"}
          </Button>

        </Stack>

      </Paper>

      <Stack
        direction="row"
        spacing={2}
        mb={3}
      >

        <Chip
          color="primary"
          label={`Tổng: ${filteredAssignments.length}`}
        />

        <Chip
          color="warning"
          label={`Check In: ${
            filteredAssignments.filter(
              x => x.trangThai === "Đã Check In"
            ).length
          }`}
        />

        <Chip
          color="success"
          label={`Hoàn thành: ${
            filteredAssignments.filter(
              x => x.trangThai === "Hoàn thành"
            ).length
          }`}
        />

        <Chip
          color="info"
          label={`Đã xác nhận: ${
            filteredAssignments.filter(
              x => x.warehouseStatus === "Đã xác nhận"
            ).length
          }`}
        />

        <Chip
          color="error"
          label={`Không xác nhận: ${
            filteredAssignments.filter(
              x => x.warehouseStatus === "Không xác nhận"
            ).length
          }`}
        />

        {assignments.some((x) => x.odoCanhBao?.length > 0) && (
          <Chip
            color="warning"
            variant={statusFilter === "ODO_CANH_BAO" ? "filled" : "outlined"}
            label={`ODO cần kiểm tra: ${
              assignments.filter((x) => x.odoCanhBao?.length > 0).length
            }`}
            onClick={() =>
              setStatusFilter(statusFilter === "ODO_CANH_BAO" ? "" : "ODO_CANH_BAO")
            }
          />
        )}

      </Stack>

      </Box>

      <Paper sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {loading && <LinearProgress />}
        {loadError && (
          <Box px={2} py={1.5} display="flex" alignItems="center" gap={2}>
            <Typography color="error">{loadError}</Typography>
            <Button size="small" variant="outlined" onClick={loadAssignments}>
              Thử lại
            </Button>
          </Box>
        )}

        <TableContainer sx={{ flex: 1, minHeight: 0, overflow: "auto", WebkitOverflowScrolling: "touch" }}>
        <Table stickyHeader size="small" sx={{ minWidth: 1500 }}>

          <TableHead>

            <TableRow>

              <TableCell sx={{ whiteSpace: "nowrap" }}>Ngày</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>Ca</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{locationLabel}</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>Biển số</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>Loại xe</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>MSNV</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>Họ tên</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>SĐT</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>Check In</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>Check Out</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>Lịch</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>Trạng thái</TableCell>
              <TableCell sx={{ whiteSpace: "nowrap" }}>{confirmLabel}</TableCell>

              {isAdmin && (
                <TableCell align="center" sx={{ whiteSpace: "nowrap" }}>
                  Thao tác
                </TableCell>
              )}

            </TableRow>

          </TableHead>

          <TableBody>
          {loading && assignments.length === 0 ? (
            <TableRow>
              <TableCell colSpan={isAdmin ? 14 : 13} align="center" sx={{ py: 6 }}>
                <CircularProgress size={28} />
              </TableCell>
            </TableRow>
          ) : filteredAssignments.length === 0 ? (
            <TableRow>
              <TableCell colSpan={isAdmin ? 14 : 13} align="center" sx={{ py: 4 }}>
                Không có phân công trong khoảng đã xem.
              </TableCell>
            </TableRow>
          ) : filteredAssignments.map((item) => (

  <TableRow key={item.id} hover>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {formatDate(item.ngay)}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {item.ca}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {hcm ? item.kho : officialKhoName(item.kho)}
    </TableCell>


    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {item.Vehicle?.bienSo}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {item.Vehicle?.loaiXe || "--"}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {item.Driver?.msnv}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {item.Driver?.hoTen}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {item.Driver?.soDienThoai || "--"}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {formatTime(item.checkInTime)}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {formatTime(item.checkOutTime)}
    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap" }}>
      {item.lichXacNhan === false ? (
        <Chip label="Chưa nhận" color="warning" size="small" variant="outlined" />
      ) : (
        <Chip label="Đã nhận" color="success" size="small" variant="outlined" />
      )}
    </TableCell>

    <TableCell>

      {item.trangThai === "Chưa thực hiện" && (
        <Chip
          label="Chưa thực hiện"
          color="default"
          size="small"
        />
      )}

      {item.trangThai === "Đã Check In" && (
        <Chip
          label="Đã Check In"
          color="warning"
          size="small"
        />
      )}

      {item.trangThai === "Chưa hoàn thành" && (
        <Chip
          label="Chưa hoàn thành"
          color="error"
          size="small"
        />
      )}

      {item.odoCanhBao?.length > 0 && (
        <Tooltip
          arrow
          title={
            <Box sx={{ whiteSpace: "pre-line" }}>
              {item.odoCanhBao.map((text) => `• ${text}`).join("\n")}
            </Box>
          }
        >
          <Chip
            label="ODO cần kiểm tra"
            color="warning"
            size="small"
            sx={{ mb: 0.5, mr: 0.5 }}
          />
        </Tooltip>
      )}

      {item.trangThai === "Hoàn thành" && (
        <Stack direction="row" spacing={1} alignItems="center">
          <Chip
            label="Hoàn thành"
            color="success"
            size="small"
          />
          {tripKm(item) != null && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ whiteSpace: "nowrap", fontWeight: 600 }}
            >
              {tripKm(item)} km
            </Typography>
          )}
        </Stack>
      )}

    </TableCell>

    <TableCell sx={{ whiteSpace: "nowrap", verticalAlign: "middle" }}>

      {!item.warehouseStatus && (
        <Typography
          variant="body2"
          color="text.secondary"
        >
          --
        </Typography>
      )}

      {item.warehouseStatus === "Chờ xác nhận" && (

        isWarehouse ? (

          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            sx={{ flexWrap: "nowrap" }}
          >

            <Button
              variant="outlined"
              size="small"
              sx={{ whiteSpace: "nowrap" }}
              onClick={() => {
                setSelectedAssignment(item);
                setOpenAssignmentDetail(true);
              }}
            >
              Chi tiết
            </Button>

            <Button
              variant="contained"
              color="success"
              size="small"
              sx={{ whiteSpace: "nowrap" }}
              onClick={() =>
                handleConfirmWarehouse(item)
              }
            >
              Xác nhận
            </Button>

            <Button
              variant="outlined"
              color="error"
              size="small"
              sx={{ whiteSpace: "nowrap" }}
              onClick={() => {
                setSelectedAssignment(item);
                setOpenReject(true);
              }}
            >
              Không xác nhận
            </Button>

          </Stack>

        ) : (

          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            sx={{ flexWrap: "nowrap" }}
          >
            <Chip
              label="Chờ xác nhận"
              color="warning"
              size="small"
              sx={{ height: 24 }}
            />

            <Button
              variant="text"
              size="small"
              sx={{ whiteSpace: "nowrap", minWidth: "auto" }}
              onClick={() => {
                setSelectedAssignment(item);
                setOpenAssignmentDetail(true);
              }}
            >
              Chi tiết
            </Button>
          </Stack>

        )

      )}

      {(item.warehouseStatus === "Đã xác nhận" ||
        item.warehouseStatus === "Không xác nhận") && (

        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          sx={{ flexWrap: "nowrap" }}
        >

          <Chip
            label={item.warehouseStatus}
            color={
              item.warehouseStatus === "Đã xác nhận"
                ? "success"
                : "error"
            }
            size="small"
            sx={{ height: 24 }}
          />

          {!hcm &&
            item.warehouseStatus === "Đã xác nhận" &&
            item.maChuyenDi && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ whiteSpace: "nowrap" }}
              >
                Mã: {item.maChuyenDi}
              </Typography>
            )}

          {isWarehouse &&
            item.warehouseStatus === "Đã xác nhận" && (
              <Button
                variant="outlined"
                color="error"
                size="small"
                sx={{ whiteSpace: "nowrap" }}
                onClick={() => {
                  setSelectedAssignment(item);
                  setOpenReject(true);
                }}
              >
                Không xác nhận
              </Button>
            )}

          {isWarehouse &&
            item.warehouseStatus === "Không xác nhận" && (
              <Button
                variant="contained"
                color="success"
                size="small"
                sx={{ whiteSpace: "nowrap" }}
                onClick={() =>
                  handleConfirmWarehouse(item)
                }
              >
                Xác nhận lại
              </Button>
            )}

          <Button
            variant="text"
            size="small"
            sx={{ whiteSpace: "nowrap", minWidth: "auto" }}
            onClick={() => {
              setSelectedAssignment(item);
              setOpenWarehouseDetail(true);
            }}
          >
            {hcm ? "AM" : "Kho"}
          </Button>

          <Button
            variant="text"
            size="small"
            sx={{ whiteSpace: "nowrap", minWidth: "auto" }}
            onClick={() => {
              setSelectedAssignment(item);
              setOpenAssignmentDetail(true);
            }}
          >
            Chi tiết
          </Button>

        </Stack>

      )}

    </TableCell>

    {isAdmin && (

      <TableCell align="center">

        <Stack
          direction="row"
          spacing={0.5}
          justifyContent="center"
        >
          <Button
            size="small"
            onClick={() => {
              setEditingAssignment(item);
              setOpenDialog(true);
            }}
          >
            Sửa
          </Button>
          <Button
            color="error"
            size="small"
            onClick={() =>
              handleDelete(item)
            }
          >
            Xóa
          </Button>
        </Stack>

      </TableCell>

    )}

  </TableRow>

))}
          </TableBody>

        </Table>
        </TableContainer>

      </Paper>

      <Box
        display="flex"
        justifyContent="flex-end"
        mt={2}
      >

        {user?.quyen === "SUPER_ADMIN" && (
          <Button
            variant="outlined"
            sx={{ mr: 1 }}
            disabled={scanning}
            onClick={() => handleScanOdoAi(false)}
          >
            {scanning ? "Đang quét ODO..." : "Quét ODO bằng AI (7 ngày)"}
          </Button>
        )}

        {user?.quyen === "SUPER_ADMIN" && (
          <Button
            variant="outlined"
            color="warning"
            sx={{ mr: 1 }}
            disabled={scanning}
            onClick={() => handleScanOdoAi(true)}
          >
            Đọc lại chuyến lệch
          </Button>
        )}

        <Button
          variant="outlined"
          color="success"
          onClick={handleExportExcel}
        >
          Xuất Excel
        </Button>

      </Box>

      <AssignmentDialog
        open={openDialog}
        assignment={editingAssignment}
        duAn={duAn}
        onClose={() => {
          setOpenDialog(false);
          setEditingAssignment(null);
        }}
        onSuccess={handleAssignmentSuccess}
      />

      <WarehouseRejectDialog
        open={openReject}
        assignment={selectedAssignment}
        onClose={() => setOpenReject(false)}
        onSuccess={handleAssignmentSuccess}
      />

      <WarehouseConfirmDialog
        open={openConfirm}
        assignment={selectedAssignment}
        onClose={() => setOpenConfirm(false)}
        onSuccess={handleAssignmentSuccess}
      />

      <WarehouseDetailDialog
        open={openWarehouseDetail}
        assignment={selectedAssignment}
        onClose={() => setOpenWarehouseDetail(false)}
        canAdjust={isWarehouse}
        onReconfirm={(item) => {
          handleConfirmWarehouse(item);
        }}
        onReject={(item) => {
          setSelectedAssignment(item);
          setOpenWarehouseDetail(false);
          setOpenReject(true);
        }}
      />

      <AssignmentDetailDialog
        open={openAssignmentDetail}
        assignment={selectedAssignment}
        onClose={() => setOpenAssignmentDetail(false)}
        onUpdated={(next) => {
          setSelectedAssignment((prev) =>
            prev ? { ...prev, ...next } : next
          );
          loadAssignments();
        }}
      />

      <Dialog
        open={Boolean(importState)}
        onClose={() => {
          if (
            importState?.status === "uploading" ||
            importState?.status === "processing"
          ) {
            return;
          }
          setImportState(null);
        }}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>Import Excel phân công</DialogTitle>
        <DialogContent>
          <Typography fontWeight={600} mb={0.5}>
            {importState?.fileName || "Đang chọn file..."}
          </Typography>

          {(importState?.status === "uploading" ||
            importState?.status === "processing") && (
            <Box mt={1.5}>
              <LinearProgress
                variant={
                  importState.status === "uploading" && importState.percent > 0
                    ? "determinate"
                    : "indeterminate"
                }
                value={importState.percent || 0}
              />
              <Typography variant="body2" color="text.secondary" mt={1.25}>
                {importState.message}
              </Typography>
            </Box>
          )}

          {importState?.status === "success" && (
            <Box mt={1.5}>
              <Typography>
                {importState.message}
              </Typography>
              {importState.errors?.length > 0 && (
                <Box
                  mt={1.5}
                  sx={{
                    maxHeight: 240,
                    overflow: "auto",
                    p: 1.5,
                    bgcolor: "action.hover",
                    borderRadius: 1,
                    whiteSpace: "pre-wrap",
                    fontSize: 13,
                  }}
                >
                  <Typography fontWeight={700} mb={1}>
                    Có {importState.errors.length} dòng lỗi:
                  </Typography>
                  {importState.errors.join("\n")}
                </Box>
              )}
            </Box>
          )}

          {importState?.status === "error" && (
            <Typography color="error" mt={1.5}>
              {importState.message}
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            disabled={
              importState?.status === "uploading" ||
              importState?.status === "processing"
            }
            onClick={() => setImportState(null)}
          >
            {importState?.status === "uploading" ||
            importState?.status === "processing"
              ? "Đang xử lý..."
              : "Đóng"}
          </Button>
        </DialogActions>
      </Dialog>

    </Box>

  );

}