// Học cùng sóc AI — cổng quản trị, tài khoản admin đăng ký ngay trên web.
// Kiểm tra quyền ở máy chủ, không tin giao diện.
// Biến môi trường trên Vercel:
//   ADMIN_USERNAME            tên đăng nhập admin đã đăng ký trên web,
//                             do chủ web kích hoạt (không phải bí mật)
//   SUPABASE_SERVICE_ROLE_KEY khóa máy chủ Supabase (Settings → API),
//                             chủ web tự dán, không nằm trong code trang web
// Hợp đồng: POST /api/admin
//   {action:"login", username, password} -> {token, expires}
//   {action:"list"}   + Authorization: Bearer -> {students, stats}
//   {action:"delete", userId} + Bearer        -> {ok:true}

import crypto from "node:crypto";

const SUPABASE_URL =
  process.env.SUPABASE_URL || "https://wayzmwckifvijcxhtvcq.supabase.co";
// Anon key là khóa công khai, đã nằm trong trang web; chỉ dùng để kiểm
// tra đăng nhập, không có quyền quản trị.
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndheXptd2NraWZ2aWpjeGh0dmNxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNDEwNjAsImV4cCI6MjExMTkxNzA2MH0.QJZN_MRtvA0FgHmkMR2FPKzpdt5enA4sQ-Y_C5pjxLg";
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const loginAttempts = new Map();

function secret() {
  return `${process.env.SUPABASE_SERVICE_ROLE_KEY || ""}:${process.env.ADMIN_USERNAME || ""}`;
}

function sign(expires) {
  return crypto.createHmac("sha256", secret()).update(String(expires)).digest("hex");
}

function makeToken() {
  const expires = Date.now() + TOKEN_TTL_MS;
  return { token: `${expires}.${sign(expires)}`, expires };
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

function studentView(user) {
  const meta = user.user_metadata || {};
  const learning = meta.learning || {};
  const profile = learning.profile || meta.profile || {};
  const email = user.email || "";
  const username =
    meta.username || profile.username || email.replace(/@aihoc\.local$/, "");
  const history = Array.isArray(learning.history) ? learning.history : [];
  return {
    id: user.id,
    username,
    name: meta.name || meta.full_name || profile.name || "",
    grade: meta.grade || profile.grade || learning.grade || "",
    school: meta.school || profile.school || "",
    xp: learning.xp ?? profile.xp ?? 0,
    streak: learning.streak ?? profile.streak ?? 0,
    correct: learning.correct ?? profile.correct ?? null,
    total: learning.total ?? profile.total ?? null,
    historyCount: history.length,
    createdAt: user.created_at || "",
    lastSignInAt: user.last_sign_in_at || "",
    isAdmin:
      username === process.env.ADMIN_USERNAME ||
      (user.app_metadata || {}).role === "admin",
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "method" });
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

  if (body.action === "login") {
    const ip = String(req.headers["x-forwarded-for"] || "unknown").split(",")[0];
    const now = Date.now();
    const recent = (loginAttempts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (recent.length >= 10) {
      return res.status(429).json({ error: "too_many", message: "Thử sai quá nhiều lần, chờ 10 phút rồi đăng nhập lại." });
    }
    const username = String(body.username || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!username || !password) {
      return res.status(400).json({ error: "empty", message: "Nhập tên đăng nhập và mật khẩu admin nhé." });
    }
    try {
      const upstream = await fetch(
        `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
        {
          method: "POST",
          headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ email: `${username}@aihoc.local`, password }),
        }
      );
      if (!upstream.ok) {
        recent.push(now);
        loginAttempts.set(ip, recent);
        return res.status(401).json({ error: "wrong_login", message: "Sai tên đăng nhập hoặc mật khẩu admin." });
      }
      const data = await upstream.json();
      const user = data.user || {};
      const isAdmin =
        (process.env.ADMIN_USERNAME && username === process.env.ADMIN_USERNAME) ||
        (user.app_metadata || {}).role === "admin";
      if (!isAdmin) {
        return res.status(403).json({
          error: "not_admin",
          message:
            "Tài khoản này chưa được kích hoạt làm admin. Đăng ký xong, chủ web kích hoạt tên đăng nhập này mới vào được cổng quản trị.",
        });
      }
      loginAttempts.delete(ip);
      return res.status(200).json(makeToken());
    } catch (error) {
      return res.status(200).json({ error: "network", message: "Máy chủ quản trị đang mất kết nối, thử lại sau nhé." });
    }
  }

  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!validToken(token)) {
    return res.status(401).json({ error: "unauthorized", message: "Phiên quản trị đã hết hạn, đăng nhập lại nhé." });
  }

  try {
    if (body.action === "list") {
      const students = [];
      for (let page = 1; page <= 20; page += 1) {
        const upstream = await supabaseAdmin(`/users?page=${page}&per_page=100`);
        if (!upstream.ok) {
          return res.status(200).json({ error: `supabase_${upstream.status}`, message: "Không đọc được danh sách học sinh từ Supabase." });
        }
        const data = await upstream.json();
        const users = data.users || [];
        students.push(...users.map(studentView));
        if (users.length < 100) break;
      }
      const byGrade = {};
      for (const s of students) {
        const g = s.grade ? `Lớp ${s.grade}` : "Chưa rõ lớp";
        byGrade[g] = (byGrade[g] || 0) + 1;
      }
      return res.status(200).json({ students, stats: { total: students.length, byGrade } });
    }

    if (body.action === "delete") {
      const userId = String(body.userId || "");
      if (!/^[0-9a-f-]{36}$/i.test(userId)) {
        return res.status(400).json({ error: "bad_id", message: "Mã tài khoản không hợp lệ." });
      }
      const upstream = await supabaseAdmin(`/users/${userId}`, { method: "DELETE" });
      if (!upstream.ok) {
        return res.status(200).json({ error: `supabase_${upstream.status}`, message: "Không xóa được tài khoản này." });
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: "bad_action" });
  } catch (error) {
    return res.status(200).json({ error: "network", message: "Máy chủ quản trị đang mất kết nối, thử lại sau nhé." });
  }
}
