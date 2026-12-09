import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  Box,
  Grid,
  Paper,
  Typography,
  CircularProgress,
  LinearProgress,
  Stack,
  Chip,
  Button,
  IconButton,
  Tooltip,
  alpha,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Checkbox,
  ListItemText,
} from "@mui/material";

import { LineChart } from "@mui/x-charts/LineChart";

import AssignmentTurnedInIcon from "@mui/icons-material/AssignmentTurnedIn";
import LoginIcon from "@mui/icons-material/Login";
import TaskAltIcon from "@mui/icons-material/TaskAlt";
import ReportProblemIcon from "@mui/icons-material/ReportProblem";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import GpsOffIcon from "@mui/icons-material/GpsOff";
import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import LocalShippingIcon from "@mui/icons-material/LocalShipping";
import PersonIcon from "@mui/icons-material/Person";
import ShowChartIcon from "@mui/icons-material/ShowChart";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import NotificationsActiveIcon from "@mui/icons-material/NotificationsActive";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import WarehouseIcon from "@mui/icons-material/Warehouse";

import StatCard from "../components/StatCard";
import { getDashboardStats, getAlerts } from "../api/statsApi";
import { getWarehouses } from "../api/warehouseApi";
import { brand } from "../theme/brand";
import {
  formatKhoLabel,
  officialWarehouseNames,
  parseKhoList,
  shortKhoName,
  warehouses as fallbackWarehouses,
} from "../constants/warehouses";
import { isLocationScoped } from "../utils/userScope";

const REFRESH_MS = 45000;
const LOAI_XE_OPTIONS = ["Van", "Van điện", "1T9", "5T", "8T", "15T"];

function shortKho(kho) {
  if (!kho) return "Không rõ kho";
  return String(kho)
    .replace(/^Kho Giao Hàng Nặng\s*-\s*/i, "Kho ")
    .replace(/\s*-\s*HCM$/i, "");
}

function formatMinutes(minutes) {
  const value = Number(minutes) || 0;
  if (value < 60) return `${value} phút`;
  const h = Math.floor(value / 60);
  const m = value % 60;
  return m > 0 ? `${h} giờ ${m} phút` : `${h} giờ`;
}

function formatCheckInTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function groupAlertItems(items = []) {
  const map = new Map();
  for (const item of items) {
    const key = `${item.type}||${item.kho || ""}`;
    if (!map.has(key)) {
      map.set(key, {
        type: item.type,
        kho: item.kho || "Không rõ kho",
        label: item.label,
        count: 0,
        trips: [],
      });
    }
    const group = map.get(key);
    group.count += 1;
    group.trips.push({
      id: item.id,
      driverName: item.driverName,
      bienSo: item.bienSo,
      ca: item.ca,
      ngay: item.ngay,
      checkInTime: item.checkInTime,
      minutes: item.minutes || 0,
      detail: item.detail,
    });
  }
  return [...map.values()];
}

function groupAlertsByWarehouse(groups = []) {
  const map = new Map();

  for (const group of groups) {
    const kho = group.kho || "Không rõ kho";
    if (!map.has(kho)) {
      map.set(kho, {
        kho,
        choXacNhan: 0,
        late: 0,
        gps: 0,
        chuaCheckIn: 0,
        chuaHoanThanh: 0,
        lateTrips: [],
        missingTrips: [],
      });
    }

    const row = map.get(kho);
    if (group.type === "choXacNhan") row.choXacNhan += group.count;
    if (group.type === "late") {
      row.late += group.count;
      row.lateTrips = group.trips || [];
    }
    if (group.type === "gps") row.gps += group.count;
    if (group.type === "chuaCheckIn") {
      row.chuaCheckIn += group.count;
      row.missingTrips = group.trips || [];
    }
    if (group.type === "chuaHoanThanh") row.chuaHoanThanh += group.count;
  }

  return [...map.values()].sort((a, b) => {
    const score = (row) =>
      row.chuaCheckIn * 4 + row.late * 3 + row.choXacNhan * 2 + row.gps;
    return score(b) - score(a);
  });
}

function vietnamToday() {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
  });
}

