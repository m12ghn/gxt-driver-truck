import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Badge,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  IconButton,
  Typography,
} from "@mui/material";

import NotificationsIcon from "@mui/icons-material/Notifications";
import EventNoteIcon from "@mui/icons-material/EventNote";
import BeachAccessIcon from "@mui/icons-material/BeachAccess";
import CampaignIcon from "@mui/icons-material/Campaign";
import CloseIcon from "@mui/icons-material/Close";
import PushPinIcon from "@mui/icons-material/PushPin";

import LinkifiedText from "./LinkifiedText";

import {
  getMyNotifications,
  markNotificationsRead,
} from "../api/notificationApi";

const TEAL = "#0F9B94";
const POLL_MS = 60000;
const SHOWN_KEY = "driverNotiPopupShown";

const ICONS = {
  LICH: <EventNoteIcon sx={{ color: TEAL }} />,
  NGHI_PHEP: <BeachAccessIcon sx={{ color: "#ef6c00" }} />,
  CHUNG: <CampaignIcon sx={{ color: "#2563eb" }} />,
};

function formatTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}

function shownIds() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(SHOWN_KEY) || "[]"));
  } catch {
    return new Set();
  }
}

function rememberShown(ids) {
  const all = shownIds();
  ids.forEach((id) => all.add(id));
  sessionStorage.setItem(SHOWN_KEY, JSON.stringify([...all].slice(-200)));
}

function NotificationItem({ item, onOpen, onViewImage }) {
  return (
    <Box
      onClick={() => onOpen(item)}
      sx={{
        display: "flex",
        gap: 1.25,
        p: 1.5,
        mb: 1,
        borderRadius: 2,
        cursor: item.link ? "pointer" : "default",
        bgcolor: item.daDoc ? "#fff" : "#eefaf8",
        border: `1px solid ${item.daDoc ? "#e5e7eb" : "rgba(15,155,148,0.35)"}`,
      }}
    >
      <Box sx={{ pt: 0.25 }}>{ICONS[item.loai] || ICONS.CHUNG}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography fontWeight={item.daDoc ? 500 : 700}>
          {item.ghim && (
            <PushPinIcon sx={{ fontSize: 16, color: "#ef6c00", mr: 0.5, verticalAlign: "-2px" }} />
          )}
          {item.tieuDe}
        </Typography>
        {item.noiDung && (
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "pre-line", mt: 0.25 }}>
            <LinkifiedText text={item.noiDung} />
          </Typography>
        )}
        {item.hinhAnh?.length > 0 && (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, mt: 1 }}>
            {item.hinhAnh.map((url, index) => (
              <Box
                key={url}
                component="img"
                src={url}
                alt={`Hình ${index + 1}`}
                loading="lazy"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewImage?.(url);
                }}
                sx={{
                  width: item.hinhAnh.length === 1 ? "100%" : 96,
                  maxHeight: item.hinhAnh.length === 1 ? 260 : 96,
                  height: item.hinhAnh.length === 1 ? "auto" : 96,
                  objectFit: "cover",
                  borderRadius: 1.5,
                  border: "1px solid #e5e7eb",
                  cursor: "zoom-in",
                }}
              />
            ))}
          </Box>
        )}
        <Typography variant="caption" color="text.secondary">
          {formatTime(item.createdAt)}
        </Typography>
      </Box>
    </Box>
  );
}

