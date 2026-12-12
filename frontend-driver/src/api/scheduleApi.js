import api from "./api";

// ==============================
// Lịch chạy từ hôm nay trở đi
// ==============================
export const getSchedule = (msnv) => {
  return api.get(`/assignments/schedule/${msnv}`);
};

// ==============================
// Xác nhận lịch 1 phân công
// ==============================
export const confirmLich = (id, msnv) => {
  return api.put(`/assignments/${id}/confirm-lich`, { msnv });
};

// ==============================
// Nghỉ phép
// ==============================
export const getMyLeaveRequests = (msnv) => {
  return api.get(`/leave-requests/mine/${msnv}`);
};

export const createLeaveRequest = (data) => {
  return api.post("/leave-requests", data);
};
