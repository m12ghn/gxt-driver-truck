const XLSX = require("xlsx");
const { Op } = require("sequelize");

const Assignment = require("../models/Assignment");
const Vehicle = require("../models/Vehicle");
const Driver = require("../models/Driver");
const User = require("../models/User");

const {
  normalizeMsnv,
  driverMatchesMsnv,
  parseNgay,
  assignmentDateText,
} = require("../utils/assignmentHelpers");
const {
  uploadBufferToSupabase,
  createSignedUpload,
  createSignedUploads,
} = require("../utils/uploadToSupabase");
const Warehouse = require("../models/Warehouse");
const { normalizeKhoName, SHORT_TO_OFFICIAL } = require("../utils/ensureWarehouses");
const { ensureWarehouseColumns } = require("../utils/ensureWarehouseColumns");
const { assertWarehouseAccess } = require("../utils/scopeHelpers");
const { parseDuAn, isVungHcm } = require("../constants/projects");
const LeaveRequest = require("../models/LeaveRequest");
const { ensureLeaveRequestsTable } = require("../utils/ensureLeaveRequestsTable");
const {
  normalizeHeader,
  parseCotsFromAoaRow,
  sameCots,
  caFromCots,
} = require("../utils/scheduleHelpers");
const { normalizeCa } = require("../utils/shiftHelpers");
const { notifyDrivers, isUpcoming, formatDay } = require("../utils/notify");

function cell(row, ...names) {
  const keys = Object.keys(row || {});

  for (const name of names) {
    if (row[name] != null && String(row[name]).trim() !== "") {
      return row[name];
    }

    const key = keys.find(
      (item) =>
        String(item).replace(/\u00a0/g, " ").trim().toLowerCase() ===
        name.toLowerCase()
    );

    if (key != null && String(row[key]).trim() !== "") {
      return row[key];
    }
  }

  return "";
}

// Đọc sheet đầu tiên. Trả về rows (object theo tiêu đề, tiêu đề trùng như
// "TIME IN" được đánh số TIME IN_1, TIME IN_2 giống sheet_to_json) và
// cotsByRow (các cột COT 1..5 kèm giờ, đọc theo vị trí cột).
function readPlanSheet(buffer) {
  const opts = { header: 1, raw: true, defval: "", blankrows: false };
  const wbDates = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const wbNums = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const aoa = XLSX.utils.sheet_to_json(wbDates.Sheets[wbDates.SheetNames[0]], opts);
  const aoaNum = XLSX.utils.sheet_to_json(wbNums.Sheets[wbNums.SheetNames[0]], opts);

  const header = (aoa[0] || []).map((item) => String(item ?? "").trim());
  const seen = new Map();
  const keys = header.map((name) => {
    const count = seen.get(name) || 0;
    seen.set(name, count + 1);
    return count ? `${name}_${count}` : name;
  });

  const rows = [];
  const cotsByRow = [];
  const valuesByRow = [];
  for (let r = 1; r < aoa.length; r += 1) {
    const values = aoa[r] || [];
    const row = {};
    keys.forEach((key, j) => {
      if (key) row[key] = values[j] ?? "";
    });
    rows.push(row);
    valuesByRow.push(values);
    // Ô nằm dưới tiêu đề COT nhưng thực ra là biển số / tài xế / loại xe
    // (dữ liệu dán lệch cột) thì không coi là mã cột.
    cotsByRow.push(
      parseCotsFromAoaRow(header, values, aoaNum[r] || values).filter(
        (item) => !looksLikePlate(item.ma) && !looksLikeDriver(item.ma)
      )
    );
  }

  return { rows, cotsByRow, valuesByRow };
}

const PLATE_RE = /^\d{2}[A-Z]{1,2}\d?[-.\s]?\d{3}\.?\d{1,2}$/i;
const DRIVER_RE = /^\s*\d{5,}\s+\S/;

function looksLikePlate(value) {
  return PLATE_RE.test(String(value ?? "").replace(/\u00a0/g, " ").trim());
}

function looksLikeDriver(value) {
  return DRIVER_RE.test(String(value ?? "").replace(/\u00a0/g, " "));
}

