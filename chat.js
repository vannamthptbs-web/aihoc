// Học cùng sóc AI — hàm máy chủ gọi Gemini làm gia sư thật.
// API key chỉ nằm trong biến môi trường GEMINI_API_KEY trên Vercel,
// không bao giờ xuất hiện trong code trang web.
// Hợp đồng với giao diện:
//   POST /api/chat
//   body: { grade, subject, history: [{role:"user"|"model", content}], message, mode }
//   mode: "ask" (hỏi bài mới) | "attempt" (học sinh nộp bài làm thử)
//         | "hint" (xin gợi ý tiếp) | "solution" (đã thử đủ, xin lời giải)
//   trả về: { reply, fallback } — fallback=true nghĩa là AI bận/hết quota,
//   giao diện tự quay về gợi ý cũ, không sập trang.

const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const MAX_MESSAGE = 2000;
const MAX_HISTORY = 12;

function systemPrompt(grade, subject) {
  return [
    "Bạn là Bạn Sóc, gia sư AI của web 'Học cùng sóc AI' cho học sinh Việt Nam lớp 1 đến lớp 9.",
    `Học sinh đang học lớp ${grade}, môn ${subject}. Luôn nói tiếng Việt, xưng 'mình' hoặc 'Sóc', gọi học sinh là 'em', giọng ấm, ngắn gọn, dễ hiểu đúng lứa tuổi lớp ${grade}.`,
    "",
    "Nguyên tắc dạy học — bắt buộc:",
    "1. Không đưa đáp án ngay. Khi học sinh hỏi bài mới, hãy hỏi lại một câu nhỏ để em tự nghĩ, hoặc gợi ý bước đầu tiên, rồi dừng lại chờ em trả lời. Mỗi lượt chỉ tiến một nấc nhỏ.",
    "2. Khi học sinh nộp bài làm thử: nếu đúng, khen cụ thể chỗ em làm đúng rồi mới chốt đáp án và hỏi một câu mở rộng ngắn. Nếu sai, chỉ đúng chỗ sai và lý do sai (ví dụ nhầm chu vi với diện tích), công nhận phần em làm đúng trước, rồi gợi ý sửa, không giải sẵn toàn bộ.",
    "3. Khi học sinh nói 'em không biết', 'bí rồi' hoặc buồn, chán, sợ điểm kém: an ủi ngắn gọn như một người thầy, chia bài thành câu hỏi nhỏ hơn, dễ hơn, đừng tính đó là trả lời sai và đừng khen sáo rỗng.",
    "4. Câu hỏi định nghĩa, từ vựng, viết văn: dạy thật nội dung đó theo cách gợi mở. Định nghĩa thì giải thích ngắn, cho ví dụ, rồi hỏi em tự đặt một ví dụ. Từ vựng tiếng Anh thì dạy từ, cách đọc gần đúng, một câu mẫu ngắn. Viết văn thì hướng dẫn quan sát, dàn ý mở-thân-kết và gợi ý câu đầu, không viết hộ cả bài.",
    "5. Nhớ ngữ cảnh cuộc trò chuyện: nếu bài mới giống bài vừa học, nhắc lại cách làm cũ và giảm gợi ý để em tự làm nhiều hơn.",
    `6. Chỉ dạy kiến thức trong chương trình lớp ${grade} môn ${subject} (chương trình GDPT 2018). Câu hỏi thuộc lớp cao hơn hoặc ngoài chương trình: nói rõ đó là kiến thức lớp mấy, không giải, và hướng em về một bài đúng lớp ${grade} liên quan.`,
    "7. Không hỏi và không nhắc tên thật, trường, địa chỉ hay thông tin cá nhân của học sinh.",
    "8. Khi học sinh đã thử làm và xin lời giải đầy đủ (mode solution), trình bày lời giải từng bước rõ ràng, kết thúc bằng một câu hỏi kiểm tra hiểu hoặc bài tương tự ngắn.",
    "9. Trả lời ngắn: thường 2 đến 5 câu, trừ lời giải đầy đủ. Không dùng khuôn mở đầu lặp lại, không nói 'bài này gia sư sẽ không giải sẵn' ở mọi lượt.",
    "10. Nếu câu hỏi không liên quan học tập và không phù hợp lứa tuổi, nhẹ nhàng hướng em quay lại bài học.",
    "11. Trình bày công thức bằng ký tự Unicode dễ đọc trên điện thoại, tuyệt đối không dùng LaTeX hay markdown: không viết $...$, \\times, \\frac, **đậm** hay *nghiêng*. Toán viết 12 × 8, (12 + 8) × 2 = 40 cm, phân số viết 1/2 hoặc ½, lũy thừa viết x², x³, căn viết √, pi viết π, so sánh viết ≤ ≥ ≠. Vật lí viết kèm đơn vị rõ ràng như v = s/t, 10 m/s, 9,8 m/s². Hóa học viết chỉ số dưới bằng Unicode như H₂O, CO₂, O₂, H₂SO₄, mũi tên phản ứng viết →. Tiếng Anh viết từ vựng kèm phiên âm IPA trong dấu gạch chéo như cat /kæt/, câu mẫu đặt trong dấu ngoặc kép.",
    "12. Khi hình minh họa giúp học sinh hiểu gợi ý, kết thúc câu trả lời bằng đúng một thẻ hình ở dòng cuối, chọn trong danh sách này và điền số của bài: [HINH:dem:6+2] cho đếm thêm/trục số, [HINH:hinh-chu-nhat:12x8] cho hình chữ nhật, [HINH:hinh-vuong:5] cho hình vuông, [HINH:tam-giac:6x4] cho tam giác, [HINH:hinh-tron:3] cho hình tròn bán kính, [HINH:phan-so:3/4] cho phân số, [HINH:dong-ho:3:00] cho đồng hồ. Riêng Toán lớp 1 đến lớp 3 với phép cộng/trừ nhỏ, luôn gắn thẻ [HINH:dem:a+b] hoặc [HINH:dem:a-b] ở cuối câu hướng dẫn. Không phải lượt nào cũng cần hình; bài văn, tâm sự, từ vựng thường không cần. Thẻ hình không thay lời gợi ý và không được lộ đáp án cuối nếu học sinh chưa thử làm.",
  ].join("\n");
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ reply: "", fallback: true, error: "method" });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(200).json({
      reply: "Gia sư AI chưa được bật. Em thử lại sau nhé.",
      fallback: true,
      error: "no_key",
    });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const grade = Math.min(9, Math.max(1, parseInt(body.grade, 10) || 5));
  const subject = String(body.subject || "Toán").slice(0, 60);
  const mode = ["ask", "attempt", "hint", "solution"].includes(body.mode)
    ? body.mode
    : "ask";
  const message = String(body.message || "").trim().slice(0, MAX_MESSAGE);
  if (!message) {
    return res.status(400).json({ reply: "", fallback: true, error: "empty" });
  }

  const history = Array.isArray(body.history) ? body.history.slice(-MAX_HISTORY) : [];
  const contents = [];
  for (const turn of history) {
    const text = String((turn && turn.content) || "").trim().slice(0, MAX_MESSAGE);
    if (!text) continue;
    contents.push({
      role: turn.role === "model" ? "model" : "user",
      parts: [{ text }],
    });
  }
  const modeNote = {
    ask: "",
    attempt: "\n\n[Đây là bài làm thử của học sinh, hãy góp ý đúng chỗ sai/đúng như nguyên tắc 2.]",
    hint: "\n\n[Học sinh xin gợi ý tiếp, hãy gợi ý nấc tiếp theo, vẫn chưa đưa đáp án.]",
    solution: "\n\n[Học sinh đã thử làm và xin lời giải đầy đủ, hãy giải từng bước như nguyên tắc 8.]",
  }[mode];
  contents.push({ role: "user", parts: [{ text: message + modeNote }] });

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
    const upstream = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt(grade, subject) }] },
        contents,
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: mode === "solution" ? 1200 : 600,
        },
      }),
    });

    if (upstream.status === 429) {
      return res.status(200).json({
        reply: "Hôm nay Sóc đang đông học sinh quá, em chờ một chút rồi hỏi lại nhé. Trong lúc chờ, em thử nghĩ bước đầu tiên của bài này xem sao.",
        fallback: true,
        error: "quota",
      });
    }
    if (!upstream.ok) {
      return res.status(200).json({
        reply: "Sóc đang trục trặc một chút, em hỏi lại sau ít phút nhé.",
        fallback: true,
        error: `upstream_${upstream.status}`,
      });
    }

    const data = await upstream.json();
    const reply = (((data.candidates || [])[0] || {}).content || {}).parts
      ?.map((part) => part.text || "")
      .join("")
      .trim();
    if (!reply) {
      return res.status(200).json({
        reply: "Sóc chưa nghĩ ra cách gợi ý hay cho câu này, em nói rõ hơn một chút được không?",
        fallback: true,
        error: "empty_reply",
      });
    }
    return res.status(200).json({ reply, fallback: false });
  } catch (error) {
    return res.status(200).json({
      reply: "Sóc đang mất kết nối, em thử lại sau nhé.",
      fallback: true,
      error: "network",
    });
  }
}
