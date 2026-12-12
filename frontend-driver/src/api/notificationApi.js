import api from "./api";

// Thông báo của tài xế (30 ngày gần nhất)
export const getMyNotifications = (msnv) => {
  return api.get(`/notifications/mine/${msnv}`);
};

// Đánh dấu đã đọc. ids bỏ trống = đọc hết.
export const markNotificationsRead = (msnv, ids) => {
  return api.put("/notifications/read", { msnv, ids });
};
