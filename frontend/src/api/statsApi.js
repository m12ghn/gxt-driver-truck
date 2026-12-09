import api from "./axios";

function dashboardParams(from, to, kho, loaiXe) {
  const params = new URLSearchParams();
  if (from) params.append("from", from);
  if (to) params.append("to", to);
  if (kho) params.append("kho", kho);
  if (loaiXe) params.append("loaiXe", loaiXe);
  const query = params.toString();
  return query ? `?${query}` : "";
}

export const getDashboardStats = (from, to, kho, loaiXe) => {
  return api.get(`/stats/dashboard${dashboardParams(from, to, kho, loaiXe)}`);
};

export const getAlerts = (from, to, kho, loaiXe) => {
  return api.get(`/stats/alerts${dashboardParams(from, to, kho, loaiXe)}`);
};

export const getReportStats = (from, to, kho, duAn) => {
  const params = new URLSearchParams();

  if (from) params.append("from", from);
  if (to) params.append("to", to);
  if (kho) params.append("kho", kho);
  if (duAn) params.append("duAn", duAn);

  return api.get(`/stats/report?${params.toString()}`);
};

export const exportReportExcel = (from, to, kho, duAn) => {
  const params = new URLSearchParams();

  if (from) params.append("from", from);
  if (to) params.append("to", to);
  if (kho) params.append("kho", kho);
  if (duAn) params.append("duAn", duAn);

  return api.get(`/stats/report/export?${params.toString()}`, {
    responseType: "blob",
  });
};
