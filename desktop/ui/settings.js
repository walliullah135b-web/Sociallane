const sl = window.sociallane;
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const k of kids) e.append(k); return e; };

const PLATFORMS = [
  { slug: "youtube", name: "YouTube", fields: [["GOOGLE_CLIENT_ID", "OAuth client ID"], ["GOOGLE_CLIENT_SECRET", "OAuth client secret"]],
    note: "Google Cloud Console: create an OAuth client of type “Desktop app”, enable YouTube Data API v3, and publish the consent screen to “In production” (otherwise sign-in expires every 7 days)." },
  { slug: "facebook", name: "Facebook Pages", fields: [["META_APP_ID", "App ID"], ["META_APP_SECRET", "App secret"], ["META_GRAPH_VERSION", "Graph API version (optional)"]],
    note: "Meta for Developers: a Business app with Facebook Login for Business. Instagram uses the same app.", also: "instagram" },
  { slug: "instagram", name: "Instagram (optional separate app)", fields: [["INSTAGRAM_APP_ID", "Instagram app ID"], ["INSTAGRAM_APP_SECRET", "Instagram app secret"]],
    note: "Only if you use a separate Instagram app. Otherwise leave empty; Instagram uses the Meta app above." },
  { slug: "tiktok", name: "TikTok", fields: [["TIKTOK_CLIENT_KEY", "Client key"], ["TIKTOK_CLIENT_SECRET", "Client secret"]],
    note: "TikTok for Developers: register the app for Desktop, add Login Kit and Content Posting API. Until TikTok audits your app, posts can only be private." },
  { slug: "x", name: "X", fields: [["X_CLIENT_ID", "OAuth 2.0 client ID"], ["X_CLIENT_SECRET", "OAuth 2.0 client secret"]],
    note: "X charges for API posting. SocialLane never uses it unless you tick the box below.", paid: true },
];

let state;
const pending = {};
const set = (k, v) => { pending[k] = v; $("msg").textContent = "Unsaved changes"; };

function field(key, label) {
  const secret = state.secretKeys.includes(key);
  const input = el("input", { type: secret ? "password" : "text", id: key, autocomplete: "off", spellcheck: false });
  if (secret) input.placeholder = state.saved[key] ? "Saved. Type to replace it" : "Not set";
  else input.value = state.values[key] || "";
  input.oninput = () => set(key, input.value.trim());
  const wrap = el("div", {}, el("label", { htmlFor: key, textContent: label }), input);
  if (secret && state.saved[key]) {
    const rm = el("button", { textContent: "Remove", className: "small" });
    rm.onclick = () => { set(key, null); input.value = ""; input.placeholder = "Will be removed when you save"; };
    wrap.firstChild.append(el("span", { className: "saved", textContent: "✓ saved" }), " ", rm);
  }
  return wrap;
}

function checkbox(key, label, warn) {
  const box = el("input", { type: "checkbox", checked: state.values[key] === "true" });
  box.onchange = () => set(key, box.checked ? "true" : "false");
  return el("label", { className: "toggle" }, box, el("span", {}, label, warn ? el("br") : "", warn ? el("span", { className: "warn small", textContent: warn }) : ""));
}

