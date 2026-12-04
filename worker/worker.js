// 법무 계산 데스크 — 판결문 분석 중계 서버 (Cloudflare Worker)
// Gemini API 키는 이 코드에 넣지 말고 Cloudflare의 Secret "GEMINI_API_KEY"로 저장하세요.
// 이 서버는 판결문 파일만 받고, 프롬프트는 서버가 정한 것만 씁니다 (다른 용도로 키를 쓰지 못하게).

const ALLOWED_ORIGINS = ["https://hjgo0404.github.io"]; // 사이트 주소. 로컬 시험용은 아래 isAllowed 참고
const MAX_BYTES = 15 * 1024 * 1024; // 요청 1건 최대 크기
const MAX_FILES = 5;

const SC_PROMPT=`첨부한 것은 대한민국 민사 판결문(제1심·항소심·상고심 중 하나 이상, 스캔본일 수 있음)입니다. 소송비용액 확정 계산에 필요한 값만 뽑아 JSON으로 답하세요.
판결문 하나(심급 하나)마다 cases 배열에 한 항목을 넣고, 심급 순서(제1심→항소심→상고심)로 정렬하세요.
- instance: 1(제1심), 2(항소심), 3(상고심)
- case_no: 사건번호 (예: 2025가단12345)
- court: 법원명
- claim_value: 그 심급의 소송목적의 값(원). 판결문에 소가가 없으면 제1심은 청구취지의 금전 청구액(이자·지연손해금 제외), 상소심은 상소인이 불복한 범위의 금액(원심 인용액 또는 기각액 중 상소취지 범위)을 숫자로. 추정했으면 value_note에 근거를 적으세요.
- filed_by: 그 심급을 제기한 쪽. 제1심은 "원고". 상소심은 상소인이 원고면 "원고", 피고면 "피고". 쌍방 상소면 "쌍방".
- plaintiff_lawyer / defendant_lawyer: 당사자 표시에 소송대리인 변호사(법무법인 포함)가 적혀 있으면 true
- cost_order: 주문 중 소송비용 부분 원문 그대로
- cost_scope: 그 주문이 "소송총비용"을 정하면 "total", 그 심급 비용만이면 "this"
- plaintiff_burden: 소송비용 중 원고가 부담하는 비율을 분수 문자열로 ("1", "0", "1/3", "30/100"). "각자 부담"이면 "각자".
- value_note: 소가를 추정했거나 확인이 필요한 사정 (없으면 빈 문자열)
판결문에 없는 내용은 지어내지 말고 빈 문자열이나 0으로 두세요.`;
const SC_SCHEMA={type:"OBJECT",properties:{cases:{type:"ARRAY",items:{type:"OBJECT",properties:{
  instance:{type:"INTEGER"},case_no:{type:"STRING"},court:{type:"STRING"},claim_value:{type:"NUMBER"},filed_by:{type:"STRING"},
  plaintiff_lawyer:{type:"BOOLEAN"},defendant_lawyer:{type:"BOOLEAN"},cost_order:{type:"STRING"},cost_scope:{type:"STRING"},
  plaintiff_burden:{type:"STRING"},value_note:{type:"STRING"}},required:["instance","claim_value","filed_by","cost_order","plaintiff_burden"]}}},required:["cases"]};


// 모델 자동 선택: GEMINI_MODEL 변수가 없으면 이 키로 쓸 수 있는 최신 Flash 모델을 찾음
let cachedModel = null;
const ver = n => (n.match(/gemini-([\d.]+)/) || [, "0"])[1].split(".").map(Number);
const newer = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); } return a.length - b.length; };
async function pickModel(key, avoid = []) {
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { headers: { "x-goog-api-key": key } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("모델 목록을 가져오지 못했습니다: " + (j.error?.message || r.status));
  const names = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map(m => m.name.replace(/^models\//, "")).filter(n => !avoid.includes(n));
  const bad = /lite|image|tts|live|audio|embedding|thinking|exp|robotics|computer/;
  const tiers = [
    names.filter(n => /^gemini-[\d.]+-flash$/.test(n)),                       // 정식 Flash
    names.filter(n => /^gemini-[\d.]+-flash/.test(n) && !bad.test(n)),         // Flash 미리보기 등
    names.filter(n => /^gemini-(flash-latest|pro-latest)$/.test(n)),
    names.filter(n => /^gemini-[\d.]+-pro/.test(n) && !bad.test(n))
  ];
  for (const t of tiers) if (t.length) return t.sort(newer)[0];
  throw new Error("이 키로 쓸 수 있는 Gemini 모델이 없습니다.");
}
async function callGemini(key, model, parts) {
  return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: SC_SCHEMA } })
  });
}

