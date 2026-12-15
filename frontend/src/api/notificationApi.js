import api from "./axios";

// Thông báo chung gửi toàn bộ tài xế
export const getBroadcasts = () => api.get("/notifications/broadcasts");

export const createBroadcast = (data) => api.post("/notifications/broadcasts", data);

export const deleteBroadcast = (id) => api.delete(`/notifications/broadcasts/${id}`);

// Nén ảnh trước khi tải lên (cạnh dài tối đa 1600px, JPEG) để nhẹ và nhanh.
async function shrinkImage(file) {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // ảnh PNG nền trong suốt -> nền trắng
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], "image.jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

// Tải 1 ảnh đính kèm thông báo lên kho ảnh -> trả về URL
export const uploadBroadcastImage = async (file) => {
  const formData = new FormData();
  formData.append("image", await shrinkImage(file));
  const res = await api.post("/notifications/broadcasts/image", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data.url;
};

// Ghim / bỏ ghim thông báo chung
export const pinBroadcast = (id, ghim) =>
  api.put(`/notifications/broadcasts/${id}/pin`, { ghim });
