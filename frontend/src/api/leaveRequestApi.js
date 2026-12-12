import api from "./axios";

// Danh sách yêu cầu nghỉ phép của tài xế (lọc theo trạng thái nếu có)
export const getLeaveRequests = (trangThai) => {
  const query = trangThai ? `?trangThai=${encodeURIComponent(trangThai)}` : "";
  return api.get(`/leave-requests${query}`);
};

// Duyệt / không duyệt. Không duyệt thì bắt buộc lý do.
export const reviewLeaveRequest = (id, duyet, lyDoAdmin) => {
  return api.put(`/leave-requests/${id}/review`, { duyet, lyDoAdmin });
};