// Biển số: ưu tiên cột tiêu đề "Biển số"; nếu ô đó không phải biển số
// (file dán lệch cột) thì tìm ô đầu tiên trong dòng có dạng biển số.
function plateOfRow(row, values) {
  const byHeader = String(
    cell(row, "Biển số", "Bien so", "Biển số xe", "Bien so xe", "BSX") || ""
  ).trim();
  if (looksLikePlate(byHeader)) return byHeader;
  const found = (values || []).find((item) => looksLikePlate(item));
  if (found) return String(found).trim();
  return looksLikeDriver(byHeader) ? "" : byHeader;
}

// Cột tài xế: "MSNV" hoặc cột thông tin tài xế dạng "3195987 Trần Anh Tú".
// Nếu cột theo tiêu đề không có MSNV (file dán lệch cột) thì tìm trong cả
// dòng ô có dạng "MSNV Họ tên".
function driverMsnvOfRow(row, values) {
  const direct = cell(row, "MSNV", "Msnv");
  if (String(direct).trim()) return direct;

  const key = Object.keys(row || {}).find((name) => {
    const h = normalizeHeader(name);
    return h.includes("msnv") || h.includes("tai xe") || h.startsWith("thong tin");
  });
  let text = String(key ? row[key] : "").trim();
  if (!/^\d{4,}/.test(text)) {
    const found = (values || []).find((item) => looksLikeDriver(item));
    if (found) text = String(found).trim();
  }
  const digits = text.match(/\d{4,}/);
  return digits ? digits[0] : text;
}

function normalizeLocationKey(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(/\.0+$/, "");
}

function locationKind(loc) {
  return loc?.loai === "BUU_CUC" ? "BUU_CUC" : "KHO";
}

function addNameAlias(byName, key, loc) {
  const k = normalizeLocationKey(key).toLowerCase();
  if (!k) return;
  const existed = byName.get(k);
  if (!existed) {
    byName.set(k, loc);
    return;
  }
  if (existed.ambiguous) return;
  if (existed !== loc && existed.id && loc.id && existed.id !== loc.id) {
    byName.set(k, { ambiguous: true });
  }
}

function indexLocations(locations) {
  const byId = new Map();
  const byName = new Map();

  for (const loc of locations) {
    const id = normalizeLocationKey(loc.idKho).toLowerCase();
    if (id) byId.set(id, loc);
    addNameAlias(byName, loc.ten, loc);
    addNameAlias(byName, String(loc.ten || "").replace(/^\(HCM\)\s*/i, ""), loc);
  }

  for (const [short, official] of Object.entries(SHORT_TO_OFFICIAL)) {
    const loc =
      locations.find((item) => String(item.ten || "").trim() === official) || {
        ten: official,
        loai: "KHO",
      };
    addNameAlias(byName, short, loc);
    addNameAlias(byName, official, loc);
  }

  return { byId, byName };
}

function uniqueFuzzyLocation(text, expected, locations) {
  const needle = text.toLowerCase();
  if (needle.length < 4) return null;

  const hits = locations.filter((loc) => {
    if (locationKind(loc) !== expected) return false;
    const ten = String(loc.ten || "").toLowerCase();
    const stripped = ten.replace(/^\(hcm\)\s*/, "");
    return ten === needle || stripped === needle || stripped.includes(needle);
  });

  return hits.length === 1 ? hits[0] : null;
}

