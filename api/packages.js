// Học cùng sóc AI — đăng ký gói gia đình / lớp học, nhà trường, admin duyệt.
// Kiểm tra quyền ở máy chủ, không tin giao diện. Theo mẫu bảo mật api/admin.js.
// Biến môi trường trên Vercel:
//   ADMIN_USERNAME            tên đăng nhập admin đã kích hoạt (không bí mật)
//   SUPABASE_SERVICE_ROLE_KEY khóa máy chủ Supabase, chủ web tự dán,
//                             không nằm trong code trang web
// Hợp đồng: POST /api/packages
//   {action:"request", package:"family"|"school", fullName, phone,
//    schoolClass, note} + Bearer access token Supabase của người dùng
//     -> {ok:true, status:"pending"}
//   {action:"list"} + Bearer token admin -> {requests:[...]} (chỉ pending)
//   {action:"approve", userId} + Bearer token admin -> {ok:true}
//   {action:"reject", userId, reason} + Bearer token admin -> {ok:true}

import crypto from "node:crypto";

const SUPABASE_URL =
  process.env.SUPABASE_URL || "https://wayzmwckifvijcxhtvcq.supabase.co";
// Anon key là khóa công khai, đã nằm trong trang web; chỉ dùng để xác thực
// access token người dùng, không có quyền quản trị.
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndheXptd2NraWZ2aWpjeGh0dmNxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNDEwNjAsImV4cCI6MjExMTkxNzA2MH0.QJZN_MRtvA0FgHmkMR2FPKzpdt5enA4sQ-Y_C5pjxLg";

function secret() {
  return `${process.env.SUPABASE_SERVICE_ROLE_KEY || ""}:${process.env.ADMIN_USERNAME || ""}`;
}

function sign(expires) {
  return crypto.createHmac("sha256", secret()).update(String(expires)).digest("hex");
}

