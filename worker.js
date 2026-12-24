// AnimeHub boti (Cloudflare Worker). Maxfiy qiymatlar Settings > Variables and Secrets'da:
// BOT_TOKEN, GH_TOKEN, ADMIN_ID, KEY (o'zingiz o'ylagan parol: harf va raqam), REPO
const HELP = `Buyruqlar:
1) Yangi anime (matn yoki rasm izohi):
/anime Nomi | Jang, Komediya | 2026 | 8.5 | 12 | Tavsif
2) Qism: video yuboring, izohiga: Nomi 1
3) Ro'yxat: /list`;
const tg = async (env, method, body) => (await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const gh = (env, path, opt = {}) => fetch(`https://api.github.com/repos/${env.REPO}/contents/${path}`, { ...opt, cf: { cacheTtl: 0 }, headers: { authorization: "Bearer " + env.GH_TOKEN, accept: "application/vnd.github+json", "user-agent": "animehub-bot" } });
const b64 = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
const unb64 = t => new TextDecoder().decode(Uint8Array.from(atob(t.replace(/\n/g, "")), c => c.charCodeAt(0)));
const norm = s => s.toLowerCase().replace(/['’`ʻ‘]/g, "").replace(/\s+/g, " ").trim();

async function read(env, path) {
  const r = await gh(env, path);
  if (r.status === 404) return { data: null };
  if (!r.ok) throw new Error("GitHub " + r.status);
  const f = await r.json();
  return { data: JSON.parse(unb64(f.content)), sha: f.sha };
}
async function put(env, path, bytes, sha) {
  return gh(env, path, { method: "PUT", body: JSON.stringify({ message: "bot: " + path, content: b64(bytes), sha }) });
}
// bir vaqtda bir nechta video kelsa, to'qnashuvda qayta urinadi
async function change(env, fn) {
  for (let i = 0; i < 6; i++) {
    const { data, sha } = await read(env, "anime.json");
    const list = data || [];
    const answer = fn(list);
    const r = await put(env, "anime.json", new TextEncoder().encode(JSON.stringify(list, null, 1)), sha);
    if (r.ok) return answer;
    if (r.status !== 409 && r.status !== 422) throw new Error("GitHub " + r.status);
    await new Promise(ok => setTimeout(ok, 300 + Math.random() * 1500));
  }
  throw new Error("Saqlab bo'lmadi, qayta yuboring");
}
async function file(env, id) {
  const r = await tg(env, "getFile", { file_id: id });
  return r.ok ? `https://api.telegram.org/file/bot${env.BOT_TOKEN}/${r.result.file_path}` : null;
}

async function onMessage(env, m) {
  const say = text => tg(env, "sendMessage", { chat_id: m.chat.id, text });
  const text = (m.text || m.caption || "").trim();
  const start = text.match(/^\/start\s+([\w-]+)_(\d+)$/);
  if (start) { // hamma uchun: saytdan kelgan tomoshabinga qismni yuborish
    const { data } = await read(env, "anime.json");
    const a = (data || []).find(x => x.id === start[1]), id = a?.t?.[start[2]];
    return id ? tg(env, "sendVideo", { chat_id: m.chat.id, video: id.f, caption: `${a.n}, ${start[2]}-qism` }) : say("Bu qism topilmadi.");
  }
  if (String(m.from?.id) !== String(env.ADMIN_ID)) return say(`Salom! Animelarni saytdan tanlang.\nSizning ID: ${m.from?.id}`);

  if (text.startsWith("/anime")) {
    const [n, g, y, r, e, ...d] = text.slice(6).split("|").map(x => x.trim());
    if (!n || !g || !d.length) return say(HELP);
    let img;
    if (m.photo) {
      const url = await file(env, m.photo.at(-1).file_id);
      img = Date.now() + ".jpg";
      const res = await put(env, "media/" + img, new Uint8Array(await (await fetch(url)).arrayBuffer()));
      if (!res.ok) throw new Error("Rasm saqlanmadi: GitHub " + res.status);
    }
    const item = { n, g: g.split(",").map(x => x.trim()).filter(Boolean), y: +y || new Date().getFullYear(), r: +String(r).replace(",", ".") || 0, e: +e || 1, d: d.join("|"), h: Math.floor(Math.random() * 360), w: 0 };
    if (img) item.img = img;
    await change(env, list => {
      const old = list.find(x => norm(x.n) === norm(n));
      if (old) Object.assign(old, item, { h: old.h, w: old.w, e: Math.max(item.e, old.e) });
      else list.push({ id: "a" + Date.now(), ...item });
    });
    return say(`✅ "${n}" saqlandi. Saytda 1-5 daqiqada ko'rinadi.`);
  }
  if (text === "/list") {
    const { data } = await read(env, "anime.json");
    return say((data || []).map(a => `${a.n}: ${Object.keys(a.t || {}).join(", ") || "qism yo'q"}`).join("\n").slice(0, 4000) || "Bo'sh");
  }
  const video = m.video || (m.document?.mime_type?.startsWith("video/") ? m.document : null);
  if (video) {
    const c = text.match(/^(.+?)[\s,:-]+(\d{1,4})(\s*-?\s*qism)?$/i);
    if (!c || +c[2] < 1) return say("Video izohiga anime nomi va qism raqamini yozing. Masalan: Neon samuray 1");
    if (!m.video) return say("Videoni fayl sifatida emas, video qilib yuboring (MP4).");
    const msg = await change(env, list => {
      const a = list.find(x => norm(x.n) === norm(c[1]));
      if (!a) return `"${c[1]}" topilmadi. /list orqali nomini tekshiring.`;
      const n = +c[2];
      a.t = { ...a.t, [n]: { f: video.file_id, s: video.file_size || 0 } };
      a.e = Math.max(a.e || 1, n);
      return `✅ ${a.n}, ${n}-qism qo'shildi. ` + (video.file_size <= 20e6 ? "Saytning o'zida ko'rinadi." : "20 MB dan katta: saytda \"Telegramda ko'rish\" tugmasi chiqadi.");
    });
    return say(msg);
  }
  return say(HELP);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/setup" && url.searchParams.get("key") === env.KEY) {
      const hook = await tg(env, "setWebhook", { url: url.origin + "/hook", secret_token: env.KEY });
      const me = await tg(env, "getMe", {});
      if (!hook.ok || !me.ok) return new Response("BOT_TOKEN yoki KEY xato");
      const { sha } = await read(env, "bot.json");
      const r = await put(env, "bot.json", new TextEncoder().encode(JSON.stringify({ url: url.origin, name: me.result.username })), sha);
      return new Response(r.ok ? "Tayyor! Botga /start yozing." : "GitHub xatosi " + r.status);
    }
    if (url.pathname === "/hook" && req.headers.get("x-telegram-bot-api-secret-token") === env.KEY) {
      const { message: m } = await req.json();
      if (m?.chat?.type === "private") {
        try { await onMessage(env, m); }
        catch (e) { await tg(env, "sendMessage", { chat_id: m.chat.id, text: "Xato: " + e.message }); }
      }
      return new Response("ok");
    }
    const v = url.pathname.match(/^\/v\/([\w-]+)\/(\d+)$/); // kichik videoni saytda ko'rsatish
    if (v) {
      const { data } = await read(env, "anime.json");
      const t = (data || []).find(a => a.id === v[1])?.t?.[v[2]];
      const src = t && await file(env, t.f);
      if (!src) return new Response("Topilmadi", { status: 404 });
      const range = req.headers.get("range");
      const r = await fetch(src, range ? { headers: { range } } : {});
      const h = new Headers(r.headers);
      h.set("content-type", "video/mp4");
      h.delete("content-disposition");
      return new Response(r.body, { status: r.status, headers: h });
    }
    return new Response("AnimeHub bot");
  }
};