function resolveImportLocation(raw, { hcm, byId, byName, locations }) {
  const text = normalizeLocationKey(raw);
  if (!text) return { error: "missing" };

  const expected = hcm ? "BUU_CUC" : "KHO";
  const key = text.toLowerCase();

  const pick = (hit) => {
    if (!hit || hit.ambiguous) return null;
    if (locationKind(hit) !== expected) return { error: "wrongtype", text };
    return { ten: hit.ten };
  };

  const byIdHit = pick(byId.get(key));
  if (byIdHit) return byIdHit;

  const byNameHit = pick(byName.get(key));
  if (byNameHit) return byNameHit;

  if (!hcm) {
    const official = normalizeKhoName(text);
    const officialHit = pick(byName.get(String(official || "").trim().toLowerCase()));
    if (officialHit) return officialHit;
    if (official && official.toLowerCase() !== key) {
      return { ten: official };
    }
  }

  const fuzzy = uniqueFuzzyLocation(text, expected, locations);
  if (fuzzy) return { ten: fuzzy.ten };

  // Bỏ dấu khi so (bảng kế hoạch hay gõ "Tân Binh" thay vì "Tân Bình").
  const plain = normalizeHeader(text);
  const plainHits = new Set();
  for (const [name, loc] of byName) {
    if (loc && !loc.ambiguous && normalizeHeader(name) === plain) plainHits.add(loc);
  }
  if (plainHits.size === 1) {
    const hit = pick([...plainHits][0]);
    if (hit) return hit;
  }
  if (plain.length >= 4) {
    const loose = locations.filter(
      (loc) =>
        locationKind(loc) === expected &&
        normalizeHeader(loc.ten).includes(plain)
    );
    if (loose.length === 1) return { ten: loose[0].ten };
  }

  return { error: "notfound", text };
}