function addDaysIso(iso, days) {
  const [year, month, day] = String(iso)
    .slice(0, 10)
    .split("-")
    .map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatVnDate(iso) {
  const text = String(iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const [year, month, day] = text.split("-");
  return `${day}/${month}/${year}`;
}

function SectionHeading({ children, sx }) {
  return (
    <Typography
      variant="subtitle1"
      fontWeight="bold"
      sx={{
        mb: 1.25,
        pl: 1.5,
        borderLeft: `4px solid ${brand.teal}`,
        color: "text.primary",
        ...sx,
      }}
    >
      {children}
    </Typography>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const user = JSON.parse(localStorage.getItem("user"));
  const todayStr = vietnamToday();
  const last7From = addDaysIso(todayStr, -6);
  const isWarehouse = user?.quyen === "WAREHOUSE";
  const isScoped = isLocationScoped(user);
  const managedKhoList = parseKhoList(user?.khoList || user?.kho);

  const [fromDate, setFromDate] = useState(last7From);
  const [toDate, setToDate] = useState(todayStr);
  const [selectedKho, setSelectedKho] = useState([]);
  const [selectedLoaiXe, setSelectedLoaiXe] = useState([]);
  const [khoOptions, setKhoOptions] = useState(
    isScoped && managedKhoList.length ? managedKhoList : fallbackWarehouses
  );
  const [stats, setStats] = useState(null);
  const [alerts, setAlerts] = useState({ counts: {}, items: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState(null);
  const [expandedKho, setExpandedKho] = useState(null);
  const [loadError, setLoadError] = useState("");
  const hasLoadedRef = useRef(false);
  const requestIdRef = useRef(0);
  const queryRef = useRef({
    fromDate: last7From,
    toDate: todayStr,
    selectedKho: [],
    selectedLoaiXe: [],
  });

  useEffect(() => {
    getWarehouses()
      .then((res) => {
        const list = officialWarehouseNames(res.data?.data || []);
        if (isScoped && managedKhoList.length) {
          setKhoOptions(
            list.filter((name) =>
              managedKhoList.some(
                (item) => item === name || shortKhoName(item) === shortKhoName(name)
              )
            )
          );
        } else if (list.length) {
          setKhoOptions(list);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadAll(true);

    const timer = setInterval(() => loadAll(false), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  function applyFiltersAndLoad() {
    queryRef.current = {
      fromDate,
      toDate,
      selectedKho,
      selectedLoaiXe,
    };
    loadAll(false);
  }

  async function loadAll(isFirst = false) {
    const requestId = ++requestIdRef.current;
    if (!hasLoadedRef.current) setLoading(true);
    else setRefreshing(true);

    const query = queryRef.current;
    const khoQuery = query.selectedKho.length
      ? query.selectedKho.join("|")
      : undefined;
    const loaiXeQuery = query.selectedLoaiXe.length
      ? query.selectedLoaiXe.join("|")
      : undefined;

    try {
      const statsRes = await getDashboardStats(
        query.fromDate,
        query.toDate,
        khoQuery,
        loaiXeQuery
      );
      if (requestId !== requestIdRef.current) return;
      setStats(statsRes.data.data);
      setLoadError("");
      setLoading(false);

      try {
        const alertsRes = await getAlerts(
          query.fromDate,
          query.toDate,
          khoQuery,
          loaiXeQuery
        );
        if (requestId !== requestIdRef.current) return;
        setAlerts(alertsRes.data.data || { counts: {}, items: [] });
      } catch (alertErr) {
        console.error(alertErr);
      }
      setRefreshedAt(new Date());
      hasLoadedRef.current = true;
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      console.error(err);
      const timedOut = err.code === "ECONNABORTED";
      setLoadError(
        err.response?.data?.message ||
          (timedOut
            ? "Dashboard tải quá lâu. Thử lại sau vài giây."
            : "Không tải được số liệu Dashboard.")
      );
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }

  if (loading) {
    return (
      <Box display="flex" justifyContent="center" mt={6}>
        <CircularProgress />
      </Box>
    );
  }

  if (!stats) {
    return (
      <Box mt={2}>
        <Typography color="error" mb={2}>
          {loadError || "Không tải được số liệu Dashboard."}
        </Typography>
        <Button variant="contained" onClick={() => loadAll(true)}>
          Thử lại
        </Button>
      </Box>
    );
  }

  const { today, vehicles, drivers, trend } = stats;
  const rangeFrom = stats.from || fromDate;
  const rangeTo = stats.to || toDate;
  const periodLabel =
    rangeFrom === rangeTo
      ? formatVnDate(rangeFrom)
      : `${formatVnDate(rangeFrom)} – ${formatVnDate(rangeTo)}`;
  const isSingleDay = rangeFrom === rangeTo;

  const overviewCards = [
    {
      title: isSingleDay ? "Tổng chuyến trong ngày" : "Tổng chuyến",
      value: today.total,
      icon: <AssignmentTurnedInIcon />,
      color: brand.teal,
    },
    {
      title: "Đã Check In",
      value: today.daCheckIn,
      icon: <LoginIcon />,
      color: "#f9a825",
    },
    {
      title: "Hoàn thành",
      value: today.hoanThanh,
      icon: <TaskAltIcon />,
      color: "#43a047",
    },
    {
      title: "Chưa hoàn thành (quá hạn)",
      value: today.chuaHoanThanh,
      icon: <ReportProblemIcon />,
      color: "#c62828",
    },
  ];

  const alertCounts = alerts.counts || {};
  const alertGroups =
    alerts.groups?.length > 0
      ? alerts.groups
      : groupAlertItems(alerts.items || []);
  const warehouseAlerts = groupAlertsByWarehouse(alertGroups);

  const alertCards = [
    {
      title: "Chưa Check In",
      value: alertCounts.chuaCheckIn ?? 0,
      icon: <LoginIcon />,
      color: "#d32f2f",
      hint: "sau 7:30 vẫn chưa Check In",
    },
    {
      title: "Trễ giờ Check In",
      value: alertCounts.late ?? today.late,
      icon: <AccessTimeIcon />,
      color: "#ef6c00",
      hint: "đã CI nhưng sau 7:30",
    },
    {
      title: "Vi phạm GPS",
      value: alertCounts.gpsViolation ?? today.gpsViolation,
      icon: <GpsOffIcon />,
      color: "#ad1457",
      hint: "Check In/Out ngoài bán kính kho",
    },
    {
      title: "Chờ kho xác nhận",
      value: alertCounts.choXacNhan ?? today.choXacNhan,
      icon: <HourglassEmptyIcon />,
      color: "#6a1b9a",
      hint: "còn pending trong khoảng đã chọn",
    },
  ];

  const refreshedLabel = refreshedAt
    ? refreshedAt.toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "";

  const trendLabels = trend.map((t) =>
    new Date(t.ngay + "T00:00:00").toLocaleDateString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
    })
  );

  const vehicleRate =
    vehicles.total > 0
      ? Math.round((vehicles.active / vehicles.total) * 100)
      : 0;

  const driverRate =
    drivers.total > 0
      ? Math.round((drivers.active / drivers.total) * 100)
      : 0;

  return (
    <Box sx={{ height: "100%", minHeight: 0, display: "flex", flexDirection: "column" }}>
      <Box sx={{ flexShrink: 0 }}>
      <Paper
        elevation={0}
        sx={{
          p: 2.5,
          mb: 2,
          borderRadius: 3,
          background: `linear-gradient(135deg, ${brand.black} 0%, #1c2a2a 55%, ${brand.tealDark} 100%)`,
          color: "#fff",
          border: `1px solid rgba(15,155,148,0.35)`,
        }}
      >
        <Typography
          sx={{
            color: brand.teal,
            fontWeight: 700,
            letterSpacing: 0.8,
            fontSize: 12,
            mb: 0.75,
            textTransform: "uppercase",
          }}
        >
          GIAO HÀNG.KÊNH BÁN LẺ.TOÀN QUỐC
        </Typography>

        <Stack
          direction="row"
          justifyContent="space-between"
          alignItems="flex-start"
          spacing={2}
        >
          <Box>
            <Typography variant="h5" fontWeight="bold">
              Xin chào, {user?.hoTen || "Admin"}
            </Typography>

            <Typography sx={{ opacity: 0.85, mt: 0.5 }}>
              Tổng quan hoạt động
              {selectedKho.length
                ? ` · ${selectedKho.map(shortKhoName).join(" · ")}`
                : isScoped &&
                  formatKhoLabel(
                    stats.khoList || stats.kho || user?.khoList || user?.kho
                  )
                ? ` ${formatKhoLabel(
                    stats.khoList || stats.kho || user?.khoList || user?.kho
                  )}`
                : ""}
              {selectedLoaiXe.length
                ? ` · ${selectedLoaiXe.join(" · ")}`
                : ""}{" "}
              {isSingleDay ? "ngày" : "từ"} {periodLabel}
            </Typography>
          </Box>

          <Stack direction="row" alignItems="center" spacing={1}>
            {refreshedLabel && (
              <Typography variant="caption" sx={{ opacity: 0.7 }}>
                Cập nhật {refreshedLabel}
              </Typography>
            )}
            <Tooltip title="Làm mới ngay">
              <IconButton
                size="small"
                onClick={() => loadAll(false)}
                disabled={refreshing}
                sx={{
                  color: brand.teal,
                  bgcolor: "rgba(15,155,148,0.15)",
                  "&:hover": { bgcolor: "rgba(15,155,148,0.28)" },
                }}
              >
                <RefreshIcon
                  fontSize="small"
                  sx={{
                    animation: refreshing ? "spin 0.8s linear infinite" : "none",
                    "@keyframes spin": {
                      to: { transform: "rotate(360deg)" },
                    },
                  }}
                />
              </IconButton>
            </Tooltip>
          </Stack>
        </Stack>

        <Stack
          component="form"
          direction="row"
          spacing={1.5}
          flexWrap="wrap"
          useFlexGap
          alignItems="center"
          onSubmit={(e) => {
            e.preventDefault();
            applyFiltersAndLoad();
          }}
          sx={{
            mt: 2,
            // Ô lọc nền trắng nằm trên banner tối: giữ chữ tối ở cả 2 chế độ
            "& .MuiInputBase-root, & .MuiInputBase-input, & .MuiSelect-select": {
              color: brand.ink,
            },
            "& .MuiInputLabel-root": { color: brand.gray },
            // Nhãn nổi trên viền: thêm nền trắng để không bị chìm vào banner tối
            "& .MuiInputLabel-shrink": {
              bgcolor: "#fff",
              px: 0.75,
              borderRadius: 0.5,
            },
            "& .MuiOutlinedInput-notchedOutline": {
              borderColor: "rgba(0,0,0,0.23)",
            },
            "& .MuiSvgIcon-root": { color: brand.gray },
            "& input[type=date]": { colorScheme: "light" },
          }}
        >
          <TextField
            type="date"
            size="small"
            label="Từ ngày"
            InputLabelProps={{ shrink: true }}
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value || last7From)}
            sx={{ bgcolor: "#fff", borderRadius: 1, minWidth: 170 }}
          />
          <TextField
            type="date"
            size="small"
            label="Đến ngày"
            InputLabelProps={{ shrink: true }}
            value={toDate}
            onChange={(e) => setToDate(e.target.value || todayStr)}
            sx={{ bgcolor: "#fff", borderRadius: 1, minWidth: 170 }}
          />
          {isScoped && khoOptions.length <= 1 ? (
            <TextField
              size="small"
              label="Kho"
              value={formatKhoLabel(khoOptions) || "Chưa gán kho"}
              InputProps={{ readOnly: true }}
              sx={{ bgcolor: "#fff", borderRadius: 1, minWidth: 200, maxWidth: 320 }}
            />
          ) : (
            <FormControl
              size="small"
              sx={{ minWidth: 260, maxWidth: 420, bgcolor: "#fff", borderRadius: 1 }}
            >
              <InputLabel id="dashboard-kho-label" shrink>
                Kho
              </InputLabel>
              <Select
                labelId="dashboard-kho-label"
                multiple
                displayEmpty
                notched
                label="Kho"
                value={selectedKho}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedKho(Array.isArray(next) ? next : parseKhoList(next));
                }}
                renderValue={(selected) =>
                  selected.length
                    ? selected.map(shortKhoName).join(" · ")
                    : "Tất cả kho"
                }
              >
                {khoOptions.map((item) => (
                  <MenuItem key={item} value={item}>
                    <Checkbox checked={selectedKho.includes(item)} />
                    <ListItemText
                      primary={shortKhoName(item)}
                      secondary={item}
                    />
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
          <FormControl
            size="small"
            sx={{ minWidth: 180, maxWidth: 280, bgcolor: "#fff", borderRadius: 1 }}
          >
            <InputLabel id="dashboard-loaixe-label" shrink>
              Loại xe
            </InputLabel>
            <Select
              labelId="dashboard-loaixe-label"
              multiple
              displayEmpty
              notched
              label="Loại xe"
              value={selectedLoaiXe}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedLoaiXe(Array.isArray(next) ? next : [next].filter(Boolean));
              }}
              renderValue={(selected) =>
                selected.length ? selected.join(" · ") : "Tất cả loại xe"
              }
            >
              {LOAI_XE_OPTIONS.map((item) => (
                <MenuItem key={item} value={item}>
                  <Checkbox checked={selectedLoaiXe.includes(item)} />
                  <ListItemText primary={item} />
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <Button
            type="submit"
            variant="contained"
            size="small"
            startIcon={<SearchIcon />}
            disabled={loading || refreshing}
            sx={{
              height: 40,
              px: 2,
              bgcolor: brand.teal,
              color: "#fff",
              boxShadow: "none",
              "&:hover": { bgcolor: brand.tealDark, boxShadow: "none" },
            }}
          >
            {loading || refreshing ? "ĐANG TẢI..." : "XEM"}
          </Button>
        </Stack>
        {(selectedKho.length > 0 || selectedLoaiXe.length > 0) && (
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap mt={1.25}>
            {selectedKho.map((kho) => (
              <Chip
                key={kho}
                size="small"
                label={shortKhoName(kho)}
                onDelete={() =>
                  setSelectedKho((prev) => prev.filter((item) => item !== kho))
                }
                sx={{ bgcolor: "rgba(255,255,255,0.92)", color: brand.ink }}
              />
            ))}
            {selectedLoaiXe.map((loaiXe) => (
              <Chip
                key={loaiXe}
                size="small"
                label={loaiXe}
                onDelete={() =>
                  setSelectedLoaiXe((prev) =>
                    prev.filter((item) => item !== loaiXe)
                  )
                }
                sx={{ bgcolor: "rgba(255,255,255,0.92)", color: brand.ink }}
              />
            ))}
          </Stack>
        )}
      </Paper>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: "auto", pb: 2 }}>

      <Paper
        elevation={0}
        sx={{
          p: 2,
          mb: 1.5,
          borderRadius: 3,
          border: "1px solid",
          borderColor: "divider",
        }}
      >
        <SectionHeading>
          Tình trạng chuyến {isSingleDay ? "trong ngày" : "theo khoảng ngày"}
        </SectionHeading>

        <Grid container spacing={1.25} mb={1.5}>
          {overviewCards.map((card) => (
            <Grid size={{ xs: 12, sm: 6, md: 3 }} key={card.title}>
              <StatCard {...card} />
            </Grid>
          ))}
        </Grid>

        <SectionHeading>Cần chú ý</SectionHeading>

        <Grid container spacing={1.25} mb={2}>
          {alertCards.map((card) => (
            <Grid size={{ xs: 12, sm: 6, md: 3 }} key={card.title}>
              <StatCard {...card} />
            </Grid>
          ))}
        </Grid>

        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          mb={1.25}
        >
          <Stack direction="row" alignItems="center" spacing={1}>
            <NotificationsActiveIcon sx={{ color: brand.teal, fontSize: 20 }} />
            <Typography variant="subtitle2" fontWeight={700}>
              Cảnh báo theo kho
            </Typography>
            {(alertCounts.total || 0) > 0 && (
              <Chip
                size="small"
                label={alertCounts.total}
                color="error"
                sx={{ height: 22, fontWeight: 700 }}
              />
            )}
          </Stack>

          <Button
            size="small"
            onClick={() => navigate("/assignments")}
            sx={{ fontWeight: 600, color: brand.teal }}
          >
            Xem phân công
          </Button>
        </Stack>

        {(warehouseAlerts || []).length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
            Không có cảnh báo cần xử lý.
          </Typography>
        ) : (
          <Grid container spacing={1.25}>
            {warehouseAlerts.map((row) => {
              const open = expandedKho === row.kho;
              const detailTrips = [
                ...row.missingTrips.map((trip) => ({
                  ...trip,
                  kind: "missing",
                })),
                ...row.lateTrips.map((trip) => ({ ...trip, kind: "late" })),
              ];

              return (
                <Grid size={{ xs: 12, sm: 6, lg: 4 }} key={row.kho}>
                  <Box
                    sx={{
                      height: "100%",
                      px: 1.5,
                      py: 1.25,
                      borderRadius: 2,
                      border: "1px solid",
                      borderColor: "divider",
                      bgcolor: "background.paper",
                    }}
                  >
                    <Stack
                      direction="row"
                      alignItems="center"
                      justifyContent="space-between"
                      spacing={1}
                    >
                      <Stack
                        direction="row"
                        alignItems="center"
                        spacing={1}
                        minWidth={0}
                      >
                        <Box
                          sx={{
                            width: 30,
                            height: 30,
                            borderRadius: 1.5,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            bgcolor: alpha(brand.teal, 0.12),
                            color: brand.teal,
                            flexShrink: 0,
                          }}
                        >
                          <WarehouseIcon sx={{ fontSize: 18 }} />
                        </Box>
                        <Typography fontWeight={800} fontSize={14} noWrap>
                          {shortKho(row.kho)}
                        </Typography>
                      </Stack>
                      {detailTrips.length > 0 && (
                        <IconButton
                          size="small"
                          onClick={() =>
                            setExpandedKho(open ? null : row.kho)
                          }
                          sx={{
                            p: 0.25,
                            transform: open ? "rotate(180deg)" : "none",
                            transition: "transform 0.15s ease",
                          }}
                        >
                          <KeyboardArrowDownIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Stack>

                    <Stack
                      direction="row"
                      spacing={0.5}
                      flexWrap="wrap"
                      useFlexGap
                      mt={1}
                    >
                      {row.chuaCheckIn > 0 && (
                        <Chip
                          size="small"
                          icon={<LoginIcon />}
                          label={`Chưa CI ${row.chuaCheckIn}`}
                          sx={{
                            height: 24,
                            fontWeight: 700,
                            bgcolor: alpha("#d32f2f", 0.12),
                            color: "#d32f2f",
                            "& .MuiChip-icon": {
                              color: "inherit",
                              fontSize: 16,
                            },
                          }}
                        />
                      )}
                      {row.late > 0 && (
                        <Chip
                          size="small"
                          icon={<AccessTimeIcon />}
                          label={`Trễ ${row.late}`}
                          sx={{
                            height: 24,
                            fontWeight: 700,
                            bgcolor: alpha("#ef6c00", 0.12),
                            color: "#ef6c00",
                            "& .MuiChip-icon": {
                              color: "inherit",
                              fontSize: 16,
                            },
                          }}
                        />
                      )}
                      {row.choXacNhan > 0 && (
                        <Chip
                          size="small"
                          icon={<HourglassEmptyIcon />}
                          label={`Chờ XN ${row.choXacNhan}`}
                          sx={{
                            height: 24,
                            fontWeight: 700,
                            bgcolor: alpha("#6a1b9a", 0.12),
                            color: "#6a1b9a",
                            "& .MuiChip-icon": {
                              color: "inherit",
                              fontSize: 16,
                            },
                          }}
                        />
                      )}
                      {row.gps > 0 && (
                        <Chip
                          size="small"
                          icon={<GpsOffIcon />}
                          label={`GPS ${row.gps}`}
                          sx={{
                            height: 24,
                            fontWeight: 700,
                            bgcolor: alpha("#ad1457", 0.12),
                            color: "#ad1457",
                            "& .MuiChip-icon": {
                              color: "inherit",
                              fontSize: 16,
                            },
                          }}
                        />
                      )}
                      {row.chuaHoanThanh > 0 && (
                        <Chip
                          size="small"
                          icon={<ReportProblemIcon />}
                          label={`Quá hạn ${row.chuaHoanThanh}`}
                          sx={{
                            height: 24,
                            fontWeight: 700,
                            bgcolor: alpha("#c62828", 0.12),
                            color: "#c62828",
                            "& .MuiChip-icon": {
                              color: "inherit",
                              fontSize: 16,
                            },
                          }}
                        />
                      )}
                    </Stack>

                    {open && detailTrips.length > 0 && (
                      <Stack spacing={0.5} sx={{ mt: 1.25 }}>
                        {detailTrips.map((trip) => (
                          <Stack
                            key={`${trip.kind}-${trip.id}`}
                            direction="row"
                            spacing={0.75}
                            alignItems="center"
                          >
                            {trip.kind === "late" ? (
                              <AccessTimeIcon
                                sx={{ fontSize: 14, color: "#ef6c00" }}
                              />
                            ) : (
                              <LoginIcon
                                sx={{ fontSize: 14, color: "#d32f2f" }}
                              />
                            )}
                            <Typography
                              variant="caption"
                              sx={{ color: "text.secondary", lineHeight: 1.45 }}
                            >
                              {trip.driverName} · {trip.bienSo}
                              {trip.checkInTime
                                ? ` · ${formatCheckInTime(trip.checkInTime)}`
                                : ""}
                              {trip.minutes
                                ? ` · ${formatMinutes(trip.minutes)}`
                                : ""}
                            </Typography>
                          </Stack>
                        ))}
                      </Stack>
                    )}
                  </Box>
                </Grid>
              );
            })}
          </Grid>
        )}
      </Paper>

      <SectionHeading sx={{ mb: 1 }}>Nguồn lực</SectionHeading>

      <Grid container spacing={1.5} mb={2}>
        <Grid size={{ xs: 12, sm: 6 }}>
          <Paper
            elevation={0}
            sx={{
              p: 2.5,
              borderRadius: 3,
              border: "1px solid",
              borderColor: "divider",
            }}
          >
            <Stack direction="row" alignItems="center" spacing={2} mb={1.5}>
              <Box
                sx={{
                  width: 48,
                  height: 48,
                  borderRadius: 2.5,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  bgcolor: alpha("#00897b", 0.12),
                  color: "#00897b",
                  flexShrink: 0,
                }}
              >
                <LocalShippingIcon />
              </Box>

              <Box flex={1}>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  fontWeight={500}
                >
                  Xe đang hoạt động
                </Typography>

                <Typography variant="h5" fontWeight="bold">
                  {vehicles.active}/{vehicles.total}
                </Typography>
              </Box>
            </Stack>

            <LinearProgress
              variant="determinate"
              value={vehicleRate}
              sx={{
                height: 8,
                borderRadius: 4,
                bgcolor: alpha("#00897b", 0.12),
                "& .MuiLinearProgress-bar": {
                  bgcolor: "#00897b",
                  borderRadius: 4,
                },
              }}
            />
          </Paper>
        </Grid>

        <Grid size={{ xs: 12, sm: 6 }}>
          <Paper
            elevation={0}
            sx={{
              p: 2.5,
              borderRadius: 3,
              border: "1px solid",
              borderColor: "divider",
            }}
          >
            <Stack direction="row" alignItems="center" spacing={2} mb={1.5}>
              <Box
                sx={{
                  width: 48,
                  height: 48,
                  borderRadius: 2.5,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  bgcolor: alpha("#37474f", 0.12),
                  color: "#37474f",
                  flexShrink: 0,
                }}
              >
                <PersonIcon />
              </Box>

              <Box flex={1}>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  fontWeight={500}
                >
                  Tài xế đang làm
                </Typography>

                <Typography variant="h5" fontWeight="bold">
                  {drivers.active}/{drivers.total}
                </Typography>
              </Box>
            </Stack>

            <LinearProgress
              variant="determinate"
              value={driverRate}
              sx={{
                height: 8,
                borderRadius: 4,
                bgcolor: alpha("#37474f", 0.12),
                "& .MuiLinearProgress-bar": {
                  bgcolor: "#37474f",
                  borderRadius: 4,
                },
              }}
            />
          </Paper>
        </Grid>
      </Grid>

      <Paper
        elevation={0}
        sx={{
          p: 3,
          borderRadius: 3,
          border: "1px solid",
          borderColor: "divider",
        }}
      >
        <Stack direction="row" alignItems="center" spacing={1} mb={2}>
          <ShowChartIcon color="primary" />

          <Typography variant="h6" fontWeight="bold">
            Xu hướng theo ngày ({periodLabel})
          </Typography>
        </Stack>

        <LineChart
          height={320}
          xAxis={[{ data: trendLabels, scaleType: "point" }]}
          series={[
            {
              data: trend.map((t) => t.total),
              label: "Tổng chuyến",
              color: brand.teal,
              curve: "monotone",
            },
            {
              data: trend.map((t) => t.hoanThanh),
              label: "Hoàn thành",
              color: "#43a047",
              curve: "monotone",
            },
            {
              data: trend.map((t) => t.late),
              label: "Trễ giờ",
              color: "#ef6c00",
              curve: "monotone",
            },
            {
              data: trend.map((t) => t.gpsViolation),
              label: "Vi phạm GPS",
              color: "#ad1457",
              curve: "monotone",
            },
          ]}
          grid={{ horizontal: true }}
          margin={{ left: 40 }}
        />
      </Paper>
      </Box>
    </Box>
  );
}
