/* =====================================================================
   Stockaarud : branchement sur Supabase
   Ce fichier fournit à l'appli les mêmes outils que sur claude.ai
   (base de données partagée, comptes, photos, téléchargements),
   mais avec la base Supabase de la structure.
   ===================================================================== */
(function () {
  "use strict";
  const CFG = window.STOCKAARUD_CONFIG || {};
  const LS = {
    get(k, d) { try { const v = localStorage.getItem("skb:" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("skb:" + k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem("skb:" + k); } catch (e) {} }
  };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  /* ---------- Plusieurs CAARUD sur le même appareil ----------
     Chaque base a ses propres clés locales (rôle, cache, file d'attente hors ligne…). */
  const refOf = u => { const m = /^https:\/\/([a-z0-9-]+)\.supabase\.co(?:[\/:?#]|$)/i.exec(u || ""); return m ? m[1].toLowerCase() : String(u || "").replace(/[^a-z0-9]/gi, "").slice(-24); };
  const lsKeys = p => { const o = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(p)) o.push(k); } } catch (e) {} return o; };
  const lsDrop = p => lsKeys(p).forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
  function addBase(u, k, n) {
    const r = refOf(u); if (!r) return;
    const L = LS.get("bases", []), e = L.find(x => refOf(x.u) === r);
    if (e) { e.u = u; e.k = k; if (n) e.n = n; } else L.push({ u, k, n: n || "" });
    LS.set("bases", L);
  }
  if (LS.get("bases", null) === null) {
    const u0 = LS.get("url", "") || CFG.supabaseUrl || "", r0 = refOf(u0);
    LS.set("bases", []);
    if (r0) {
      ["role", "uid", "cache"].forEach(k => { const v = LS.get(k, null); if (v !== null) LS.set(r0 + ":" + k, v); LS.del(k); });
      lsKeys("stk:").forEach(k => { try { localStorage.setItem("stk@" + r0 + ":" + k.slice(4), localStorage.getItem(k)); localStorage.removeItem(k); } catch (e) {} });
      addBase(u0, LS.get("key", "") || CFG.supabaseKey || "");
    }
  }
  const params = new URLSearchParams(location.search);
  const urlCode = (params.get("code") || "").trim().toUpperCase();
  // La base du CAARUD voyage dans le lien d'invitation : ?b=<projet>&k=<clé publique>
  const pB = (params.get("b") || "").trim(), pK = (params.get("k") || "").trim(), pN = (params.get("n") || "").replace(/[<>]/g, "").trim().slice(0, 60);
  /* Un lien ne peut désigner qu'un projet Supabase (ou la base prévue par config.js), et ne remplace jamais la base en cours sans demander. */
  const linkUrl = b => { b = String(b || "").trim(); if (/^[a-z0-9]{20}$/i.test(b)) return "https://" + b.toLowerCase() + ".supabase.co"; const u = b.replace(/\/+$/, ""); if (/^https:\/\/[a-z0-9]{20}\.supabase\.co$/i.test(u)) return u.toLowerCase(); if (CFG.supabaseUrl && u === String(CFG.supabaseUrl).replace(/\/+$/, "")) return u; return ""; };
  const keyOk = k => /^[A-Za-z0-9._-]{20,600}$/.test(k);
  const autreBase = u => { const cur = refOf(LS.get("url", "") || CFG.supabaseUrl || ""), L = LS.get("bases", []) || []; return (!!cur || L.length > 0) && cur !== refOf(u) && !L.some(x => refOf(x.u) === refOf(u)); };
  let linkOk = false;
  if (pB && pK) {
    const u = linkUrl(pB);
    if (u && keyOk(pK) && (!autreBase(u) || confirm("Ce lien ouvre la base d'un autre CAARUD que celui de cet appareil. Continuer ?"))) { LS.set("url", u); LS.set("key", pK); addBase(u, pK, pN); LS.del("local"); linkOk = true; }
  }
  if (urlCode && (linkOk || !(pB && pK))) { LS.set("pendingCode", urlCode); LS.set("pendingFor", refOf(LS.get("url", "") || CFG.supabaseUrl || "")); }
  const cameFromUrl = !!(urlCode && linkOk);
  if (urlCode || pB || pK || pN) history.replaceState(null, "", location.pathname + location.hash);

  let sbUrl = LS.get("url", "") || CFG.supabaseUrl || "";
  let sbKey = (LS.get("url", "") ? LS.get("key", "") : "") || CFG.supabaseKey || "";
  /* Mode sans compte : tout reste sur cet appareil, jusqu'à ce qu'on branche une base */
  const LOCAL = !!LS.get("local", false);
  const base = LOCAL ? "local" : refOf(sbUrl);
  if (base && !LOCAL) addBase(sbUrl, sbKey);
  window.STK_NS = base ? "stk@" + base + ":" : "stk:";
  const BK = { get: (k, d) => LS.get(base + ":" + k, d), set: (k, v) => LS.set(base + ":" + k, v), del: k => LS.del(base + ":" + k) };
  let sb = null, uid = null, role = BK.get("role", null), synced = false;

  /* ---------- Écran de connexion ---------- */
  const OV_STYLE = `
  #skb{position:fixed;inset:0;z-index:100;background:var(--bg,#f2f5f3);color:var(--fg,#14201d);overflow:auto;
    padding:calc(24px + env(safe-area-inset-top,0px)) max(16px,env(safe-area-inset-right,0px)) calc(24px + env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px))}
  #skb .in{max-width:440px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
  #skb .logo{display:flex;align-items:center;gap:12px}#skb .logo img{width:52px;height:52px}
  #skb .logo b{font:800 24px var(--display,"Archivo",sans-serif);letter-spacing:.01em;text-transform:uppercase}
  #skb .logo b span{color:var(--brand-2,#f2b705);-webkit-text-stroke:3px var(--brand-ink,#14201d);paint-order:stroke fill}
  #skb .card{background:var(--surface,#fff);border:1px solid var(--line,#d0dbd5);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px}
  #skb h2{margin:0;font:800 19px var(--display,"Archivo",sans-serif)}#skb p{margin:0}
  #skb label{display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--muted,#53645d)}
  #skb .err{color:var(--crit,#b3332a);font-weight:700;min-height:1.2em}
  #skb .code{font:800 26px var(--display,"Archivo",sans-serif);letter-spacing:.25em;text-align:center;text-transform:uppercase}
  #skb .step{display:flex;gap:10px;align-items:flex-start}#skb .step .n{flex:none;width:28px;height:28px;border-radius:50%;background:var(--accent,#1f4d3a);color:#fff;display:grid;place-items:center;font-weight:800}
  #skb .chk{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:4px;font-size:14px;font-weight:700}#skb .chk li:empty{display:none}#skb .chk .ok{color:var(--good,#1f6b45)}#skb .chk .ko{color:var(--crit,#b3261e)}#skb details{margin-top:12px}#skb details summary{cursor:pointer;font-weight:700;padding:10px 0}#skb details p{font-size:14px;color:var(--muted,#53645d);margin:0 0 6px}
  #skb .step .t{display:block;margin-bottom:2px}#skb .step p b{color:var(--fg,#14201d)}#skb .step p{font-size:14px;color:var(--muted,#53645d);margin:0 0 6px}
  #skb .row{display:flex;flex-wrap:wrap;gap:8px}#skb a.btn{text-decoration:none;display:inline-flex;align-items:center}
  #skb textarea{width:100%;box-sizing:border-box;font:13px ui-monospace,monospace;padding:8px;border:1px solid var(--line,#d0dbd5);border-radius:8px;word-break:break-all}
  #skb .fine{font-size:13px;color:var(--muted,#53645d)}#skb .man{display:flex;flex-direction:column;gap:10px;padding-top:4px}
  #skb .chk.big{font-size:15px;gap:10px;margin:4px 0}#skb .chk.big .now{color:var(--fg,#14201d)}#skb .chk.big .todo{color:var(--muted,#53645d);font-weight:500}
  #skb ul.gains{margin:0;padding:0;list-style:none;display:grid;gap:8px}#skb ul.gains li{display:flex;gap:10px;align-items:center;font-weight:700}#skb ul.gains li span{flex:none;width:34px;height:34px;border-radius:10px;background:var(--bg,#f2f5f3);color:var(--accent,#1f4d3a);display:grid;place-items:center;font-size:18px}.gains li span svg{width:20px;height:20px}
  #skb a.demo{color:var(--accent,#1f4d3a);font-weight:700;display:flex;align-items:center;min-height:44px;margin:-6px 0}
  #skb ol.quoi{margin:0;padding:0;list-style:none;display:grid;gap:8px;counter-reset:q}#skb ol.quoi li{display:flex;gap:10px;font-size:14px;color:var(--muted,#53645d)}#skb ol.quoi li::before{counter-increment:q;content:counter(q);flex:none;width:22px;height:22px;border-radius:50%;background:var(--brand-2,#f2b705);color:var(--brand-ink,#14201d);display:grid;place-items:center;font-weight:800;font-size:12px}#skb ol.quoi b{color:var(--fg,#14201d)}
  #skb .mot{font-weight:700;color:var(--accent,#1f4d3a)}#skb .bar{height:10px;border-radius:5px;background:var(--line,#d0dbd5);overflow:hidden}#skb .bar span{display:block;height:100%;background:linear-gradient(90deg,var(--accent,#1f4d3a),var(--brand-2,#f2b705));border-radius:5px;transition:width .6s ease}
  #skb details.pb{font-size:14px;color:var(--muted,#53645d)}#skb details.pb summary{cursor:pointer;min-height:44px;display:flex;align-items:center}#skb details.pb p{margin:4px 0}
  #skb details.inst{margin-top:0}#skb details.inst>summary{list-style:none;display:flex;flex-direction:column;gap:2px;min-height:44px;justify-content:center}#skb details.inst>summary::-webkit-details-marker{display:none}#skb details.inst>summary b{font:800 17px var(--display,"Archivo",sans-serif);color:var(--fg,#14201d)}#skb details.inst>summary b::after{content:" ›";color:var(--muted,#53645d)}#skb details.inst[open]>summary b::after{content:" ⌄"}#skb details.inst>summary small{font-weight:400;color:var(--muted,#53645d);font-size:14px}#skb details.inst[open]>summary{margin-bottom:6px}
  #skb .cmain{border:2px solid var(--accent,#1f4d3a)}
  #skb .equ{border:2px solid var(--brand-2,#f2b705)}#skb .ou{margin:-4px 2px;font-size:14px;color:var(--muted,#53645d);font-weight:700}
  #skb .otp{position:relative;height:58px}#skb .otp input{position:absolute;inset:0;width:100%;height:100%;opacity:0;font-size:16px;z-index:2;cursor:text}
  #skb .otp .cells{display:flex;gap:6px;justify-content:center;height:100%}#skb .otp .cells span{flex:1;max-width:46px;border:2px solid var(--line,#d0dbd5);border-radius:10px;display:grid;place-items:center;font:800 24px var(--display,"Archivo",sans-serif);background:var(--surface,#fff);transition:border-color .15s,transform .15s}
  #skb .otp .cells span.on{border-color:var(--fg,#14201d)}#skb .otp .cells span.cur{border-color:var(--accent,#1f4d3a);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent,#1f4d3a) 25%,transparent)}
  #skb .otp .cells span.on:last-of-type{animation:skbIn .2s ease}@keyframes skbIn{from{transform:scale(.8)}}
  #skb .scanb{display:inline-flex;align-items:center;justify-content:center;gap:8px}#skb .scanb svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
  #skb .scanv{position:fixed;inset:0;z-index:5;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:20px;color:#fff}#skb .scanv video{width:min(90vw,420px);aspect-ratio:1;object-fit:cover;border-radius:18px;border:3px solid var(--brand-2,#f2b705)}
  #skb .ens{color:var(--fg,#14201d)}#skb .spin{display:inline-block;width:14px;height:14px;margin-right:8px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:skbSp .8s linear infinite;vertical-align:-2px}@keyframes skbSp{to{transform:rotate(360deg)}}
  @media (prefers-reduced-motion:reduce){#skb .spin,#skb .otp .cells span{animation:none}}
  #skb .alt{background:none;border:0;color:var(--accent,#1f4d3a);text-decoration:underline;font:inherit;cursor:pointer;padding:10px 0;min-height:44px;text-align:left}`;
  let ov = null;
  function show(html) {
    if (!document.getElementById("skbStyle")) { const st = document.createElement("style"); st.id = "skbStyle"; st.textContent = OV_STYLE; document.head.appendChild(st); }
    if (!ov) { ov = document.createElement("div"); ov.id = "skb"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", "Connexion à Stockaarud"); document.body.appendChild(ov); }
    ov.innerHTML = '<div class="in"><div class="logo"><img src="icons/icon-192.png" alt=""><b>Stock<span>aarud</span></b></div>' + html + "</div>";
    const f = ov.querySelector("input"); if (f) setTimeout(() => f.focus(), 50);
  }
  function hide() { if (ov) { ov.remove(); ov = null; } }
  const $ = s => ov && ov.querySelector(s);
  function busy(btn, on) { if (btn) { btn.disabled = on; btn.dataset.t = btn.dataset.t || btn.textContent; btn.textContent = on ? "Un instant…" : btn.dataset.t; } }

  const SB_DASH = "https://supabase.com/dashboard/project/_/";
  let setupSql = "";
  function refFromKey(k) {
    try { const p = JSON.parse(atob(k.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return p.ref || ""; } catch (e) { return ""; }
  }
  /* Bouton « Connecter Supabase » : le relais crée et règle la base dans le compte Supabase du CAARUD. */
  const CONNECTER = CFG.connecter || "https://apoepftykwoztrrjtjyx.supabase.co/functions/v1/connecter";
  const OA_OK = !!CFG.connecter || location.origin === "https://stockaarud.github.io";
  const OA_ERR = { refus: "Tu n'as pas donné l'autorisation : rien n'a été créé.", config: "La connexion automatique n'est pas disponible pour le moment. Installe à la main, ci-dessous.", occupe: "Le service est très demandé en ce moment : réessaie dans 10 minutes, ou installe à la main.", appli: "Recharge la page, puis réessaie." };
  /* Un secret gardé sur cet appareil accompagne la connexion : un lien de retour ouvert ailleurs ne branche rien. */
  function oaPartir() {
    const a = new Uint8Array(24); crypto.getRandomValues(a);
    const lien = [...a].map(x => x.toString(16).padStart(2, "0")).join("");
    LS.set("oaLien", lien);
    location.href = CONNECTER + "?retour=" + encodeURIComponent(location.origin + location.pathname) + "&lien=" + lien;
  }
  function screenSetup(msg, oaMsg) {
    if (!setupSql) fetch("supabase/setup.sql").then(r => r.ok ? r.text() : "").then(t => { setupSql = t; }).catch(() => {});
    const st = (n, t, body) => `<div class="step"><span class="n">${n}</span><div><b class="t">${t}</b>${body}</div></div>`;
    const lk = (href, t) => `<a class="btn small" href="${href}" target="_blank" rel="noopener">${t}</a>`;
    const hasLocal = !!localStorage.getItem("skb:local:cache");
    show((LOCAL ? "" : `<div class="card equ"><h2>Tu fais partie d'une équipe ?</h2><p>Scanne le QR code de l'affiche avec l'appareil photo de ton téléphone, ou ouvre le lien envoyé par ton responsable stock. Tout se règle tout seul.</p></div><p class="ou">ou, si tu installes Stockaarud pour ton CAARUD :</p>`) + (LOCAL ? `<div class="card"><h2>Passer en ligne</h2><p>Crée la base de ton CAARUD ci-dessous : 3 minutes, même depuis ce téléphone. À la fin, tout ce que tu as saisi sur cet appareil y sera envoyé, et tu pourras inviter l'équipe.</p><button class="alt" id="sBack">Plus tard : revenir à l'appli</button></div>` : `<div class="card cmain"><h2>${hasLocal ? "Reprendre Stockaarud" : "Commencer avec Stockaarud"}</h2><ul class="gains"><li><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h2.2l2.2 10.2h10.2L20 8H6.4"/><circle cx="9.5" cy="19" r="1.4"/><circle cx="16.5" cy="19" r="1.4"/></svg></span>Les commandes se calculent toutes seules</li><li><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg></span>Une alerte avant chaque rupture</li><li><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V11M10 20V5M15 20v-7M20 20V9"/></svg></span>Les chiffres du rapport d'activité en un clic</li></ul><p>Aucun compte à créer pour commencer : ton stock est gardé sur cet appareil. Le jour où tu veux que l'équipe note depuis ses téléphones, tu passes en ligne en 3 minutes, et tout ce que tu as saisi est repris.</p><button class="btn primary big" id="sLocal">${hasLocal ? "Reprendre sur cet appareil" : "Commencer"}</button><details class="pb"><summary>Bon à savoir</summary><p>Tant que tu n'es pas en ligne, tout reste sur cet appareil : un seul appareil, et tout est perdu s'il casse ou si l'historique du navigateur est effacé. L'appli te le rappelle et propose une sauvegarde.</p></details>
      <a class="demo" href="https://stockaarud.github.io/demo/" target="_blank" rel="noopener">Voir d'abord la démo, avec un CAARUD fictif ›</a>
      <a class="demo" href="https://stockaarud.github.io/docs/presentation-direction-stockaarud.pdf" target="_blank" rel="noopener">Une page pour convaincre ta direction (PDF) ›</a></div>`) + `
      ${LOCAL ? `<div class="card">` : `<details class="card inst"${msg || oaMsg || sbKey ? " open" : ""}><summary><b>Installer directement en ligne</b><small>Si l'équipe doit noter dès le premier jour. 3 minutes.</small></summary>`}
      <p>Chaque CAARUD a sa propre base de données, gratuite, que personne d'autre ne voit.</p>
      ${OA_OK ? `<p>Le plus simple : connecte ton compte Supabase (gratuit, tu peux le créer au passage). Stockaarud y crée la base et la règle tout seul, en 2 à 3 minutes. Ça marche aussi depuis un téléphone.</p>
      <p><b>Ce qui va se passer :</b></p><ol class="quoi">
        <li><span>Supabase te demande de <b>te connecter</b>, ou de <b>créer un compte gratuit</b>.</span></li>
        <li><span>Une page en anglais te demande d'<b>autoriser Stockaarud</b>. Vérifie que l'organisation proposée est bien la tienne, puis valide.</span></li>
        <li><span>Tu reviens ici et <b>tout se fait tout seul</b>. Ensuite, 5 petites étapes pour ton stock et ton équipe.</span></li></ol>
      <div class="err" role="alert" id="sOE">${esc(oaMsg || "")}</div><button class="btn primary big" id="sOA">Connecter Supabase</button>
      <p class="fine">L'autorisation sert uniquement à l'installation, puis elle est effacée. Tu peux aussi la retirer toi-même dans Supabase.</p>
      <details id="sMan"${msg || sbKey ? " open" : ""}><summary>Installer à la main (15 minutes)</summary><div class="man">` : `<p>Compte 15 minutes, sur un ordinateur.</p><div class="man">`}
      ${st(1, "Créer la base", `<p>Crée un compte gratuit Supabase, puis un projet « stockaarud » en Europe avec <b>New project</b> (nouveau projet). Attends qu'il soit prêt (1 à 2 minutes).</p><div class="row">${lk("https://supabase.com/dashboard/new", "Créer le projet")}</div>`)}
      ${st(2, "Préparer la base", `<p>Copie le script, ouvre <b>SQL Editor</b> (l'éditeur SQL), colle-le et clique sur <b>Run</b> (exécuter).</p><div class="row"><button class="btn small" id="sCopy">Copier le script</button>${lk(SB_DASH + "sql/new", "Ouvrir l'éditeur SQL")}</div><textarea id="sSql" readonly hidden rows="4" aria-label="Script d'installation"></textarea><p>Puis active <b>Allow anonymous sign-ins</b> (autoriser les connexions anonymes) et clique sur <b>Save</b> (enregistrer) : c'est ce qui permet d'entrer avec un code, sans mot de passe.</p><div class="row">${lk(SB_DASH + "auth/providers", "Ouvrir le réglage")}</div>`)}
      ${st(3, "Brancher l'appli", `<p>Ouvre la page des clés. Copie la <b>Publishable key</b> (la clé publique, elle commence par sb_publishable) et colle-la ici. Copie aussi l'adresse de cette page, dans la barre du navigateur.</p><div class="row">${lk(SB_DASH + "settings/api-keys", "Ouvrir la page des clés")}</div>`)}
      <label>Clé publique (Publishable key)<textarea id="sK" rows="2" autocomplete="off" spellcheck="false">${esc(sbKey)}</textarea></label>
      <label id="sUL" hidden>Adresse de la page des clés, ou du projet<input id="sU" placeholder="https://supabase.com/dashboard/project/…" value="${esc(sbUrl)}" autocomplete="off"></label>
      <ul class="chk" id="sChk" hidden aria-live="polite"><li id="sC1"></li><li id="sC2"></li></ul>
      <details id="sCD"><summary>J'ai un code d'installation</summary><p>Utile si l'heure est passée depuis le script, ou si la base a déjà été installée. Pour en obtenir un, lance <b>select public.code_secours();</b> dans l'éditeur SQL.</p><label>Code d'installation<input id="sC" class="code" maxlength="10" autocomplete="off" autocapitalize="characters"></label></details>
      <div class="err" role="alert" id="sE">${esc(msg || "")}</div><button class="btn ${OA_OK ? "" : "primary "}big" id="sGo">Installer</button>
      <button class="alt" id="sAcc">J'ai un compte responsable stock avec e-mail</button></div>${OA_OK ? "</details>" : ""}${LOCAL ? "</div>" : "</details>"}`);
    if ($("#sOA")) $("#sOA").onclick = () => { busy($("#sOA"), true); oaPartir(); };
    if ($("#sLocal")) $("#sLocal").onclick = () => { LS.set("local", true); location.reload(); };
    if ($("#sBack")) $("#sBack").onclick = () => { hide(); };
    $("#sCopy").onclick = () => {
      const ta = $("#sSql");
      if (!setupSql) { $("#sE").textContent = "Le script n'est pas encore chargé : réessaie dans une seconde."; return; }
      const done = () => { $("#sCopy").textContent = "Script copié ✓"; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(setupSql).then(done, () => { ta.hidden = false; ta.value = setupSql; ta.select(); });
      else { ta.hidden = false; ta.value = setupSql; ta.select(); }
    };
    /* L'adresse : celle du projet, ou n'importe quelle page du tableau de bord Supabase (elle contient l'identifiant du projet). */
    const urlOf = (k) => {
      const ref = refFromKey(k); if (ref) return "https://" + ref + ".supabase.co";
      const t = $("#sU").value.trim(), m = t.match(/project\/([a-z0-9]{20})(?:[/?#]|$)/) || t.match(/([a-z0-9]{20})\.supabase\.co/) || t.match(/^([a-z0-9]{20})$/);
      return m ? "https://" + m[1] + ".supabase.co" : "";
    };
    /* Vérification en direct : dès que la clé et l'adresse sont là, on dit ce qui est prêt et ce qui manque. */
    let chkT = 0, chkN = 0;
    const li = (el, ok, t) => { el.className = ok === true ? "ok" : ok === false ? "ko" : ""; el.textContent = (ok === true ? "✓ " : ok === false ? "✗ " : "… ") + t; };
    const verifier = async () => {
      const k = $("#sK").value.trim(), u = urlOf(k), n = ++chkN, box = $("#sChk");
      if (k.length < 20 || !u) { box.hidden = true; return null; }
      box.hidden = false; li($("#sC1"), null, "Vérification de la base…"); li($("#sC2"), null, "Vérification des connexions par code…");
      const out = { tables: null, anon: null, cle: true };
      try {
        const r = await fetch(u + "/rest/v1/rpc/ping", { method: "POST", headers: { apikey: k, authorization: "Bearer " + k, "content-type": "application/json" }, body: "{}" });
        if (r.status === 401 || r.status === 403) out.cle = false; else out.tables = r.ok;
      } catch (e) { out.net = true; }
      try {
        const r = await fetch(u + "/auth/v1/settings", { headers: { apikey: k } });
        if (r.ok) { const j = await r.json(); out.anon = !!(j && j.external && j.external.anonymous_users); } else if (r.status === 401 || r.status === 403) out.cle = false;
      } catch (e) { out.net = true; }
      if (n !== chkN) return out;
      if (out.net && out.tables === null && out.anon === null) { li($("#sC1"), false, "Base introuvable : vérifie l'adresse et ta connexion internet."); $("#sC2").textContent = ""; return out; }
      if (!out.cle) { li($("#sC1"), false, "Cette clé n'est pas reconnue par ce projet : recopie la Publishable key."); $("#sC2").textContent = ""; return out; }
      li($("#sC1"), out.tables, out.tables ? "Base préparée" : "Le script n'est pas encore passé (étape 2).");
      li($("#sC2"), out.anon, out.anon ? "Connexions par code autorisées" : "Il reste à activer « Allow anonymous sign-ins » (étape 2).");
      if (out.tables && out.anon) $("#sE").textContent = "";
      return out;
    };
    const chk = () => { const k = $("#sK").value.trim(); $("#sUL").hidden = !k || !!refFromKey(k); clearTimeout(chkT); chkT = setTimeout(verifier, 600); };
    $("#sK").oninput = chk; $("#sU").oninput = chk; chk();
    window.addEventListener("focus", () => { if ($("#sChk") && !$("#sChk").hidden) verifier(); });
    $("#sAcc").onclick = () => {
      const k = $("#sK").value.trim(), u = urlOf(k);
      if (!u || k.length < 20) { $("#sE").textContent = "Colle d'abord la clé publique de ta base et son adresse (étape 3)."; return; }
      LS.set("url", u); LS.set("key", k); addBase(u, k); location.reload();
    };
    $("#sGo").onclick = async () => {
      const k = $("#sK").value.trim(), code = $("#sC").value.trim().toUpperCase(), b = $("#sGo"), u = urlOf(k);
      $("#sE").textContent = "";
      if (k.length < 20) { $("#sE").textContent = "Colle la clé publique (étape 3)."; return; }
      if (!u) { $("#sE").textContent = "Colle aussi l'adresse de la page des clés (elle commence par https://supabase.com/dashboard/project/)."; return; }
      if (code && code.length < 6) { $("#sE").textContent = "Ce code d'installation est trop court."; return; }
      busy(b, true);
      try {
        const v = await verifier();
        if (v && v.cle && v.tables === false) { busy(b, false); $("#sE").textContent = "Le script n'est pas encore passé : fais l'étape 2, puis réessaie."; return; }
        if (v && v.cle && v.anon === false) { busy(b, false); $("#sE").textContent = "Les connexions par code ne sont pas encore autorisées : active « Allow anonymous sign-ins » (étape 2), puis réessaie."; return; }
        const c = window.supabase.createClient(u, k, { auth: { persistSession: true, autoRefreshToken: true } });
        const r = await c.auth.signInAnonymously();
        if (r.error) { busy(b, false); $("#sE").textContent = /anonymous/i.test(r.error.message) ? "Les connexions par code ne sont pas encore autorisées : active « Allow anonymous sign-ins » (étape 2), puis réessaie." : /api key|invalid/i.test(r.error.message) ? "Cette clé n'est pas reconnue : vérifie que c'est bien la Publishable key de ce projet." : netMsg(r.error); return; }
        const j = code ? await c.rpc("rejoindre", { p_code: code }) : await c.rpc("premiere_installation");
        if (j.error) { busy(b, false); $("#sE").textContent = /function|rejoindre|premiere_installation|schema cache/i.test(j.error.message) ? "La base n'est pas à jour : refais l'étape 2 (copie le script et relance-le), puis réessaie." : netMsg(j.error); await c.auth.signOut(); return; }
        if (j.data !== "coordo") {
          busy(b, false); await c.auth.signOut();
          if (code) $("#sE").textContent = "Ce code d'installation n'est pas valide ou a expiré (7 jours, une seule utilisation). Dans Supabase, lance « select public.code_secours(); » pour en obtenir un nouveau.";
          else { $("#sE").textContent = "Cette base a déjà un responsable stock, ou le script est passé depuis plus d'une heure. Relance le script (étape 2) puis réessaie, ou utilise un code d'installation."; $("#sCD").open = true; }
          return;
        }
        brancher(u, k);
      } catch (e) { busy(b, false); $("#sE").textContent = netMsg(e); }
    };
  }
  function brancher(u, k) {
    if (LOCAL || localStorage.getItem("skb:local:cache")) LS.set("migrate", refOf(u));
    LS.del("local"); LS.set("url", u); LS.set("key", k); addBase(u, k);
    history.replaceState(null, "", location.pathname); location.reload();
  }
  /* Suite de « Connecter Supabase » : on suit l'installation pas à pas, puis on entre dans la base. */
  function screenConnect(jeton) {
    const E = [["autorise", "Autorisation reçue"], ["creation", "Création de la base (1 à 2 minutes)"], ["script", "Préparation de la base"], ["reglage", "Connexions par code"], ["cles", "Branchement de l'appli"]];
    show(`<div class="card"><h2>Installation en cours</h2><p class="mot" id="oT">C'est parti !</p><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span id="oB" style="width:8%"></span></div><p id="oP">Laisse cette page ouverte : tout se fait tout seul, en 2 à 3 minutes.</p>
      <ul class="chk big" id="oL" aria-live="polite">${E.map(e => `<li data-e="${e[0]}" class="todo">${esc(e[1])}</li>`).join("")}</ul>
      <div class="err" role="alert" id="oE"></div><button class="btn primary big" id="oR" hidden>Recommencer</button><button class="alt" id="oM" hidden>Installer à la main</button></div>`);
    const lib = Object.fromEntries(E);
    const MOT = { autorise: ["C'est parti !", 15], creation: ["Supabase construit ta base : c'est le plus long.", 40], script: ["On y est presque !", 75], reglage: ["Dernière ligne droite !", 88], cles: ["Dernière ligne droite !", 95], fini: ["Ta base est prête 🎉", 100] };
    const voir = (etape) => { const i = E.findIndex(e => e[0] === etape); const mo = MOT[etape]; if (mo && $("#oT")) { $("#oT").textContent = mo[0]; $("#oB").style.width = mo[1] + "%"; $("#oB").parentNode.setAttribute("aria-valuenow", mo[1]); } ov.querySelectorAll("#oL li").forEach((li, n) => { const d = n < i || etape === "fini"; li.className = d ? "ok" : n === i ? "now" : "todo"; li.textContent = (d ? "✓ " : n === i ? "… " : "") + lib[li.dataset.e]; }); };
    const lien = LS.get("oaLien", "");
    const stop = (m) => { LS.del("oaLien"); if (!$("#oE")) return; $("#oE").textContent = m; $("#oP").hidden = true; $("#oR").hidden = !OA_OK; $("#oM").hidden = false; history.replaceState(null, "", location.pathname); };
    $("#oR").onclick = () => { busy($("#oR"), true); oaPartir(); };
    $("#oM").onclick = () => screenSetup(" ");
    const pause = ms => new Promise(r => setTimeout(r, ms));
    const entrer = async (ref, k, reprise) => {
      const u = "https://" + ref + ".supabase.co";
      const c = window.supabase.createClient(u, k, { auth: { persistSession: true, autoRefreshToken: true } });
      let r = null;
      /* Le réglage vient d'être posé : il met parfois quelques secondes à être pris en compte. */
      for (let i = 0; i < 8; i++) { r = await c.auth.signInAnonymously(); if (!r.error) break; await pause(3000); }
      if (r.error) return stop("La base est prête, mais l'entrée a échoué (" + netMsg(r.error) + "). Recharge la page dans une minute.");
      let j = null;
      for (let i = 0; i < 6; i++) { j = await c.rpc("premiere_installation"); if (!j.error || !/schema cache|function/i.test(j.error.message || "")) break; await pause(3000); }
      if (j.error) { await c.auth.signOut(); return stop(netMsg(j.error)); }
      if (j.data !== "coordo") {
        await c.auth.signOut();
        if (LOCAL) return stop("Ton compte Supabase a déjà une base « stockaarud » avec un responsable stock. Demande-lui un code pour la rejoindre.");
        LS.set(refOf(u) + ":msg", "Cette base existe déjà et a un responsable stock : entre avec ton code."); LS.set("url", u); LS.set("key", k); addBase(u, k);
        history.replaceState(null, "", location.pathname); location.reload(); return;
      }
      brancher(u, k);
    };
    (async () => {
      let rates = 0;
      for (;;) {
        if (!ov || !$("#oL")) return;
        let j = null;
        try { const r = await fetch(CONNECTER, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "avance", jeton, lien }) }); j = await r.json(); } catch (e) { j = null; }
        if (!j || !j.etape || j.etape === "relais") { if (++rates > 12) return stop("Le relais ne répond pas. Vérifie ta connexion internet, puis recharge la page."); await pause(4000); continue; }
        rates = 0;
        if (j.etape === "fini") { LS.del("oaLien"); voir("fini"); try { await entrer(j.ref, j.cle, j.reprise); } catch (e) { stop(netMsg(e)); } return; }
        if (j.etape === "echec" || j.etape === "expire") return stop(j.erreur || "L'installation n'a pas abouti.");
        voir(j.etape); await pause(j.etape === "creation" ? 5000 : 2500);
      }
    })();
  }

  /* L'arrivée d'un collègue : le nom du CAARUD, le code en cases, rien pour le responsable stock au premier plan */
  const baseNom = () => { const e = (LS.get("bases", []) || []).find(x => refOf(x.u) === base); return e && e.n ? e.n : ""; };
  const SCAN_OK = "BarcodeDetector" in window && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  let autoDone = false, scanStream = null;
  function screenLogin(msg) {
    const pc = LS.get("pendingFor", base) === base ? LS.get("pendingCode", "") : "", nm = baseNom();
    show(`<div class="card jn"><h2>${nm ? "Rejoindre l'équipe de " + esc(nm) : "Rejoindre l'équipe"}</h2>
      <p>${pc ? "Ton code est déjà rempli." : "Entre le code donné par ton responsable stock."} Pas de compte, pas de mot de passe.</p>
      <div class="otp" id="tOtp"><input id="tC" maxlength="10" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" inputmode="text" value="${esc(pc)}" aria-label="Code d'équipe, 6 caractères ou plus"><div class="cells" aria-hidden="true"></div></div>
      <div class="err" role="alert" id="tE">${esc(msg || "")}</div><button class="btn primary big" id="tGo">Rejoindre l'équipe</button>
      ${SCAN_OK ? `<button class="btn big scanb" id="tScan"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8"/></svg>Scanner le QR code</button>` : ""}
      <p class="fine">Pas de code ? Scanne le QR code de l'affiche avec l'appareil photo de ton téléphone, ou demande le lien à ton responsable stock.</p>
      <p class="fine ens"><b>Ensuite, pour noter :</b> Où ? Quoi ? Combien ? C'est tout.</p></div>
      <div class="scanv" id="tScV" hidden><video id="tVid" playsinline muted></video><p>Vise le QR code de l'affiche.</p><button class="btn big" id="tScX">Fermer</button></div>
      <details class="pb"><summary>Ça ne marche pas ?</summary><p>Vérifie que le téléphone a du réseau, puis redemande le lien ou le QR code à ton responsable stock : un code peut avoir expiré.</p></details>
      <details class="pb"><summary>Tu es responsable stock ?</summary>
      <div class="card" style="margin-top:6px"><h2>Responsable stock avec un compte</h2>
      <label>Adresse e-mail<input id="cM" type="email" autocomplete="username"></label>
      <label>Mot de passe<input id="cP" type="password" autocomplete="current-password"></label>
      <div class="err" role="alert" id="cE"></div><button class="btn big" id="cGo">Se connecter</button>
      <button class="alt" id="cfg">Changer de base de données</button></div></details>`);
    /* D3 : le code en cases */
    const inp = $("#tC"), cells = $("#tOtp .cells");
    const paint = () => { const v = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); if (v !== inp.value) inp.value = v; const n = Math.max(6, Math.min(10, v.length));
      cells.innerHTML = Array.from({ length: n }, (_, k) => `<span class="${k < v.length ? "on" : ""}${k === v.length && document.activeElement === inp ? " cur" : ""}">${esc(v[k] || "")}</span>`).join(""); };
    inp.addEventListener("input", paint); inp.addEventListener("focus", paint); inp.addEventListener("blur", paint); paint();
    inp.onkeydown = e => { if (e.key === "Enter") $("#tGo").click(); };
    $("#cP").onkeydown = e => { if (e.key === "Enter") $("#cGo").click(); };
    $("#cfg").onclick = () => screenSetup();
    /* D2 : sans réseau, on réessaie tout seul au retour du réseau */
    let attente = false;
    const go = async () => {
      const code = inp.value.trim().toUpperCase(), b = $("#tGo");
      if (code.length < 4) { $("#tE").textContent = "Entre le code (6 à 10 caractères)."; inp.focus(); return; }
      if (!navigator.onLine) { attendre(); return; }
      busy(b, true); b.textContent = "On te connecte à l'équipe…";
      try {
        let { data: s } = await sb.auth.getSession();
        if (!s.session) { const r = await sb.auth.signInAnonymously(); if (r.error) throw r.error; }
        const { data, error } = await sb.rpc("rejoindre", { p_code: code });
        if (error) throw error;
        if (!data) { busy(b, false); $("#tE").textContent = "Ce code ne marche plus : il est inconnu, désactivé ou expiré. Demande un nouveau lien ou le QR code au responsable stock."; return; }
        LS.del("pendingCode"); BK.set("code", code); BK.set("accueil", 1); await enter();
      } catch (e) { busy(b, false); if (!navigator.onLine || /fetch|network/i.test((e && e.message) || "")) { attendre(); return; } $("#tE").textContent = netMsg(e, "La connexion a échoué. Réessaie dans un instant."); }
    };
    const attendre = () => { if (attente) return; attente = true; const b = $("#tGo"); b.disabled = true; b.innerHTML = '<span class="spin" aria-hidden="true"></span>On réessaie dès que le réseau revient…'; $("#tE").textContent = "";
      addEventListener("online", () => { attente = false; const g = $("#tGo"); if (g) { g.disabled = false; g.textContent = "Rejoindre l'équipe"; go(); } }, { once: true }); };
    $("#tGo").onclick = go;
    /* A : le lien contient le code, on rejoint tout seul en ouvrant la page */
    if (pc && !msg && cameFromUrl && !autoDone) { autoDone = true; setTimeout(go, 250); }
    /* B : le scanner dans l'appli (Android, Chrome) */
    if (SCAN_OK) {
      const stop = () => { if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; } const v = $("#tScV"); if (v) v.hidden = true; };
      $("#tScX").onclick = stop;
      $("#tScan").onclick = async () => {
        let det; try { det = new BarcodeDetector({ formats: ["qr_code"] }); } catch (e) { $("#tE").textContent = "Le scanner ne marche pas sur ce téléphone : utilise l'appareil photo."; return; }
        try { scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }); } catch (e) { $("#tE").textContent = "L'appareil photo n'est pas autorisé. Utilise l'appareil photo du téléphone, ou tape le code."; return; }
        const v = $("#tVid"); v.srcObject = scanStream; $("#tScV").hidden = false; await v.play().catch(() => {});
        const tick = async () => { if (!scanStream) return; try { const r = await det.detect(v); const t = r && r[0] && r[0].rawValue; if (t) { stop(); let u = null; try { u = new URL(t); } catch (e) {}
          if (u && u.origin === location.origin && u.searchParams.get("b")) { location.href = t; return; }
          const c = u ? u.searchParams.get("code") : (/^[A-Z0-9]{4,10}$/i.test(t) ? t : ""); if (c) { inp.value = c.toUpperCase(); paint(); go(); } else $("#tE").textContent = "Ce QR code n'est pas celui de Stockaarud."; return; } } catch (e) {}
          requestAnimationFrame(tick) };
        tick();
      };
    }
    $("#cGo").onclick = async () => {
      const b = $("#cGo"); busy(b, true);
      const { error } = await sb.auth.signInWithPassword({ email: $("#cM").value.trim(), password: $("#cP").value });
      if (error) { busy(b, false); $("#cE").textContent = /invalid/i.test(error.message) ? "E-mail ou mot de passe incorrect." : netMsg(error); return; }
      await enter(true);
    };
  }

  function screenSignup() {
    show(`<div class="card"><h2>Créer le compte responsable stock</h2><p>Le premier compte créé gère le stock. Il sert aussi de compte de secours : garde bien le mot de passe. Les autres responsables stock n'ont pas besoin de compte : tu leur donneras un code.</p>
      <label>Adresse e-mail<input id="nM" type="email" autocomplete="username"></label>
      <label>Mot de passe (8 caractères ou plus)<input id="nP" type="password" autocomplete="new-password"></label>
      <div class="err" role="alert" id="nE"></div><button class="btn primary big" id="nGo">Créer le compte</button>
      <button class="alt" id="nBack">Retour</button></div>`);
    $("#nBack").onclick = () => screenLogin();
    $("#nGo").onclick = async () => {
      const m = $("#nM").value.trim(), p = $("#nP").value, b = $("#nGo");
      if (!/.+@.+\..+/.test(m) || p.length < 8) { $("#nE").textContent = "Vérifie l'e-mail et choisis un mot de passe d'au moins 8 caractères."; return; }
      busy(b, true);
      const { data, error } = await sb.auth.signUp({ email: m, password: p });
      if (error) { busy(b, false); $("#nE").textContent = netMsg(error); return; }
      if (!data.session) { show(`<div class="card"><h2>Confirme ton adresse</h2><p>Un e-mail de confirmation a été envoyé à ${esc(m)}. Clique sur le lien, puis reviens ici pour te connecter.</p><button class="btn primary big" id="ok">J'ai confirmé</button></div>`); $("#ok").onclick = () => screenLogin(); return; }
      await enter(true);
    };
  }

  function screenCoordoCode() {
    show(`<div class="card"><h2>Code responsable stock</h2><p>Stockaarud est déjà installé pour ce CAARUD. Demande un code de responsable stock (Réglages › Accès et appareils).</p>
      <input id="kC" class="code" maxlength="10" autocomplete="off" autocapitalize="characters" aria-label="Code responsable stock">
      <div class="err" role="alert" id="kE"></div><button class="btn primary big" id="kGo">Valider</button><button class="alt" id="kOut">Se déconnecter</button></div>`);
    $("#kOut").onclick = () => logout();
    $("#kGo").onclick = async () => {
      const { data, error } = await sb.rpc("rejoindre", { p_code: $("#kC").value.trim().toUpperCase() });
      if (error || data !== "coordo") { $("#kE").textContent = error ? netMsg(error) : "Ce code n'est pas un code de responsable stock valide, ou il a déjà servi ou expiré."; return; }
      await enter();
    };
  }

  function netMsg(e, fallback) {
    const m = (e && (e.message || e.error_description)) || "";
    if (!navigator.onLine || /fetch|network/i.test(m)) return "Pas de connexion internet. Réessaie dès que le réseau revient.";
    return fallback || m || "Une erreur est survenue.";
  }

  /* ---------- Entrée dans l'appli ---------- */
  let resolveReady; const ready = new Promise(r => (resolveReady = r));
  async function enter(fromCoordoLogin) {
    const { data: s } = await sb.auth.getSession();
    if (!s.session) { screenLogin(); return; }
    uid = s.session.user.id;
    const anon = !!s.session.user.is_anonymous;
    let r = null;
    try {
      const { data, error } = await sb.rpc("mon_role"); if (error) throw error; r = data;
      
    } catch (e) {
      if (role && BK.get("uid", null) === uid) r = role; // hors ligne : on garde le dernier rôle connu
      else { screenLogin(netMsg(e)); return; }
    }
    if (!r) { if (anon) { await sb.auth.signOut(); screenLogin("Cet appareil n'a plus accès. Demande un nouveau code au responsable stock."); } else screenCoordoCode(); return; }
    /* Déjà dans l'équipe, et un nouveau code vient d'être scanné (un code de responsable stock, par exemple) : on l'utilise au lieu de l'oublier */
    const pc = LS.get("pendingFor", base) === base ? LS.get("pendingCode", "") : "";
    if (pc) {
      if (r === "coordo") LS.del("pendingCode");
      else try {
        const { data, error } = await sb.rpc("rejoindre", { p_code: pc }); if (error) throw error;
        LS.del("pendingCode");
        const dire = m => setTimeout(() => { if (typeof window.toast === "function") window.toast(m); }, 1500);
        if (data === "coordo") { r = "coordo"; dire("Tu as maintenant accès à la gestion du stock"); }
        else if (!data) dire("Ce code ne marche plus : il a déjà servi ou il a expiré. Demande-en un nouveau.");
      } catch (e) { /* réseau absent : on réessaiera à la prochaine ouverture */ }
    }
    role = r; BK.set("role", r); BK.set("uid", uid);
    if (r === "coordo" && LS.get("migrate", "") === base) await migrateLocal();
    if (ov) hide();
    startSync();
    resolveReady(true);
  }
  function forgetLocal(r) {
    lsDrop("skb:" + r + ":"); lsDrop("stk@" + r + ":"); lsDrop("sb-" + r + "-auth-token");
    LS.set("bases", LS.get("bases", []).filter(x => refOf(x.u) !== r));
  }
  function bases() {
    return LS.get("bases", []).map(x => {
      const r = refOf(x.u); let pend = 0;
      try { const q = JSON.parse(localStorage.getItem("stk@" + r + ":queue") || "[]"); pend = Array.isArray(q) ? q.length : 0; } catch (e) {}
      return { ref: r, nom: x.n || "", cur: r === base, pend };
    });
  }
  function switchBase(r) {
    const e = LS.get("bases", []).find(x => refOf(x.u) === r); if (!e || r === base) return;
    LS.set("url", e.u); LS.set("key", e.k); location.reload();
  }
  function addLink(text) {
    let u; try { u = new URL(String(text || "").trim()); } catch (e) { return "Ce n'est pas un lien. Copie le lien d'invitation en entier."; }
    const b = (u.searchParams.get("b") || "").trim(), k = (u.searchParams.get("k") || "").trim(), c = (u.searchParams.get("code") || "").trim().toUpperCase();
    if (!b || !k) return "Ce lien n'est pas un lien d'invitation Stockaarud.";
    const url = linkUrl(b);
    if (!url || !keyOk(k)) return "Ce lien n'est pas un lien d'invitation Stockaarud valide.";
    LS.set("url", url); LS.set("key", k); addBase(url, k); if (c) { LS.set("pendingCode", c); LS.set("pendingFor", refOf(url)); }
    location.reload(); return "";
  }
  function setName(n) {
    n = String(n || "").trim(); const L = LS.get("bases", []), e = L.find(x => refOf(x.u) === base);
    if (e && n && e.n !== n) { e.n = n; LS.set("bases", L); }
  }
  async function migrateLocal() {
    let d = null; try { d = JSON.parse(localStorage.getItem("skb:local:cache") || "null"); } catch (e) {}
    if (!d) { LS.del("migrate"); return; }
    try { const { data: ex } = await sb.from("documents").select("coll,id,data").order("coll").order("id").range(0, 0);
      if (ex && ex.length) { LS.del("migrate"); show(`<div class="card"><h2>Cette base contient déjà des données</h2><p>Ce que tu as saisi sans compte n'a pas été envoyé, pour ne rien écraser. Il reste sur cet appareil : tu peux le retrouver depuis l'écran d'installation, « Reprendre sur cet appareil », et en télécharger une sauvegarde.</p><button class="btn primary big" id="mgK">Compris</button></div>`); await new Promise(res => { $("#mgK").onclick = res; }); return; } } catch (e) {}
    const rows = []; for (const c in d) for (const id in d[c]) rows.push({ coll: c, id, data: d[c][id], updated_at: new Date().toISOString() });
    show(`<div class="card"><h2>Envoi de tes données…</h2><p id="mgP">0 / ${rows.length}</p><p>Garde cette page ouverte.</p></div>`);
    try {
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await sb.from("documents").upsert(rows.slice(i, i + 200)); if (error) throw error;
        const el = $("#mgP"); if (el) el.textContent = Math.min(rows.length, i + 200) + " / " + rows.length;
      }
      LS.del("migrate"); lsDrop("skb:local:"); lsMove("stk@local:", "stk@" + base + ":");
    } catch (e) {
      show(`<div class="card"><h2>L'envoi n'a pas abouti</h2><p>${esc(netMsg(e))}</p><p>Tes données sont toujours sur cet appareil. Réessaie quand la connexion est bonne.</p><button class="btn primary big" id="mgR">Réessayer</button></div>`);
      await new Promise(res => { $("#mgR").onclick = res; }); return migrateLocal();
    }
  }
  const lsMove = (from, to) => lsKeys(from).forEach(k => { try { if (localStorage.getItem(to + k.slice(from.length)) == null) localStorage.setItem(to + k.slice(from.length), localStorage.getItem(k)); localStorage.removeItem(k); } catch (e) {} });
  async function logout() {
    let pend = 0; try { const q = JSON.parse(localStorage.getItem("stk@" + base + ":queue") || "[]"); pend = Array.isArray(q) ? q.length : 0; } catch (e) {}
    if (pend && !confirm(pend + " saisie" + (pend > 1 ? "s ne sont" : " n'est") + " pas encore envoyée" + (pend > 1 ? "s" : "") + " et " + (pend > 1 ? "seront perdues" : "sera perdue") + ". Se déconnecter quand même ?")) return;
    try { await sb.auth.signOut(); } catch (e) {}
    forgetLocal(base);
    const next = LS.get("bases", [])[0];
    if (next) { LS.set("url", next.u); LS.set("key", next.k); }
    location.reload();
  }

  /* ---------- Base de données (même interface que sur claude.ai) ---------- */
  const store = new Map();
  const cached = BK.get("cache", null);
  if (cached && typeof cached === "object") for (const c in cached) store.set(c, new Map(Object.entries(cached[c])));
  const collL = new Map(), docL = new Map();
  let saveT = 0;
  let cacheWarned = false;
  const tryStore = (k, v) => { try { localStorage.setItem("skb:" + base + ":" + k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const writeCache = () => {
    clearTimeout(saveT); saveT = 0; const o = {}; for (const [c, m] of store) o[c] = Object.fromEntries(m);
    if (tryStore("cache", o)) return;
    if (LOCAL) { if (!cacheWarned) { cacheWarned = true; alert("Il n'y a plus de place sur cet appareil pour enregistrer le stock. Télécharge une sauvegarde maintenant (Réglages), puis passe en ligne : sans cela, les prochaines saisies ne seront pas gardées."); } return; }
    // en ligne, la base garde tout : hors connexion, on se contente des 6 derniers mois et des inventaires
    const lim = Date.now() - 200 * 864e5, mv = {}; for (const [id, d] of store.get("mouvements") || []) if (d && (d.t >= lim || d.type === "inventaire")) mv[id] = d;
    if (!tryStore("cache", { ...o, mouvements: mv })) console.warn("Cache hors ligne impossible à enregistrer");
  };
  // sans compte, ce cache est la seule copie des données : on l'écrit presque tout de suite, et toujours avant de quitter la page
  function saveCache() { clearTimeout(saveT); saveT = setTimeout(writeCache, LOCAL ? 40 : 400); }
  if (LOCAL) { window.addEventListener("pagehide", () => { if (saveT) writeCache(); }); document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && saveT) writeCache(); }); }
  const meta = () => ({ fromCache: !synced, hasPendingWrites: false });
  function docSnap(c, id) { const m = store.get(c), d = m && m.get(id); return { id, exists: d !== undefined, data: () => d, metadata: meta() }; }
  function emitColl(c) {
    const ls = collL.get(c); if (!ls || !ls.size) return;
    const m = store.get(c) || new Map();
    const docs = [...m.keys()].sort().map(id => docSnap(c, id));
    const snap = { docs, size: docs.length, empty: !docs.length, metadata: meta(), docChanges: () => [] };
    ls.forEach(cb => { try { cb(snap); } catch (e) { console.error(e); } });
  }
  function emitDoc(c, id) { const ls = docL.get(c + "/" + id); if (ls) ls.forEach(cb => { try { cb(docSnap(c, id)); } catch (e) { console.error(e); } }); }
  function emitAll() { for (const c of collL.keys()) emitColl(c); for (const p of docL.keys()) { const [c, id] = p.split("/"); emitDoc(c, id); } }
  function put(c, id, data) { if (!store.has(c)) store.set(c, new Map()); if (data === undefined) store.get(c).delete(id); else store.get(c).set(id, data); saveCache(); emitColl(c); emitDoc(c, id); }

  function mapErr(error) {
    const m = (error && error.message) || "";
    if (!navigator.onLine || /fetch|network|Failed to fetch|timeout/i.test(m) || error.status === 0) return { code: "unavailable", message: m };
    if (/row-level security|permission|42501/i.test(m + (error.code || ""))) { setTimeout(resync, 50); return { code: "invalid_argument", message: m }; }
    return { code: "unavailable", message: m };
  }
  async function fullSync() {
    const fresh = new Map(); let from = 0; const step = 1000;
    for (;;) {
      const { data, error } = await sb.from("documents").select("coll,id,data").order("coll").order("id").range(from, from + step - 1);
      if (error) throw error;
      for (const r of data) { if (!fresh.has(r.coll)) fresh.set(r.coll, new Map()); fresh.get(r.coll).set(r.id, r.data); }
      if (data.length < step) break; from += step;
    }
    store.clear(); for (const [c, m] of fresh) store.set(c, m);
    synced = true; saveCache(); emitAll();
  }
  let channel = null, syncing = false;
  async function startSync() {
    if (!channel) {
      channel = sb.channel("stockaarud-docs").on("postgres_changes", { event: "*", schema: "public", table: "documents" }, p => {
        if (p.eventType === "DELETE") { const o = p.old || {}; if (o.coll) put(o.coll, o.id, undefined); }
        else { const n = p.new || {}; if (n.coll) put(n.coll, n.id, n.data); }
      }).subscribe(st => { if (st === "SUBSCRIBED") resync(); });
    }
    resync();
  }
  /* L'accès a pu être retiré (ou changé) depuis un autre appareil : on le vérifie avant de recharger les données. */
  async function checkAccess() {
    if (!navigator.onLine || !sb || !role) return true;
    try {
      const { data, error } = await sb.rpc("mon_role"); if (error) return true;
      if (!data) { BK.set("msg", "Cet appareil n'a plus accès. Demande un nouveau code au responsable stock."); BK.del("cache"); await sb.auth.signOut(); return false; }
      if (data !== role) { role = data; BK.set("role", data); location.reload(); return false; }
    } catch (e) {}
    return true;
  }
  async function resync() { if (syncing || !navigator.onLine) return; syncing = true; try { if (await checkAccess()) await fullSync(); } catch (e) { console.warn("Synchronisation impossible", e); } syncing = false; }
  window.addEventListener("online", resync);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resync(); });

  function split(path) { const i = path.indexOf("/"); return [path.slice(0, i), path.slice(i + 1)]; }
  const db = Object.freeze({
    doc(path) {
      const [c, id] = split(path);
      return {
        id, path,
        async get() { return docSnap(c, id); },
        async set(data) {
          const { error } = await sb.from("documents").upsert({ coll: c, id, data, updated_at: new Date().toISOString() });
          if (error) throw mapErr(error); put(c, id, data);
        },
        async update(patch) {
          const { error } = await sb.rpc("doc_fusion", { p_coll: c, p_id: id, p_patch: patch });
          if (error) throw mapErr(error);
          const cur = (store.get(c) || new Map()).get(id); if (cur) put(c, id, { ...cur, ...patch });
        },
        async delete() {
          const had = (store.get(c) || new Map()).has(id);
          const { data, error } = await sb.from("documents").delete().eq("coll", c).eq("id", id).select("id");
          if (error) throw mapErr(error);
          // rien n'a été supprimé alors que le document existe : la base a refusé (saisie d'un collègue)
          if (had && Array.isArray(data) && !data.length && navigator.onLine) throw mapErr({ message: "row-level security", code: "42501" });
          put(c, id, undefined);
        },
        onSnapshot(next) {
          const k = c + "/" + id; if (!docL.has(k)) docL.set(k, new Set()); docL.get(k).add(next);
          setTimeout(() => next(docSnap(c, id)), 0);
          return () => docL.get(k).delete(next);
        }
      };
    },
    collection(c) {
      return {
        path: c,
        doc: id => db.doc(c + "/" + id),
        onSnapshot(next) {
          if (!collL.has(c)) collL.set(c, new Set()); collL.get(c).add(next);
          setTimeout(() => emitColl(c), 0);
          return () => collL.get(c).delete(next);
        }
      };
    }
  });

  const dbLocal = Object.freeze({
    doc(path) {
      const [c, id] = split(path);
      return {
        id, path,
        async get() { return docSnap(c, id); },
        async set(data) { put(c, id, JSON.parse(JSON.stringify(data))); },
        async update(patch) { const cur = (store.get(c) || new Map()).get(id); if (cur) put(c, id, { ...cur, ...JSON.parse(JSON.stringify(patch)) }); },
        async delete() { put(c, id, undefined); },
        onSnapshot(next) { const k = c + "/" + id; if (!docL.has(k)) docL.set(k, new Set()); docL.get(k).add(next); setTimeout(() => next(docSnap(c, id)), 0); return () => docL.get(k).delete(next); }
      };
    },
    collection(c) { return { path: c, doc: id => dbLocal.doc(c + "/" + id), onSnapshot(next) { if (!collL.has(c)) collL.set(c, new Set()); collL.get(c).add(next); setTimeout(() => emitColl(c), 0); return () => collL.get(c).delete(next); } }; }
  });
  const user = Object.freeze({
    isOwner: async () => role === "coordo",
    canEdit: async () => role === "coordo",
    can: async n => (n === "data.write" ? true : null),
    id: async () => uid,
    me: async () => ({ id: uid, name: "", isOwner: role === "coordo", canEdit: role === "coordo" })
  });

  const assets = Object.freeze({
    async upload(blob) {
      const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + "." + ext;
      const { error } = await sb.storage.from("photos").upload(id, blob, { contentType: blob.type || "image/jpeg", upsert: false });
      if (error) throw mapErr(error);
      const url = sb.storage.from("photos").getPublicUrl(id).data.publicUrl;
      return { id, url, sizeBytes: blob.size, contentType: blob.type };
    },
    async delete(id) { await sb.storage.from("photos").remove([id]); },
    async list() { const { data } = await sb.storage.from("photos").list(); return { assets: data || [], usage: {} }; }
  });

  const downloads = Object.freeze({
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      return { saved: true };
    }
  });

  const caps = { db: LOCAL ? dbLocal : db, user, assets: LOCAL ? null : assets, downloads };
  window.claude = Object.freeze({ use: name => ready.then(() => caps[name] || null) });

  /* ---------- Outils pour l'écran « Accès et appareils » ---------- */
  function inviteLink(code) {
    const m = /^https:\/\/([a-z0-9-]+)\.supabase\.co$/i.exec(sbUrl);
    const e = (LS.get("bases", []) || []).find(x => refOf(x.u) === base), n = e && e.n ? "&n=" + encodeURIComponent(e.n) : "";
    return location.origin + location.pathname + "?b=" + encodeURIComponent(m ? m[1] : sbUrl) + "&k=" + encodeURIComponent(sbKey) + (code ? "&code=" + encodeURIComponent(code) : "") + n;
  }
  function qrSvg(text) {
    if (typeof qrcode !== "function") return "";
    const q = qrcode(0, "M"); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
  }
  window.SKB = Object.freeze({
    get role() { return role; },
    get url() { return LOCAL ? "cet appareil (sans compte)" : sbUrl; },
    get local() { return LOCAL; },
    goOnline() { screenSetup(); },
    async newCode(r) { if (LOCAL) throw { code: "local", message: "Passe en ligne pour inviter l'équipe." }; const { data, error } = await sb.rpc("creer_code", { p_role: r }); if (error) throw mapErr(error); return data; },
    async disableCodes(r) { const { error } = await sb.rpc("desactiver_codes", { p_role: r }); if (error) throw mapErr(error); },
    async removeTeam() { const { error } = await sb.rpc("retirer_equipe"); if (error) throw mapErr(error); },
    async removeGest() { const { error } = await sb.rpc("retirer_gestion_par_code"); if (error) throw mapErr(error); },
    async relaisAuth() { if (LOCAL || !sb) return null; try { const { data } = await sb.auth.getSession(); const t = data && data.session && data.session.access_token; return t ? { apikey: sbKey, authorization: "Bearer " + t } : null; } catch (e) { return null; } },
    async email() { if (LOCAL || !sb) return ""; try { const { data } = await sb.auth.getUser(); return (data && data.user && data.user.email) || ""; } catch (e) { return ""; } },
    inviteLink, qrSvg, logout,
    installLink() { if (LOCAL || !sbUrl) return ""; const c = BK.get("code", ""); return inviteLink(c || undefined).replace(location.origin, ""); },
    bases, switchBase, addLink, setName,
    accueil() { const v = BK.get("accueil", 0); if (v) BK.del("accueil"); return !!v; },
    forget(r) { if (r === base) logout(); else forgetLocal(r); }
  });

  /* ---------- Démarrage ---------- */
  const hCx = /^#connecter-(erreur-[a-z]+|[a-f0-9]{64})$/.exec(location.hash);
  if (hCx && window.supabase) {
    if (hCx[1].startsWith("erreur-")) { history.replaceState(null, "", location.pathname); const m = OA_ERR[hCx[1].slice(7)] || "La connexion à Supabase n'a pas abouti. Réessaie, ou installe à la main."; if (LOCAL || !sbUrl) { screenSetup("", m); if (!LOCAL) return; } }
    else { screenConnect(hCx[1]); if (!LOCAL) return; }
  }
  if (LOCAL) { role = "coordo"; uid = "local"; synced = true; try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {} resolveReady(true); return; }
  if (!sbUrl || !sbKey || !window.supabase) { screenSetup(!window.supabase ? "La bibliothèque Supabase n'a pas pu se charger : vérifie la connexion internet." : ""); return; }
  try { sb = window.supabase.createClient(sbUrl, sbKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } }); }
  catch (e) { screenSetup("Adresse ou clé invalide."); return; }
  sb.auth.getSession().then(({ data }) => { if (data.session) enter(); else { const m = BK.get("msg", ""); BK.del("msg"); screenLogin(m); } });
  sb.auth.onAuthStateChange(ev => { if (ev === "SIGNED_OUT" && role) { BK.del("role"); location.reload(); } });
})();