function render() {
  $("background").checked = state.background;
  $("background").disabled = !state.isMac;
  const host = $("platforms");
  host.textContent = "";
  for (const p of PLATFORMS) {
    const s = el("section", {}, el("b", { textContent: p.name }), el("p", { className: "muted small", textContent: p.note }));
    const uris = [p.slug, ...(p.also ? [p.also] : [])].map((slug) => `${state.redirectBase}/api/oauth/${slug}/callback`);
    s.append(el("p", { className: "small" }, "Redirect URL: ", ...uris.flatMap((u, i) => [i ? " and " : "", el("code", { textContent: u })])));
    for (const [k, l] of p.fields) s.append(field(k, l));
    if (p.paid) s.append(checkbox("X_ENABLE_PAID_API", "Use the paid X API for posting", "X bills your X developer account for each post (pay-per-use). Leave off to use the free “Share on X” button instead."));
    host.append(s);
  }

  const ai = $("ai");
  ai.textContent = "";
  const sel = el("select", { id: "AI_PROVIDER" });
  for (const [v, t] of [["none", "Off"], ["ollama", "Ollama on this Mac (free)"], ["openai", "OpenAI-compatible service (may cost money)"], ["anthropic", "Anthropic Claude (paid API)"], ["gemini", "Google Gemini (free tier has limits)"]])
    sel.append(el("option", { value: v, textContent: t, selected: (state.values.AI_PROVIDER || "none") === v }));
  sel.onchange = () => set("AI_PROVIDER", sel.value);
  ai.append(el("p", { className: "muted small", textContent: "AI suggestions are always shown to you for approval; nothing AI-written is published on its own. Ollama is free and runs on this Mac: install it from ollama.com and run “ollama pull llama3.2”." }),
    el("label", { htmlFor: "AI_PROVIDER", textContent: "Provider" }), sel,
    field("AI_MODEL", "Model (optional, e.g. llama3.2)"), field("OLLAMA_URL", "Ollama address (optional)"), field("OPENAI_BASE_URL", "OpenAI-compatible base URL (optional)"),
    field("OPENAI_API_KEY", "OpenAI-compatible API key"), field("ANTHROPIC_API_KEY", "Anthropic API key"), field("GEMINI_API_KEY", "Gemini API key"));

  const em = $("email");
  em.textContent = "";
  em.append(el("p", { className: "muted small", textContent: "Failures always show inside SocialLane. Add an SMTP account to also get them by email, e.g. smtps://you%40gmail.com:app-password@smtp.gmail.com:465" }),
    field("SMTP_URL", "SMTP URL"), field("EMAIL_FROM", "From address"));

  const st = $("storage");
  st.textContent = "";
  st.append(el("p", { className: "muted small", textContent: `Your data folder: ${state.dataDir}` }),
    field("VIDEO_RETENTION_DAYS", "Delete videos this many days after all their posts are done (default 30)"),
    field("MIN_FREE_DISK_MB", "Refuse uploads when free disk space drops below this many MB (default 10240)"),
    field("MISSED_GRACE_HOURS", "Publish missed posts up to this many hours late (default 12)"));
  $("about").textContent = `SocialLane ${state.version}`;
}

async function loadBackups() {
  const rows = await sl.listBackups();
  const t = $("backups");
  t.textContent = "";
  if (!rows.length) t.append(el("tr", {}, el("td", { className: "muted", textContent: "No backups yet." })));
  for (const b of rows) {
    const btn = el("button", { textContent: "Restore…" });
    btn.onclick = () => sl.restoreBackup(b.file).then(loadBackups).catch((e) => alert(e.message));
    t.append(el("tr", {}, el("td", { textContent: new Date(b.createdAt).toLocaleString() }), el("td", { textContent: b.kind }), el("td", { textContent: `${(b.bytes / 1048576).toFixed(1)} MB` }), el("td", {}, btn)));
  }
}

$("background").onchange = async (e) => {
  const on = e.target.checked;
  $("bgmsg").textContent = on ? "Turning on…" : "Turning off…";
  try { await sl.setBackground(on); $("bgmsg").textContent = on ? "On. SocialLane keeps publishing after you close the window." : "Off. SocialLane runs only while its window is open."; }
  catch (err) { e.target.checked = !on; $("bgmsg").textContent = err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); $("bgmsg").className = "small err"; }
};
$("save").onclick = async () => {
  if (!Object.keys(pending).length) return ($("msg").textContent = "Nothing to save");
  $("save").disabled = true; $("msg").textContent = "Saving and restarting…";
  try { await sl.saveSettings(pending); for (const k of Object.keys(pending)) delete pending[k]; state = await sl.getSettings(); render(); $("msg").textContent = "Saved. SocialLane restarted with the new settings."; }
  catch (err) { $("msg").textContent = err.message; $("msg").className = "small err"; }
  finally { $("save").disabled = false; }
};
$("backupNow").onclick = () => sl.createBackup().then(loadBackups).catch((e) => alert(e.message));
$("resetPw").onclick = async () => {
  const a = $("pw1").value, b = $("pw2").value;
  if (a !== b) return ($("pwmsg").textContent = "The passwords don't match");
  $("pwmsg").textContent = "Saving…";
  try { const r = await sl.resetPassword(a); $("pw1").value = $("pw2").value = ""; $("pwmsg").textContent = `Done. Sign in as ${r.email} with the new password.`; }
  catch (err) { $("pwmsg").textContent = err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); }
};
(async () => { state = await sl.getSettings(); render(); await loadBackups(); })();