const isAllowed = o => ALLOWED_ORIGINS.includes(o) || /^http:\/\/localhost(:\d+)?$/.test(o || "");
const cors = o => ({
  "Access-Control-Allow-Origin": isAllowed(o) ? o : ALLOWED_ORIGINS[0],
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
});
const reply = (o, status, obj) => new Response(JSON.stringify(obj), { status, headers: { ...cors(o), "Content-Type": "application/json; charset=utf-8" } });

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== "POST") return reply(origin, 405, { error: "POST만 받습니다." });
    if (!isAllowed(origin)) return reply(origin, 403, { error: "허용되지 않은 사이트에서 온 요청입니다." });
    if (!env.GEMINI_API_KEY) return reply(origin, 500, { error: "서버에 GEMINI_API_KEY가 설정되지 않았습니다." });

    // 선택: Cloudflare Rate Limiting 바인딩(LIMITER)을 붙이면 IP별 횟수 제한
    if (env.LIMITER) {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.LIMITER.limit({ key: ip });
      if (!success) return reply(origin, 429, { error: "요청이 너무 많습니다. 1분 뒤 다시 시도하세요." });
    }

    const len = +request.headers.get("Content-Length") || 0;
    if (len > MAX_BYTES * 1.4) return reply(origin, 413, { error: "파일이 너무 큽니다." });
    let body;
    try { body = await request.json(); } catch { return reply(origin, 400, { error: "요청 형식이 잘못됐습니다." }); }
    const files = Array.isArray(body.files) ? body.files.slice(0, MAX_FILES) : [];
    const okType = m => m === "application/pdf" || /^image\/(png|jpe?g|webp|heic|heif)$/.test(m || "");
    if (!files.length || !files.every(f => okType(f.mime) && typeof f.data === "string")) return reply(origin, 400, { error: "PDF나 이미지 파일만 보낼 수 있습니다." });
    const total = files.reduce((a, f) => a + f.data.length * 0.75, 0);
    if (total > MAX_BYTES) return reply(origin, 413, { error: "파일 합계가 15MB를 넘습니다. 나눠서 넣어 주세요." });

    const parts = [];
    files.forEach((f, i) => { parts.push({ text: `[파일 ${i + 1}]` }); parts.push({ inline_data: { mime_type: f.mime, data: f.data } }); });
    parts.push({ text: SC_PROMPT });
    let model, g;
    try {
      model = env.GEMINI_MODEL || cachedModel || (cachedModel = await pickModel(env.GEMINI_API_KEY));
      g = await callGemini(env.GEMINI_API_KEY, model, parts);
      if (g.status === 404) { // 모델이 없어졌으면 다시 골라 한 번 더
        cachedModel = await pickModel(env.GEMINI_API_KEY, [model]); model = cachedModel;
        g = await callGemini(env.GEMINI_API_KEY, model, parts);
      }
    } catch (e) { return reply(origin, 502, { error: String(e.message || e) }); }
    const j = await g.json().catch(() => ({}));
    if (!g.ok) {
      if (g.status === 429) return reply(origin, 429, { error: "AI 사용 한도를 넘었습니다. 잠시 뒤 다시 시도하세요." });
      const m = j.error?.message || "";
      const why = /API key/i.test(m) ? "서버의 GEMINI_API_KEY가 올바르지 않습니다." : `AI 서버 오류 (${g.status}, 모델 ${model}): ${m.slice(0, 200)}`;
      return reply(origin, 502, { error: why });
    }
    const txt = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
    try { return reply(origin, 200, JSON.parse(txt)); }
    catch { return reply(origin, 502, { error: "AI 응답을 읽지 못했습니다. 다시 시도하세요." }); }
  }
};
