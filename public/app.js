const $ = (s) => document.querySelector(s);
const main = $("main");
const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const params = new URLSearchParams(location.search);
const code = params.get("room")?.toUpperCase() || "";
// /play is the QR link: no Google sign-in, join this one room with its invite key.
const guest = location.pathname === "/play";
let auth = JSON.parse(sessionStorage.getItem("room:" + code) || "null"),
  busy = false,
  last = "",
  state,
  toastTimer,
  offset = 0,
  sent = false,
  online = false;
const images = new Map();
function toast(msg) {
  $("#toast").textContent = msg;
  $("#toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").hidden = true), 3500);
}
$("#help").onclick = () => $("#rules").showModal();
$(".close").onclick = () => $("#rules").close();
$("#zoom").onclick = () => $("#zoom").close();
async function api(path, data = {}) {
  const res = await fetch((guest ? "/api/guest/" : "/api/") + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...auth, ...data }),
    signal: AbortSignal.timeout(12000),
  });
  if (res.status === 401 || res.status === 404) {
    sessionStorage.removeItem("room:" + code);
  }
  if (res.ok && path === "image") return URL.createObjectURL(await res.blob());
  const result = await res.json();
  if (!res.ok || result.error) throw Error(result.error || "Try again");
  return result;
}
function home(host = false) {
  const name =
    $("[name=name]")?.value || localStorage.getItem("nickname") || "";
  main.innerHTML = `<h1>Promptionary</h1><p class="tagline">Prompt an AI. Make a picture. Win the room.</p>
 <form class="card">${guest ? "" : `<div class="tabs"><button type="button" class="${host ? "" : "active"}" id="join">Join game</button><button type="button" class="${host ? "active" : ""}" id="create">Host game</button></div>`}
 <label>Nickname<input required maxlength="18" name="name" placeholder="Pick a fun name" value="${esc(name)}" autocomplete="off"></label>
 ${host ? `<p>5 questions · 3–8 players</p><small>Everyone generates their own image and uploads it here.</small><div id="auto" ${online ? "" : "hidden"}><label class="check"><input type="checkbox" name="auto">Generate automatically with Codex</label><input type="password" name="key" placeholder="Host key" hidden></div>` : `<label>Room code<input name="code" autocomplete="off" required minlength="5" maxlength="5" placeholder="ABCDE" value="${esc(code)}"></label>`}
 <button class="primary">${host ? "Create room" : "Join room"} <span>→</span></button></form>`;
  if (!guest) {
    $("#join").onclick = () => home(false);
    $("#create").onclick = () => home(true);
  }
  if (host)
    $("[name=auto]").onchange = (e) =>
      ($("[name=key]").hidden = !e.target.checked);
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const b = Object.fromEntries(new FormData(e.target));
    if (b.code) b.code = b.code.trim().toUpperCase();
    if (guest) b.invite = params.get("k");
    try {
      const result = await api(host ? "create" : "join", b);
      localStorage.setItem("nickname", b.name);
      sessionStorage.setItem("room:" + result.code, JSON.stringify(result));
      location.assign(guest ? location.href : "/?room=" + result.code);
    } catch (err) {
      toast(err.message);
      busy = false;
    }
  };
}
function tick() {
  const left = Math.ceil((state?.until - Date.now() - offset) / 1000);
  if ($("#clock")) $("#clock").textContent = Math.max(0, left) + "s";
  // out of time: send what's typed (the server allows a few seconds' grace)
  if (state?.auto && left <= 0 && $("#entry") && !sent) {
    sent = true;
    if ($("textarea").value.trim()) $("#entry").requestSubmit();
  }
}
setInterval(tick, 250);
async function update(path = "state", data = {}) {
  if (busy) {
    if (path !== "state") setTimeout(() => update(path, data), 100);
    return;
  }
  busy = true;
  try {
    state = await api(path, data);
    offset = state.now - Date.now();
    const key = JSON.stringify({
      ...state,
      now: 0,
      players: state.players.map((p) => p.name),
      entries: state.entries.map((e) => e.id),
    });
    if (key !== last) {
      sent = false;
      render(state);
      last = key;
    }
    tick();
    if ($("#roster"))
      $("#roster").innerHTML = state.players
        .map(
          (p, i) =>
            `<span class="chip">${i === 0 ? "♛ " : ""}${esc(p.name)}${p.submitted ? " ✓" : ""}</span>`,
        )
        .join("");
    if ($("#progress"))
      $("#progress").textContent =
        state.players.filter((x) =>
          state.phase === "vote" ? x.voted : x.submitted,
        ).length +
        " / " +
        state.players.length +
        (state.phase === "vote" ? " voted" : " finished");
    for (const img of document.querySelectorAll("[data-image]")) {
      const id = img.dataset.image;
      if (!images.has(id)) images.set(id, await api("image", { id }));
      if (img.src !== images.get(id)) img.src = images.get(id);
    }
  } catch (err) {
    if (!sessionStorage.getItem("room:" + code)) {
      location.replace(guest ? location.href : "/");
      return;
    }
    toast(err.message);
  } finally {
    busy = false;
  }
}
// qrcode-generator (MIT) is prepended to this script by build.js.
function qr(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
function startControls(s, label) {
  return s.host
    ? `<form id="start"><button class="primary" ${s.players.length < 3 ? "disabled" : ""}>${s.players.length < 3 ? "Waiting for 3 players" : label}</button></form>`
    : "<p>Waiting for the host…</p>";
}
function render(s) {
  document.body.className = "room";
  $("#art").hidden = true;
  $("#label").textContent = "ROOM " + s.code;
  const title = "<h1>Promptionary</h1>";
  const n = s.phase === "write" ? s.step : s.q;
  const question = `<span class="timer">Question ${n + 1} / ${s.total}${s.until ? ' · <span id="clock"></span>' : ""}</span><h2>${esc(s.question)}</h2>`;
  if (s.phase === "lobby") {
    const invite = location.origin + "/play?room=" + s.code + "&k=" + s.invite;
    main.innerHTML =
      title +
      `<div class="card"><small>ROOM CODE</small><div class="code">${s.code}</div><div class="qr" aria-label="QR code: scan to join">${qr(invite)}</div><small>Scan to join</small><button id="copy" class="quiet">Copy invite link</button><div id="roster" class="roster"></div><small>${s.auto ? "Automatic AI generation · 60s per prompt" : "Bring your own AI images · 3 min per prompt"} · 5 questions</small>${startControls(s, "Start game")}</div>`;
    $("#copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(invite);
        toast("Invite copied!");
      } catch {
        prompt("Invite link", invite);
      }
    };
  } else if (s.phase === "write" && s.step >= s.total) {
    main.innerHTML = `<div class="card"><h2>All ${s.total} prompts in!</h2><p>Voting starts when everyone finishes.</p><div class="roster" id="roster"></div><small id="progress"></small></div>`;
  } else if (s.phase === "write") {
    if (s.step === 0) {
      for (const url of images.values()) URL.revokeObjectURL(url);
      images.clear();
    }
    main.innerHTML = `<div class="card">${question}<form id="entry"><label>Your image prompt<textarea rows="3" required maxlength="240" placeholder="A honeymoon suite inside a car wash…" name="prompt"></textarea></label>
 ${s.auto ? "<small>One shot. It sends itself when time runs out.</small>" : '<button type="button" class="quiet" id="copyPrompt">Copy prompt</button><label>Generate in your favorite AI app, then add the image<input required type="file" accept="image/jpeg,image/png,image/webp" name="file"></label><img id="preview" hidden alt="Your entry">'}
 <button class="primary">${s.step + 1 < s.total ? "Send, next question →" : "Send last prompt"}</button></form>
 <div class="roster" id="roster"></div><small id="progress"></small></div>`;
    $("textarea").focus();
    if (!s.auto) {
      $("#copyPrompt").onclick = async () => {
        try {
          await navigator.clipboard.writeText($("textarea").value);
          toast("Prompt copied");
        } catch {
          $("textarea").select();
        }
      };
      $("[name=file]").onchange = (e) => {
        const img = $("#preview");
        URL.revokeObjectURL(img.src);
        img.hidden = !e.target.files.length;
        if (!img.hidden) img.src = URL.createObjectURL(e.target.files[0]);
      };
    }
    $("#entry").onsubmit = async (e) => {
      e.preventDefault();
      const b = new FormData(e.target);
      try {
        const image = s.auto ? undefined : await compress(b.get("file"));
        await update(s.auto ? "submit" : "upload", {
          prompt: b.get("prompt"),
          image,
          step: s.step,
        });
      } catch {
        toast("Try a different image.");
      }
    };
  } else if (s.phase === "wait") {
    main.innerHTML = `<div class="card">${question}<h3>Generating the pictures…</h3></div>`;
  } else if (s.phase === "final") {
    const ranked = [...s.players].sort((a, b) => b.score - a.score);
    main.innerHTML = `<div class="card"><h2>🏆 ${ranked
      .filter((p) => p.score === ranked[0].score)
      .map((p) => esc(p.name))
      .join(
        " & ",
      )}</h2><div class="roster">${ranked.map((p) => `<span class="chip">${esc(p.name)} · ${p.score}</span>`).join("")}</div>${startControls(s, "Play again")}</div>`;
  } else {
    const results = s.phase === "reveal";
    const ranked = [...s.players].sort((a, b) => b.score - a.score);
    main.innerHTML =
      question +
      (results
        ? "<h3>Prompt reveal</h3>"
        : `<h3>${s.vote ? "Vote locked!" : "Pick the funniest answer"} · <span id="progress"></span></h3>`) +
      '<div class="gallery">' +
      s.entries
        .map(
          (e, i) =>
            `<article><img data-image="${e.id}" alt="Entry ${i + 1}">${results ? `<h3>${esc(e.name)} +${e.votes * 100}</h3><p>“${esc(e.prompt)}”</p>` : `<button data-vote="${e.id}" class="${s.vote === e.id ? "selected" : ""}" ${s.vote || e.id === s.mine ? "disabled" : ""}>${e.id === s.mine ? "Your entry" : s.vote === e.id ? "Your pick ✓" : "Vote " + String.fromCharCode(65 + i)}</button>`}</article>`,
        )
        .join("") +
      "</div>" +
      (results
        ? `<div class="card"><h3>Standings</h3><div class="roster">${ranked.map((p) => `<span class="chip">${esc(p.name)} · ${p.score}</span>`).join("")}</div>${startControls(s, s.q + 1 < s.total ? "Next question" : "Final scores")}</div>`
        : "");
    document
      .querySelectorAll("[data-vote]")
      .forEach(
        (el) => (el.onclick = () => update("vote", { id: el.dataset.vote })),
      );
    document.querySelectorAll("[data-image]").forEach(
      (el) =>
        (el.onclick = () => {
          $("#zoom img").src = el.src;
          $("#zoom").showModal();
        }),
    );
  }
  if ($("#start"))
    $("#start").onsubmit = (e) => {
      e.preventDefault();
      update("start");
    };
}
async function compress(file) {
  if (file.size > 25000000) throw Error();
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width * scale;
  canvas.height = bitmap.height * scale;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
}
if (auth) {
  update();
  setInterval(() => update(), 2400);
} else {
  home();
  api("config")
    .then((c) => {
      online = c.online;
      if ($("#auto")) $("#auto").hidden = !online;
    })
    .catch(() => {});
}