// Chuông thông báo ở góc trên + popup thông báo mới khi mở app.
export default function NotificationBell() {
  const navigate = useNavigate();
  const user = JSON.parse(localStorage.getItem("driverUser") || "null");
  const msnv = user?.msnv;

  const [items, setItems] = useState([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [popupItems, setPopupItems] = useState([]);
  const [viewImage, setViewImage] = useState(null);

  const load = useCallback(async () => {
    if (!msnv) return;
    try {
      const res = await getMyNotifications(msnv);
      const list = res.data.data || [];
      setItems(list);

      // Popup: thông báo chưa đọc chưa từng bật popup trong phiên này
      const shown = shownIds();
      const fresh = list.filter((item) => !item.daDoc && !shown.has(item.id));
      if (fresh.length) {
        rememberShown(fresh.map((item) => item.id));
        setPopupItems(fresh);
      }
    } catch (err) {
      console.error(err);
    }
  }, [msnv]);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function markRead(ids) {
    setItems((list) =>
      list.map((item) => (!ids || ids.includes(item.id) ? { ...item, daDoc: true } : item))
    );
    try {
      await markNotificationsRead(msnv, ids);
    } catch (err) {
      console.error(err);
    }
  }

  function openItem(item) {
    markRead([item.id]);
    setDrawerOpen(false);
    setPopupItems([]);
    if (item.link) navigate(item.link);
  }

  function closePopup() {
    markRead(popupItems.map((item) => item.id));
    setPopupItems([]);
  }

  const unread = items.filter((item) => !item.daDoc).length;

  return (
    <>
      <IconButton onClick={() => setDrawerOpen(true)} aria-label="Thông báo">
        <Badge badgeContent={unread} color="error" max={99}>
          <NotificationsIcon />
        </Badge>
      </IconButton>

      <Drawer
        anchor="right"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        slotProps={{ paper: { sx: { width: "min(420px, 92vw)", bgcolor: "#f4f6f8" } } }}
      >
        <Box sx={{ p: 2 }}>
          <Box display="flex" justifyContent="space-between" alignItems="center" mb={1.5}>
            <Typography variant="h6" fontWeight={700}>
              Thông báo
            </Typography>
            {unread > 0 && (
              <Button size="small" onClick={() => markRead(null)}>
                Đánh dấu đã đọc hết
              </Button>
            )}
          </Box>

          {!items.length && (
            <Typography color="text.secondary" sx={{ mt: 2, textAlign: "center" }}>
              Chưa có thông báo nào.
            </Typography>
          )}

          {items.some((item) => item.ghim) && (
            <Box
              sx={{
                mb: 1.5,
                p: 1,
                pb: 0,
                borderRadius: 2,
                bgcolor: "#fff7ed",
                border: "1px solid #fed7aa",
              }}
            >
              <Typography
                variant="subtitle2"
                fontWeight={700}
                sx={{ color: "#c2410c", mb: 1, display: "flex", alignItems: "center", gap: 0.5 }}
              >
                <PushPinIcon sx={{ fontSize: 18 }} />
                Đã ghim
              </Typography>
              {items
                .filter((item) => item.ghim)
                .sort((a, b) => new Date(b.ghimAt || b.createdAt) - new Date(a.ghimAt || a.createdAt))
                .map((item) => (
                  <NotificationItem key={item.id} item={item} onOpen={openItem} onViewImage={setViewImage} />
                ))}
            </Box>
          )}

          {items.some((item) => item.ghim) && items.some((item) => !item.ghim) && (
            <Typography variant="subtitle2" fontWeight={700} color="text.secondary" sx={{ mb: 1 }}>
              Thông báo khác
            </Typography>
          )}

          {items
            .filter((item) => !item.ghim)
            .map((item) => (
              <NotificationItem key={item.id} item={item} onOpen={openItem} onViewImage={setViewImage} />
            ))}
        </Box>
      </Drawer>

      <Dialog open={popupItems.length > 0} onClose={closePopup} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>
          {popupItems.length > 1
            ? `Bạn có ${popupItems.length} thông báo mới`
            : "Thông báo mới"}
        </DialogTitle>
        <DialogContent>
          {popupItems.slice(0, 5).map((item) => (
            <NotificationItem key={item.id} item={item} onOpen={openItem} onViewImage={setViewImage} />
          ))}
          {popupItems.length > 5 && (
            <Typography variant="body2" color="text.secondary">
              Và {popupItems.length - 5} thông báo khác — bấm chuông để xem hết.
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={closePopup} sx={{ bgcolor: TEAL }}>
            Đã xem
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(viewImage)}
        onClose={() => setViewImage(null)}
        fullScreen
        slotProps={{ paper: { sx: { bgcolor: "#000" } } }}
      >
        <IconButton
          onClick={() => setViewImage(null)}
          sx={{ position: "absolute", top: 8, right: 8, color: "#fff", zIndex: 1, bgcolor: "rgba(0,0,0,0.4)" }}
          aria-label="Đóng"
        >
          <CloseIcon />
        </IconButton>
        <Box
          onClick={() => setViewImage(null)}
          sx={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", p: 1 }}
        >
          {viewImage && (
            <Box
              component="img"
              src={viewImage}
              alt="Hình thông báo"
              sx={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
            />
          )}
        </Box>
      </Dialog>
    </>
  );
}
