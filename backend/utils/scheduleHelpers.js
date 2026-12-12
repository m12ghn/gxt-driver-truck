function pad2(value) {
  return String(value).padStart(2, "0");
}

function parseExcelTime(value) {
  if (value == null || value === "") return "";

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    if (value > 0 && value < 1) {
      const minutes = Math.round(value * 24 * 60);
      return `${pad2(Math.floor(minutes / 60) % 24)}:${pad2(minutes % 60)}`;
    }
    if (value >= 1 && value < 24) {
      const hours = Math.floor(value);
      const minutes = Math.round((value - hours) * 60);
      return `${pad2(hours)}:${pad2(minutes % 60)}`;
    }
  }

  const text = String(value)
    .replace(/\u00a0/g, " ")
    .trim();
  const match = text.match(/(\d{1,2})[.:hH](\d{2})/);
  if (match) {
    let hours = Number(match[1]);
    if (/pm\b|ch\b|chiều/i.test(text) && hours < 12) hours += 12;
    if (/am\b|sa\b|sáng/i.test(text) && hours === 12) hours = 0;
    return `${pad2(hours)}:${match[2]}`;
  }
  return text;
}

// Chuẩn hóa tiêu đề cột: bỏ dấu, chữ thường, gộp khoảng trắng.
function normalizeHeader(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cotNumberOfHeader(header) {
  const match = normalizeHeader(header).match(/^cot\s*(\d)$/);
  return match ? Number(match[1]) : 0;
}

function isTimeInHeader(header) {
  return /^(time in|gio vao|gio bat dau|in)(_\d+)?$/.test(normalizeHeader(header));
}

function isTimeOutHeader(header) {
  return /^(time out|gio ra|gio ket thuc|out)(_\d+)?$/.test(normalizeHeader(header));
}

// Đọc các cột COT 1..5 theo VỊ TRÍ trong dòng tiêu đề: mỗi "COT n" đi kèm
// cột TIME IN / TIME OUT ngay sau nó. Không phụ thuộc file có đủ COT 2 hay
// không (bảng kế hoạch thường bỏ COT 2). timeRow là cùng dòng nhưng đọc
// dạng số (giờ Excel = phần lẻ của ngày) để không lệch múi giờ.
function parseCotsFromAoaRow(headerRow, valueRow, timeRow = valueRow) {
  const headers = headerRow || [];
  const cots = [];

  for (let j = 0; j < headers.length; j += 1) {
    const cot = cotNumberOfHeader(headers[j]);
    if (!cot) continue;

    const ma = String(valueRow?.[j] ?? "")
      .replace(/\u00a0/g, " ")
      .trim();
    if (!ma) continue;

    let timeIn = "";
    let timeOut = "";
    for (let k = j + 1; k < headers.length && !cotNumberOfHeader(headers[k]); k += 1) {
      if (!timeIn && isTimeInHeader(headers[k])) timeIn = parseExcelTime(timeRow?.[k]);
      else if (!timeOut && isTimeOutHeader(headers[k])) timeOut = parseExcelTime(timeRow?.[k]);
      if (timeIn && timeOut) break;
    }

    cots.push({ cot, ma, timeIn, timeOut });
  }

  return cots;
}

function sameCots(a, b) {
  return JSON.stringify(normalizeCots(a)) === JSON.stringify(normalizeCots(b));
}

// Ca theo giờ kết thúc COT 1 (18:30 = Ca 1, 19:30 = Ca 2).
function caFromCots(cots) {
  const first = normalizeCots(cots).find((item) => item.cot === 1);
  if (!first) return "";
  if (first.timeOut === "19:30") return "Ca 2";
  if (first.timeOut === "18:30") return "Ca 1";
  return "";
}

function normalizeCots(raw) {
  if (!raw) return [];
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      cot: Number(item.cot) || 0,
      ma: String(item.ma || "").trim(),
      timeIn: String(item.timeIn || "").trim(),
      timeOut: String(item.timeOut || "").trim(),
    }))
    .filter((item) => item.ma);
}

function parseCotsFromRow(row, cell) {
  const cots = [];

  for (const n of [1, 2, 3, 4, 5]) {
    const ma = String(
      cell(row, `COT ${n}`, `Cot ${n}`, `Cột ${n}`, `Cot${n}`) || ""
    ).trim();
    if (!ma) continue;

    const timeIn = parseExcelTime(
      cell(
        row,
        `COT ${n} IN`,
        `COT ${n} TIME IN`,
        `TIME IN ${n}`,
        n === 1 ? "TIME IN" : `TIME IN_${n - 1}`
      )
    );
    const timeOut = parseExcelTime(
      cell(
        row,
        `COT ${n} OUT`,
        `COT ${n} TIME OUT`,
        `TIME OUT ${n}`,
        n === 1 ? "TIME OUT" : `TIME OUT_${n - 1}`
      )
    );

    cots.push({ cot: n, ma, timeIn, timeOut });
  }

  return cots;
}

function ktcCots(cots) {
  return normalizeCots(cots).filter((item) => item.cot !== 1);
}

function isLichConfirmed(assignment) {
  return assignment?.lichXacNhan !== false;
}

function isTripInProgress(assignment) {
  return ["Đã Check In", "Chưa hoàn thành"].includes(assignment?.trangThai);
}

module.exports = {
  normalizeHeader,
  parseCotsFromAoaRow,
  sameCots,
  caFromCots,
  parseExcelTime,
  parseCotsFromRow,
  normalizeCots,
  ktcCots,
  isLichConfirmed,
  isTripInProgress,
};