function validToken(token) {
  if (!token || typeof token !== "string") return false;
  const [expiresText, signature] = token.split(".");
  const expires = Number(expiresText);
  if (!expires || expires < Date.now() || !signature) return false;
  const expected = sign(expires);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function supabaseAdmin(path, options = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return fetch(`${SUPABASE_URL}/auth/v1/admin${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
}

function bearerToken(req) {
  const auth = String(req.headers.authorization || "");
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

function badRequest(res, message) {
  return res.status(400).json({ error: "bad_request", message });
}

function validVietnamPhone(phone) {
  const compact = phone.replace(/[\s.\-()]/g, "");
  return /^(?:0|\+84)[35789]\d{8}$/.test(compact);
}

async function updateUserMetadata(userId, userMetadata) {
  return supabaseAdmin(`/users/${userId}`, {
    method: "PUT",
    body: JSON.stringify({ user_metadata: userMetadata }),
  });
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "method", message: "Chỉ nhận yêu cầu POST." });
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(200).json({
      error: "not_configured",
      message:
        "Cổng quản trị chưa được bật. Chủ web cần thêm biến môi trường SUPABASE_SERVICE_ROLE_KEY trên Vercel.",
    });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  try {
    if (body.action === "request") {
      const pkg = String(body.package || "").trim();
      const fullName = String(body.fullName || "").trim();
      const phone = String(body.phone || "").trim();
      const schoolClass = String(body.schoolClass || "").trim();
      const note = String(body.note || "").trim();

      if (pkg !== "family" && pkg !== "school") {
        return badRequest(res, "Gói đăng ký không hợp lệ, chọn gói gia đình hoặc gói lớp học / nhà trường nhé.");
      }
      if (fullName.length < 2 || fullName.length > 100) {
        return badRequest(res, "Nhập họ tên người đăng ký nhé.");
      }
      if (!validVietnamPhone(phone)) {
        return badRequest(res, "Số điện thoại Việt Nam chưa hợp lệ, kiểm tra lại nhé.");
      }
      if (pkg === "school" && !schoolClass) {
        return badRequest(res, "Gói lớp học / nhà trường cần ghi tên trường và lớp nhé.");
      }
      if (schoolClass.length > 200 || note.length > 500) {
        return badRequest(res, "Thông tin đăng ký quá dài, rút ngắn lại nhé.");
      }

      const accessToken = bearerToken(req);
      if (!accessToken) {
        return res.status(401).json({ error: "unauthorized", message: "Đăng nhập tài khoản rồi đăng ký gói nhé." });
      }
      const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!userResponse.ok) {
        return res.status(401).json({ error: "unauthorized", message: "Phiên đăng nhập đã hết hạn, đăng nhập lại nhé." });
      }
      const user = await userResponse.json();
      if (!user || !user.id) {
        return res.status(401).json({ error: "unauthorized", message: "Phiên đăng nhập đã hết hạn, đăng nhập lại nhé." });
      }

      const userMetadata = {
        ...(user.user_metadata || {}),
        package_request: {
          package: pkg,
          fullName,
          phone,
          schoolClass,
          note,
          status: "pending",
          requestedAt: new Date().toISOString(),
        },
      };
      const upstream = await updateUserMetadata(user.id, userMetadata);
      if (!upstream.ok) {
        return res.status(200).json({ error: `supabase_${upstream.status}`, message: "Chưa lưu được yêu cầu đăng ký gói, thử lại sau nhé." });
      }
      return res.status(200).json({ ok: true, status: "pending" });
    }

    if (body.action === "list" || body.action === "approve" || body.action === "reject") {
      if (!validToken(bearerToken(req))) {
        return res.status(401).json({ error: "unauthorized", message: "Phiên quản trị đã hết hạn, đăng nhập lại nhé." });
      }

      if (body.action === "list") {
        const requests = [];
        for (let page = 1; page <= 20; page += 1) {
          const upstream = await supabaseAdmin(`/users?page=${page}&per_page=100`);
          if (!upstream.ok) {
            return res.status(200).json({ error: `supabase_${upstream.status}`, message: "Không đọc được danh sách đăng ký gói từ Supabase." });
          }
          const data = await upstream.json();
          const users = data.users || [];
          for (const user of users) {
            const meta = user.user_metadata || {};
            const request = meta.package_request || {};
            if (request.status !== "pending") continue;
            const email = user.email || "";
            requests.push({
              userId: user.id,
              username: meta.username || email.replace(/@aihoc\.local$/, ""),
              package: request.package || "",
              fullName: request.fullName || "",
              phone: request.phone || "",
              schoolClass: request.schoolClass || "",
              note: request.note || "",
              requestedAt: request.requestedAt || "",
            });
          }
          if (users.length < 100) break;
        }
        return res.status(200).json({ requests });
      }

      const userId = String(body.userId || "");
      if (!/^[0-9a-f-]{36}$/i.test(userId)) {
        return badRequest(res, "Mã tài khoản không hợp lệ.");
      }
      const reason = String(body.reason || "").trim();
      if (body.action === "reject" && !reason) {
        return badRequest(res, "Ghi lý do từ chối để người đăng ký biết nhé.");
      }
      if (reason.length > 500) {
        return badRequest(res, "Lý do từ chối quá dài, rút ngắn lại nhé.");
      }

      const userResponse = await supabaseAdmin(`/users/${userId}`);
      if (!userResponse.ok) {
        return res.status(200).json({ error: `supabase_${userResponse.status}`, message: "Không đọc được tài khoản đăng ký gói." });
      }
      const user = await userResponse.json();
      const meta = user.user_metadata || {};
      const request = meta.package_request || {};
      if (request.status !== "pending" || (request.package !== "family" && request.package !== "school")) {
        return badRequest(res, "Tài khoản này không có yêu cầu đăng ký gói đang chờ duyệt.");
      }

      const decidedAt = new Date().toISOString();
      const userMetadata = { ...meta };
      if (body.action === "approve") {
        userMetadata.package_request = { ...request, status: "approved", decidedAt };
        userMetadata.package = request.package;
        userMetadata.packageApprovedAt = decidedAt;
      } else {
        userMetadata.package_request = { ...request, status: "rejected", decidedAt, reason };
      }

      const upstream = await updateUserMetadata(userId, userMetadata);
      if (!upstream.ok) {
        return res.status(200).json({ error: `supabase_${upstream.status}`, message: "Chưa lưu được kết quả duyệt gói, thử lại sau nhé." });
      }
      return res.status(200).json({ ok: true });
    }

    return badRequest(res, "Thao tác đăng ký gói không hợp lệ.");
  } catch (error) {
    return res.status(200).json({ error: "network", message: "Máy chủ đăng ký gói đang mất kết nối, thử lại sau nhé." });
  }
}