// ========================================
// IMPORT EXCEL
// ========================================
exports.importExcel = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Chưa chọn file",
      });
    }

    const { rows, cotsByRow, valuesByRow } = readPlanSheet(req.file.buffer);
    const duAn = parseDuAn(req.body?.duAn);
    const hcm = isVungHcm(duAn);
    const locationLabel = hcm ? "bưu cục" : "kho";

    await ensureWarehouseColumns();
    const locations = await Warehouse.findAll({
      attributes: ["id", "idKho", "ten", "loai"],
    });
    const { byId, byName } = indexLocations(locations);

    const vehicles = await Vehicle.findAll({
      attributes: ["id", "bienSo"],
    });
    const drivers = await Driver.findAll({
      attributes: ["id", "msnv", "hoTen", "soDienThoai", "kho", "trangThai"],
    });
    const driverUsers = await User.findAll({
      attributes: ["msnv", "hoTen", "soDienThoai", "kho", "trangThai", "quyen"],
    });

    const vehicleByPlate = new Map();
    for (const item of vehicles) {
      const plate = String(item.bienSo || "")
        .replace(/\u00a0/g, " ")
        .trim()
        .toLowerCase();
      if (plate) vehicleByPlate.set(plate, item);
    }

    function findDriver(msnv) {
      return drivers.find((item) => driverMatchesMsnv(item, msnv));
    }

    const dates = [];
    for (const row of rows) {
      const ngay = parseNgay(cell(row, "Ngày", "Ngay", "Date"));
      if (/^\d{4}-\d{2}-\d{2}$/.test(ngay)) dates.push(ngay);
    }

    const existing = dates.length
      ? await Assignment.findAll({
          where: { ngay: { [Op.in]: [...new Set(dates)] } },
          attributes: [
            "id",
            "ngay",
            "vehicleId",
            "driverId",
            "trangThai",
            "cots",
            "lichXacNhan",
          ],
        })
      : [];

    const existingByVehicle = new Map(
      existing.map((item) => [
        `${assignmentDateText(item.ngay)}|${item.vehicleId}`,
        item,
      ])
    );

    await ensureLeaveRequestsTable();
    const approvedLeaves = dates.length
      ? await LeaveRequest.findAll({
          where: {
            ngay: { [Op.in]: [...new Set(dates)] },
            trangThai: "Đã duyệt",
          },
          attributes: ["ngay", "driverId"],
        })
      : [];
    const onLeave = new Set(
      approvedLeaves.map(
        (item) => `${assignmentDateText(item.ngay)}|${item.driverId}`
      )
    );
    // Cả GXT và Vùng HCM: phân công mới cần tài xế xác nhận lịch.
    const needsLichConfirm = true;

    const takenVehicle = new Set(
      existing.map(
        (item) => `${assignmentDateText(item.ngay)}|${item.vehicleId}`
      )
    );
    const seenInFile = new Set();
    const takenDriver = new Set(
      existing.map(
        (item) => `${assignmentDateText(item.ngay)}|${item.driverId}`
      )
    );

    let success = 0;
    let updated = 0;
    const notices = [];
    let errors = [];
    const toCreate = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];

      const ngay = parseNgay(cell(row, "Ngày", "Ngay", "Date"));

      if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) {
        errors.push(`Dòng ${i + 2}: Ngày không hợp lệ.`);
        continue;
      }

      const bienSo = plateOfRow(row, valuesByRow[i]);
      const msnv = normalizeMsnv(driverMsnvOfRow(row, valuesByRow[i]));
      const cots = cotsByRow[i] || [];
      const ca =
        normalizeCa(cell(row, "Ca")) || caFromCots(cots) || "Ca 1";
      const khoRaw = cell(
        row,
        "ID bưu cục",
        "ID BC",
        "ID kho",
        "idKho",
        "Bưu cục",
        "Buu cuc",
        "Kho"
      );
      if (!bienSo && !msnv && !String(khoRaw || "").trim()) {
        // Dòng trống (chỉ còn ngày) -> bỏ qua, không báo lỗi
        continue;
      }

      const resolved = resolveImportLocation(khoRaw, {
        hcm,
        byId,
        byName,
        locations,
      });

      if (resolved.error === "missing") {
        errors.push(`Dòng ${i + 2}: Thiếu ${locationLabel}.`);
        continue;
      }

      if (resolved.error === "wrongtype") {
        errors.push(
          `Dòng ${i + 2}: "${resolved.text}" không phải ${locationLabel}. Không import được dòng này.`
        );
        continue;
      }

      if (resolved.error === "notfound") {
        errors.push(
          `Dòng ${i + 2}: Không tìm thấy ${locationLabel} "${resolved.text}". Không import được dòng này.`
        );
        continue;
      }

      const kho = resolved.ten;

      try {
        assertWarehouseAccess(req, kho);
      } catch (scopeErr) {
        errors.push(`Dòng ${i + 2}: ${scopeErr.message}`);
        continue;
      }

      const plateKey = bienSo.replace(/\u00a0/g, " ").trim().toLowerCase();
      const vehicle = vehicleByPlate.get(plateKey);

      if (!vehicle) {
        errors.push(
          bienSo ? `Dòng ${i + 2}: Không tìm thấy xe ${bienSo}` : `Dòng ${i + 2}: Thiếu biển số xe.`
        );
        continue;
      }

      let driver = findDriver(msnv);

      if (!driver && msnv) {
        const user = driverUsers.find(
          (item) =>
            driverMatchesMsnv({ msnv: item.msnv }, msnv) &&
            String(item.quyen || "").toUpperCase() === "DRIVER"
        );

        if (user) {
          driver = await Driver.create({
            msnv: normalizeMsnv(user.msnv),
            hoTen: user.hoTen,
            soDienThoai: user.soDienThoai,
            kho: user.kho || kho,
            trangThai:
              user.trangThai === "Hoạt động" ? "Đang làm" : "Nghỉ việc",
          });
          drivers.push(driver);
        } else {
          const otherUser = driverUsers.find((item) =>
            driverMatchesMsnv({ msnv: item.msnv }, msnv)
          );
          if (otherUser) {
            errors.push(
              `Dòng ${i + 2}: MSNV ${msnv} đang là tài khoản ${otherUser.quyen}, chưa có hồ sơ tài xế.`
            );
            continue;
          }
        }
      }

      if (!driver) {
        errors.push(
          `Dòng ${i + 2}: Không tìm thấy tài xế ${msnv || "(trống)"}`
        );
        continue;
      }

      const dayKey = assignmentDateText(ngay);
      const vehicleKey = `${dayKey}|${vehicle.id}`;
      const driverKey = `${dayKey}|${driver.id}`;

      if (onLeave.has(driverKey)) {
        errors.push(
          `Dòng ${i + 2}: Tài xế ${msnv} đã được duyệt nghỉ phép ngày ${ngay.split("-").reverse().join("/")}. Không thể phân công.`
        );
        continue;
      }

      // Import lại cùng ngày + xe + tài xế: cập nhật các cột (COT) nếu chuyến
      // chưa bắt đầu. Lịch thay đổi thì tài xế phải xác nhận lại.
      const old = existingByVehicle.get(vehicleKey);
      if (old && old.driverId === driver.id && !seenInFile.has(vehicleKey)) {
        seenInFile.add(vehicleKey);
        if (old.trangThai !== "Chưa thực hiện") {
          errors.push(
            `Dòng ${i + 2}: Chuyến của xe ${bienSo} ngày ${ngay} đã bắt đầu, không cập nhật lịch.`
          );
          continue;
        }
        if (!sameCots(old.cots, cots)) {
          const patch = { cots: cots.length ? cots : null, ca, kho };
          if (needsLichConfirm) {
            patch.lichXacNhan = false;
            patch.lichXacNhanAt = null;
          }
          await old.update(patch);
          updated++;
          if (isUpcoming(ngay)) {
            notices.push({
              driverId: driver.id,
              loai: "LICH",
              link: "/schedule",
              tieuDe: `Lịch ngày ${formatDay(ngay)} đã thay đổi`,
              noiDung: needsLichConfirm
                ? "Các cột chạy đã được cập nhật. Vào mục Lịch để xác nhận lại."
                : "Các cột chạy đã được cập nhật.",
              createdBy: req.identity?.msnv,
            });
          }
        }
        continue;
      }

      if (takenVehicle.has(vehicleKey)) {
        errors.push(
          `Dòng ${i + 2}: Xe ${bienSo} đã được phân công trong ngày này`
        );
        continue;
      }

      if (takenDriver.has(driverKey)) {
        errors.push(
          `Dòng ${i + 2}: Tài xế ${msnv} đã được phân công trong ngày này`
        );
        continue;
      }

      takenVehicle.add(vehicleKey);
      takenDriver.add(driverKey);

      toCreate.push({
        ngay,
        ca,
        kho,
        duAn,
        vehicleId: vehicle.id,
        driverId: driver.id,
        trangThai: "Chưa thực hiện",
        cots: cots.length ? cots : null,
        lichXacNhan: !needsLichConfirm,
      });

      if (isUpcoming(ngay)) {
        notices.push({
          driverId: driver.id,
          loai: "LICH",
          link: "/schedule",
          tieuDe: `Bạn có lịch mới ngày ${formatDay(ngay)}`,
          noiDung: `${hcm ? "Bưu cục" : "Kho"}: ${kho} · Xe: ${bienSo} · ${ca}. Vào mục Lịch để xác nhận.`,
          createdBy: req.identity?.msnv,
        });
      }

      success++;
    }

    if (toCreate.length) {
      await Assignment.bulkCreate(toCreate);
    }

    await notifyDrivers(notices);

    res.json({
      success: true,
      imported: success,
      updated,
      errors,
    });

  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// ========================================
// UPLOAD ẢNH CHECK IN
// ========================================
exports.uploadCheckInImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Chưa chọn ảnh.",
      });
    }

    res.json({
      success: true,
      fileName: req.file.filename,
      filePath: `/uploads/checkin/${req.file.filename}`,
    });

  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

const ALLOWED_FOLDERS = ["checkin", "checkout", "incidents"];

exports.createSignedUpload = async (req, res) => {
  try {
    const folder = ALLOWED_FOLDERS.includes(req.body?.folder)
      ? req.body.folder
      : "checkin";

    const count = Math.min(8, Math.max(1, Number(req.body?.count) || 1));
    const files =
      count === 1
        ? [await createSignedUpload(folder)]
        : await createSignedUploads(folder, count);

    res.json({
      success: true,
      ...files[0],
      files,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

exports.uploadDriverPhoto = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Chưa chọn ảnh.",
      });
    }

    const folder = ALLOWED_FOLDERS.includes(req.body?.folder)
      ? req.body.folder
      : "checkin";

    const url = await uploadBufferToSupabase(req.file, folder);

    res.json({
      success: true,
      url,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};