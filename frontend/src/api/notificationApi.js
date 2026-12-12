import api from "./axios";

// Thông báo chung gửi toàn bộ tài xế
export const getBroadcasts = () => api.get("/notifications/broadcasts");

export const createBroadcast = (data) => api.post("/notifications/broadcasts", data);

export const deleteBroadcast = (id) => api.delete(`/notifications/broadcasts/${id}`);
