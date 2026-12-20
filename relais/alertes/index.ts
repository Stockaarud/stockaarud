// Relais d'alertes Stockaarud.
// L'appli d'un CAARUD lui envoie des chiffres (produit en rupture, jours de stock restants) ;
// il en fait un e-mail et le confie à Brevo. Il n'écrit qu'aux adresses qui ont confirmé leur inscription.
import { createClient } from "jsr:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const sb = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
const BREVO_KEY = Deno.env.get("BREVO_KEY") ?? "";
const FROM = Deno.env.get("BREVO_FROM") ?? "";
const SELF = SB_URL + "/functions/v1/alertes";
const APP = "https://stockaarud.github.io/stockaarud/";
const PAGE = "https://stockaarud.github.io/alertes.html";

const MAX_PAR_ADRESSE_JOUR = 20;   // alertes par adresse et par jour
const MAX_TOTAL_JOUR = 270;        // sous le plafond gratuit de Brevo (300 par jour)
const MAX_CONFIRMATIONS_JOUR = 60; // mails de confirmation par jour, toutes adresses confondues
const DELAI_CONFIRMATION_H = 6;    // pas plus d'un mail de confirmation par adresse toutes les 6 h
const MAX_PAR_BASE_JOUR = 80;      // alertes par CAARUD et par jour : un abus ne bloque pas les autres CAARUD
const MAX_CONF_PAR_BASE_JOUR = 15; // mails de confirmation par CAARUD et par jour
const MAX_CONF_BASE_NEUVE = 5;     // ... et pendant les 7 premiers jours d'une base que le relais ne connaissait pas
const MAX_BASES_NOUVELLES_JOUR = 3; // bases inconnues admises par jour (installations à la main)
const GARDE_ENVOIS_J = 40;         // le journal des envois est effacé au-delà

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info, x-stk-base",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
// texte libre venu de l'appli : court, sur une ligne, sans adresse web (le relais ne doit pas servir à envoyer des liens)
const propre = (s: unknown, n = 80) =>
  String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/(https?:\/\/|www\.)\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, n);
const cleOk = (s: unknown, n = 60) => String(s ?? "").replace(/[^a-zA-Z0-9_.:-]/g, "").slice(0, n);
const mailOk = (s: unknown) => {
  const e = String(s ?? "").trim().toLowerCase();
  return e.length <= 120 && /^[^@\s<>"',;]+@[^@\s<>"',;]+\.[a-z]{2,}$/.test(e) ? e : "";
};
const mails = (l: unknown) => [...new Set((Array.isArray(l) ? l : []).map(mailOk).filter(Boolean))].slice(0, 5);
const jour = (t: unknown) => {
  const d = new Date(Number(t) || Date.now());
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" });
};
const depuis = (h: number) => new Date(Date.now() - h * 3600e3).toISOString();
const token = () => crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "").slice(0, 8);

// Qui parle ? L'appli joint la session de la personne connectée à sa base Stockaarud.
// Le relais demande à cette base quel est son rôle : sans session valable d'un membre, rien ne part.
const ROLE_CACHE = new Map<string, { role: string; at: number }>();
async function appelant(req: Request, b: any): Promise<{ ref: string; role: string } | null> {
  const ref = cleOk(b?.ref, 40), key = req.headers.get("apikey") ?? "", auth = req.headers.get("authorization") ?? "";
  if (!/^[a-z0-9]{20}$/.test(ref) || !key || !/^Bearer [A-Za-z0-9._-]{20,}$/.test(auth)) return null;
  const ck = ref + "|" + auth.slice(-40), c = ROLE_CACHE.get(ck);
  if (c && Date.now() - c.at < 5 * 60e3) return { ref, role: c.role };
  try {
    const r = await fetch(`https://${ref}.supabase.co/rest/v1/rpc/mon_role`, {
      method: "POST", headers: { apikey: key, authorization: auth, "content-type": "application/json" }, body: "{}",
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const role = await r.json();
    if (role !== "coordo" && role !== "equipe") return null;
    if (!(await baseConnue(ref, role))) return null;
    if (ROLE_CACHE.size > 500) ROLE_CACHE.clear();
    ROLE_CACHE.set(ck, { role, at: Date.now() });
    return { ref, role };
  } catch (_) { return null; }
}
// Une base est reconnue si le bouton « Connecter Supabase » l'a créée ou si elle a déjà des abonnés.
// Les autres (installations à la main) sont admises au compte-gouttes, et seulement à la demande d'un responsable stock :
// n'importe quel projet Supabase ne peut pas se faire passer pour un CAARUD et épuiser les envois de tous.
async function baseConnue(ref: string, role: string) {
  const { data } = await sb.from("bases_connues").select("ref").eq("ref", ref).maybeSingle();
  if (data) return true;
  if (role !== "coordo") return false;
  if ((await compte("bases_connues", (q) => q.eq("source", "auto").gt("cree_at", depuis(24)))) >= MAX_BASES_NOUVELLES_JOUR) return false;
  const { error } = await sb.from("bases_connues").insert({ ref, source: "auto" });
  return !error;
}
async function baseNeuve(ref: string) {
  const { data } = await sb.from("bases_connues").select("source, cree_at").eq("ref", ref).maybeSingle();
  return !data || (data.source === "auto" && data.cree_at > depuis(24 * 7));
}
// Les adresses de ce CAARUD : celles qu'il a inscrites lui-même, confirmées ou non.
async function rattachees(ref: string, dest: string[]) {
  if (!dest.length) return [] as { email: string; confirme_at: string | null }[];
  const { data } = await sb.from("abonnes_bases").select("email, confirme_at").eq("ref", ref).in("email", dest);
  return (data ?? []) as { email: string; confirme_at: string | null }[];
}
// Ménage : le journal des envois et les installations terminées ne sont pas gardés.
async function menage() {
  await sb.from("envois").delete().lt("at", depuis(24 * GARDE_ENVOIS_J));
  await sb.from("connexions").delete().lt("cree_at", new Date(Date.now() - 30 * 60000).toISOString());
}

async function compte(table: string, f: (q: any) => any) {
  const { count } = await f(sb.from(table).select("*", { count: "exact", head: true }));
  return count ?? 0;
}

function gabarit(titre: string, corps: string, pied: string) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f3f1ea;font-family:Arial,Helvetica,sans-serif;color:#14201d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f1ea"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #d9d5c8">
<tr><td style="background:#1f4d3a;padding:14px 20px;font-size:20px;font-weight:bold;color:#ffffff;border-bottom:4px solid #f2b705">STOCK<span style="color:#f2b705">AARUD</span></td></tr>
<tr><td style="padding:22px 20px 8px"><h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${titre}</h1>${corps}
<p style="margin:22px 0 14px"><a href="${APP}" style="background:#1f4d3a;color:#ffffff;text-decoration:none;font-weight:bold;padding:11px 18px;display:inline-block">Ouvrir Stockaarud</a></p></td></tr>
<tr><td style="padding:12px 20px 18px;border-top:1px solid #e6e2d6;font-size:12px;line-height:1.5;color:#5a5a50">${pied}</td></tr>
</table></td></tr></table></body></html>`;
}
const liste = (items: string[]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:1.4">${items.join("")}</table>`;
const ligne = (nom: string, val: string, coul: string) =>
  `<tr><td style="padding:7px 0;border-bottom:1px solid #eeeae0"><span style="display:inline-block;width:10px;height:10px;background:${coul};margin-right:8px"></span>${esc(nom)}</td><td align="right" style="padding:7px 0;border-bottom:1px solid #eeeae0;white-space:nowrap;font-weight:bold">${esc(val)}</td></tr>`;
const p = (t: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${t}</p>`;
const jours = (n: unknown) => {
  const v = Math.max(0, Math.round(Number(n) || 0));
  return v >= 120 ? "120 j et plus" : v + " j";
};

async function brevo(to: string, sujet: string, html: string, texte: string) {
  if (!BREVO_KEY || !FROM) throw new Error("relais non configuré");
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": BREVO_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: { name: "Stockaarud", email: FROM }, to: [{ email: to }], subject: sujet, htmlContent: html, textContent: texte }),
  });
  if (!r.ok) throw new Error("brevo " + r.status + " " + (await r.text()).slice(0, 200));
}

// Inscription : crée l'adresse si besoin et lui envoie le lien de confirmation.
async function abonner(email: string, caarud: string, ref: string) {
  await sb.from("abonnes_bases").upsert({ email, ref }, { onConflict: "email,ref", ignoreDuplicates: true });
  const { data: lien0 } = await sb.from("abonnes_bases").select("confirme_at").eq("email", email).eq("ref", ref).maybeSingle();
  if (lien0 && lien0.confirme_at) return "confirme";
  const { data: a } = await sb.from("abonnes").select("*").eq("email", email).maybeSingle();
  // un seul mail de confirmation par adresse et par CAARUD toutes les 6 h
  if ((await compte("envois", (q) => q.eq("type", "confirmation").like("cle", "conf|" + ref + "|" + email + "|%").gt("at", depuis(DELAI_CONFIRMATION_H)))) > 0) return "attente";
  if ((await compte("envois", (q) => q.eq("type", "confirmation").eq("email", email).gt("at", depuis(24)))) >= 3) return "plus_tard";
  if ((await compte("envois", (q) => q.eq("type", "confirmation").gt("at", depuis(24)))) >= MAX_CONFIRMATIONS_JOUR) return "plus_tard";
  const maxBase = (await baseNeuve(ref)) ? MAX_CONF_BASE_NEUVE : MAX_CONF_PAR_BASE_JOUR;
  if ((await compte("envois", (q) => q.eq("type", "confirmation").like("cle", "conf|" + ref + "|%").gt("at", depuis(24)))) >= maxBase) return "plus_tard";
  const tk = a ? a.token : token();
  if (a) await sb.from("abonnes").update({ demande_at: new Date().toISOString() }).eq("email", email);
  else await sb.from("abonnes").insert({ email, token: tk });
  const lien = PAGE + "?confirmer=" + tk + "&b=" + ref;
  const html = gabarit(
    "Confirme ton adresse",
    p(`Cette adresse a été inscrite aux alertes de stock de <b>${esc(caarud || "ton CAARUD")}</b> dans Stockaarud.`) +
      p(`Pour les recevoir, confirme que c'est bien toi :`) +
      `<p style="margin:0 0 14px"><a href="${lien}" style="background:#f2b705;color:#14201d;text-decoration:none;font-weight:bold;padding:11px 18px;display:inline-block">Oui, je veux recevoir les alertes</a></p>` +
      p(`Si tu n'as rien demandé, ignore ce message : tu ne recevras rien d'autre.`),
    "Stockaarud, gestion du stock de matériel de réduction des risques. Aucune donnée sur les personnes accueillies.",
  );
  try {
    await brevo(email, "Stockaarud : confirme ton adresse pour les alertes de stock", html,
      `Cette adresse a été inscrite aux alertes de stock de ${caarud || "ton CAARUD"} dans Stockaarud.\nPour les recevoir, ouvre ce lien : ${lien}\nSi tu n'as rien demandé, ignore ce message.`);
  } catch (e) {
    // le mail n'est pas parti : on remet l'adresse dans son état d'avant, pour qu'un nouvel essai soit possible tout de suite
    if (a) await sb.from("abonnes").update({ demande_at: a.demande_at }).eq("email", email);
    else await sb.from("abonnes").delete().eq("email", email);
    throw e;
  }
  await sb.from("envois").insert({ cle: "conf|" + ref + "|" + email + "|" + Date.now(), email, type: "confirmation" });
  return "attente";
}

// ---------- Réveil quotidien des bases ----------
// Supabase met en pause un projet gratuit resté 7 jours sans activité. Chaque matin, une tâche GitHub appelle
// l'action « reveil » : le relais fait une lecture minuscule dans chaque base connue (avec sa clé PUBLIQUE).
// Une base qui ne répond plus 3 jours de suite : ses adresses d'alerte confirmées reçoivent un mail, une fois par semaine.
const REVEIL_ECART_H = 6;   // une tournée toutes les 6 h au plus, même si quelqu'un appelle l'action en boucle
const REVEIL_MAX = 300;     // bases par tournée
// Seule une clé publique est acceptée : « sb_publishable_… », ou un ancien jeton anon (rôle « anon » dans le jeton).
function clePublique(k: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(k)) return k;
  const m = /^eyJ[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/.exec(k);
  if (!m || k.length > 600) return "";
  try {
    const pl = JSON.parse(atob(m[1].replace(/-/g, "+").replace(/_/g, "/")));
    return pl?.role === "anon" ? k : "";
  } catch (_) { return ""; }
}
async function pingBase(ref: string, cle: string) {
  for (const fn of ["ping", "mon_role"]) {
    try {
      const r = await fetch(`https://${ref}.supabase.co/rest/v1/rpc/${fn}`, {
        method: "POST", headers: { apikey: cle, authorization: "Bearer " + cle, "content-type": "application/json" }, body: "{}",
        signal: AbortSignal.timeout(15000),
      });
      await r.body?.cancel();
      if (r.ok) return true;
      if (r.status !== 404) return false; // 404 : base installée avant la fonction ping, on essaie mon_role
    } catch (_) { return false; }
  }
  return false;
}
async function reveil() {
  const { data: der } = await sb.from("bases_connues").select("reveil_at").not("reveil_at", "is", null).order("reveil_at", { ascending: false }).limit(1).maybeSingle();
  if (der?.reveil_at && der.reveil_at > depuis(REVEIL_ECART_H)) return json({ ok: true, deja: true });
  const { data: L } = await sb.from("bases_connues").select("ref, cle_pub, echecs").not("cle_pub", "is", null).limit(REVEIL_MAX);
  const res = { bases: 0, repondent: 0, ko: 0, prevenus: 0 };
  const now = new Date().toISOString();
  const tous = (L ?? []) as { ref: string; cle_pub: string; echecs: number }[];
  for (let i = 0; i < tous.length; i += 10) {
    await Promise.all(tous.slice(i, i + 10).map(async (b) => {
      res.bases++;
      const ok = await pingBase(b.ref, b.cle_pub);
      const echecs = ok ? 0 : (b.echecs || 0) + 1;
      await sb.from("bases_connues").update({ reveil_at: now, reveil_ok: ok, echecs }).eq("ref", b.ref);
      if (ok) { res.repondent++; return; }
      res.ko++;
      if (echecs >= 3 && (await prevenirPause(b.ref))) res.prevenus++;
    }));
  }
  await menage();
  return json({ ok: true, ...res });
}
async function prevenirPause(ref: string) {
  const sem = Math.floor(Date.now() / (7 * 864e5));
  const { data: dest } = await sb.from("abonnes_bases").select("email").eq("ref", ref).not("confirme_at", "is", null).limit(5);
  let n = 0;
  for (const d of dest ?? []) {
    const { data: a } = await sb.from("abonnes").select("email, token").eq("email", d.email).maybeSingle();
    if (!a) continue;
    const { error } = await sb.from("envois").insert({ cle: [ref, "pause", sem, a.email].join("|"), email: a.email, type: "pause" });
    if (error) continue; // déjà prévenu cette semaine
    const corps = p(`Depuis 3 jours, la base de données de ton CAARUD ne répond plus. Le plus souvent, c'est Supabase qui l'a mise en pause.`) +
      p(`<b>Pour la relancer :</b> connecte-toi sur supabase.com avec le compte qui a créé la base, ouvre le projet (identifiant <b>${esc(ref)}</b>) et clique sur « Resume project ». Aucune donnée n'est perdue.`) +
      p(`Tant qu'elle est en pause, l'équipe ne peut plus enregistrer de sorties en ligne.`);
    const pied = `Tu reçois ce message parce que cette adresse est inscrite aux alertes de stock de ce CAARUD dans Stockaarud. <a href="${PAGE}?stop=${a.token}" style="color:#5a5a50">Ne plus rien recevoir</a>.`;
    try {
      await brevo(a.email, "Stockaarud : ta base de données est en pause", gabarit("Ta base Stockaarud ne répond plus", corps, pied),
        `Depuis 3 jours, la base Stockaarud de ton CAARUD ne répond plus (projet ${ref}). Connecte-toi sur supabase.com, ouvre le projet et clique sur « Resume project ». Aucune donnée n'est perdue.\n\nNe plus rien recevoir : ${PAGE}?stop=${a.token}`);
      n++;
    } catch (e) {
      await sb.from("envois").delete().eq("cle", [ref, "pause", sem, a.email].join("|"));
      console.error(String(e));
    }
  }
  return n > 0;
}

type Mail = { sujet: string; titre: string; corps: string; texte: string };
function composer(type: string, caarud: string, data: any): Mail | null {
  const nom = caarud || "ton CAARUD";
  if (type === "test") {
    return { sujet: `Stockaarud : essai des alertes (${nom})`, titre: "Les alertes fonctionnent",
      corps: p(`Ceci est un essai envoyé depuis les réglages de <b>${esc(nom)}</b>. Les vraies alertes arriveront à cette adresse.`),
      texte: `Essai des alertes de ${nom}. Les vraies alertes arriveront à cette adresse.` };
  }
  if (type === "rupture") {
    const prod = propre(data?.produit), act = propre(data?.activite, 40), d = jour(data?.date);
    if (!prod) return null;
    return { sujet: `Rupture signalée : ${prod} (${nom})`, titre: `Il n'y a plus de ${esc(prod)}`,
      corps: p(`L'équipe de <b>${esc(nom)}</b> a signalé une rupture${d ? " le " + esc(d) : ""}${act ? ", pendant l'activité " + esc(act) : ""}.`) +
        p(`Ouvre l'onglet Commandes pour voir ce qui est attendu, ou enregistre la livraison si elle est arrivée.`),
      texte: `L'équipe de ${nom} a signalé qu'il n'y a plus de ${prod}${d ? " (" + d + ")" : ""}.\n${APP}` };
  }
  if (type === "avenir") {
    const L = (Array.isArray(data?.produits) ? data.produits : []).slice(0, 40).map((x: any) => ({ nom: propre(x?.nom), j: x?.jours })).filter((x: any) => x.nom);
    if (!L.length) return null;
    return { sujet: `${L.length} produit${L.length > 1 ? "s" : ""} à commander maintenant (${nom})`,
      titre: L.length > 1 ? `${L.length} produits seront épuisés avant la prochaine livraison` : `${esc(L[0].nom)} sera épuisé avant la prochaine livraison`,
      corps: p(`Au rythme actuel de <b>${esc(nom)}</b>, voici le stock qu'il reste :`) + liste(L.map((x: any) => ligne(x.nom, jours(x.j), "#c0392b"))) +
        p(`<span style="font-size:13px;color:#5a5a50">Chaque produit n'est signalé qu'une fois par semaine.</span>`),
      texte: `À commander maintenant (${nom}) :\n` + L.map((x: any) => `- ${x.nom} : ${jours(x.j)}`).join("\n") + `\n${APP}` };
  }
  if (type === "recap") {
    const lire = (l: any) => (Array.isArray(l) ? l : []).slice(0, 60).map((x: any) => ({ nom: propre(x?.nom), j: x?.jours })).filter((x: any) => x.nom);
    const U = lire(data?.urgents), W = lire(data?.aprevoir), ok = Math.max(0, Math.round(Number(data?.tranquilles) || 0));
    const R = (Array.isArray(data?.ruptures) ? data.ruptures : []).slice(0, 20).map((x: any) => propre(x)).filter(Boolean);
    const d = jour(data?.date);
    let corps = p(`L'état du stock de <b>${esc(nom)}</b>${d ? ", calculé le " + esc(d) : ""}.`);
    if (R.length) corps += p(`<b>Ruptures signalées par l'équipe :</b> ${R.map(esc).join(", ")}.`);
    // ajouts de décembre 2026 : réassorts, activités sans saisie, prochaine commande, la semaine (ignorés s'ils manquent)
    const RA = (Array.isArray(data?.reassorts) ? data.reassorts : []).slice(0, 6).map((x: any) => ({
      lieu: propre(x?.lieu, 40), depuis: propre(x?.depuis, 40),
      produits: (Array.isArray(x?.produits) ? x.produits : []).slice(0, 8).map((y: any) => propre(y)).filter(Boolean) })).filter((x: any) => x.lieu && x.produits.length);
    const MU = (Array.isArray(data?.muettes) ? data.muettes : []).slice(0, 10).map((x: any) => ({ nom: propre(x?.nom, 40), j: Math.round(Number(x?.jours) || 0) })).filter((x: any) => x.nom && x.j > 0);
    const PR = data?.prochaine ? jour(data.prochaine.date) : "";
    const SE = data?.semaine && Number(data.semaine.saisies) > 0 ? { n: Math.round(Number(data.semaine.saisies)), u: Math.round(Number(data.semaine.unites) || 0) } : null;
    const nb = (n: number) => n.toLocaleString("fr-FR");
    if (SE) corps += p(`Ces 7 derniers jours : <b>${nb(SE.u)}</b> unités sorties du stock, en ${nb(SE.n)} saisie${SE.n > 1 ? "s" : ""}.`);
    if (PR) corps += p(`<b>Prochaine commande prévue :</b> ${esc(PR)}.`);
    if (U.length) corps += `<h2 style="font-size:15px;margin:16px 0 4px;color:#c0392b">Urgent : à commander tout de suite</h2>` + liste(U.map((x: any) => ligne(x.nom, jours(x.j), "#c0392b")));
    if (W.length) corps += `<h2 style="font-size:15px;margin:16px 0 4px;color:#b9770e">À prévoir</h2>` + liste(W.map((x: any) => ligne(x.nom, jours(x.j), "#e0a100")));
    if (RA.length) corps += `<h2 style="font-size:15px;margin:16px 0 4px;color:#1f4d3a">Réassort à faire</h2>` +
      RA.map((x: any) => p(`<b>${esc(x.lieu)}</b>${x.depuis ? " (à prendre dans " + esc(x.depuis) + ")" : ""} : ${x.produits.map(esc).join(", ")}.`)).join("");
    if (MU.length) corps += `<h2 style="font-size:15px;margin:16px 0 4px;color:#b9770e">Activités sans saisie</h2>` +
      p(MU.map((x: any) => `<b>${esc(x.nom)}</b> : rien de noté depuis ${x.j} jours`).join("<br>") + `<br><span style="font-size:13px;color:#5a5a50">Oubli de saisie, ou activité en pause ? Les alertes de stock en dépendent.</span>`);
    corps += p(`<span style="display:inline-block;width:10px;height:10px;background:#2e7d4f;margin:16px 8px 0 0"></span>${ok} produit${ok > 1 ? "s" : ""} tranquille${ok > 1 ? "s" : ""}.`);
    if (!U.length && !W.length && !R.length && !RA.length) corps += p(`Rien à commander pour l'instant.`);
    return { sujet: `Météo du stock : ${U.length} urgent${U.length > 1 ? "s" : ""}, ${W.length} à prévoir (${nom})`, titre: "La météo du stock", corps,
      texte: `Météo du stock de ${nom}${d ? " (" + d + ")" : ""}\n` + (R.length ? `Ruptures signalées : ${R.join(", ")}\n` : "") +
        (U.length ? `Urgent :\n` + U.map((x: any) => `- ${x.nom} : ${jours(x.j)}`).join("\n") + "\n" : "") +
        (W.length ? `À prévoir :\n` + W.map((x: any) => `- ${x.nom} : ${jours(x.j)}`).join("\n") + "\n" : "") +
        (RA.length ? `Réassort à faire :\n` + RA.map((x: any) => `- ${x.lieu} : ${x.produits.join(", ")}`).join("\n") + "\n" : "") +
        (MU.length ? `Activités sans saisie :\n` + MU.map((x: any) => `- ${x.nom} : ${x.j} jours`).join("\n") + "\n" : "") +
        (PR ? `Prochaine commande prévue : ${PR}\n` : "") + (SE ? `Ces 7 derniers jours : ${SE.u} unités sorties, ${SE.n} saisies\n` : "") +
        `${ok} produit(s) tranquille(s).\n${APP}` };
  }
  return null;
}

async function envoyer(b: any, ref: string) {
  const type = String(b.type || ""), cle = cleOk(b.cle), caarud = propre(b.caarud, 60);
  if (!ref || !cle) return json({ erreur: "requête incomplète" }, 400);
  const liens = await rattachees(ref, mails(b.emails)), oui = liens.filter((x) => x.confirme_at).map((x) => x.email);
  const { data: conf } = await sb.from("abonnes").select("email, token").in("email", oui.length ? oui : [""]);
  const res = { envoyes: 0, deja: 0, non_confirmes: mails(b.emails).length - (conf?.length ?? 0), limites: 0 };
  await menage();
  if (!conf?.length) return json(res);
  if ((await compte("envois", (q) => q.gt("at", depuis(24)))) >= MAX_TOTAL_JOUR) return json({ ...res, limites: conf.length });
  if ((await compte("envois", (q) => q.like("cle", ref + "|%").gt("at", depuis(24)))) >= MAX_PAR_BASE_JOUR) return json({ ...res, limites: conf.length });
  for (const a of conf) {
    let data = b.data;
    const cles: string[] = [];
    if (type === "avenir") {
      // une ligne du journal par produit : un produit n'est signalé qu'une fois par semaine à chaque adresse
      const L = (Array.isArray(data?.produits) ? data.produits : []).slice(0, 40);
      const ks = L.map((x: any) => [ref, "av", cleOk(x?.id, 40), cle, a.email].join("|"));
      const { data: vus } = await sb.from("envois").select("cle").in("cle", ks.length ? ks : [""]);
      const deja = new Set((vus ?? []).map((v: any) => v.cle));
      const reste = L.filter((_: any, i: number) => !deja.has(ks[i]));
      if (!reste.length) { res.deja++; continue; }
      data = { produits: reste };
      cles.push(...ks.filter((k: string) => !deja.has(k)));
    } else cles.push([ref, type, cle, a.email].join("|"));
    const m = composer(type, caarud, data);
    if (!m) return json({ erreur: "contenu vide" }, 400);
    if ((await compte("envois", (q) => q.eq("email", a.email).gt("at", depuis(24)))) >= MAX_PAR_ADRESSE_JOUR) { res.limites++; continue; }
    // on réserve la clé avant d'envoyer : si deux téléphones signalent en même temps, un seul mail part
    const { error } = await sb.from("envois").insert(cles.map((k) => ({ cle: k, email: a.email, type })));
    if (error) { res.deja++; continue; }
    const pied = `Tu reçois ce message parce que cette adresse est inscrite aux alertes de ${esc(caarud || "ton CAARUD")} dans Stockaarud. ` +
      `Pour changer la fréquence : Réglages, Alertes par e-mail. <a href="${PAGE}?stop=${a.token}" style="color:#5a5a50">Ne plus rien recevoir</a>.`;
    try {
      await brevo(a.email, m.sujet, gabarit(m.titre, m.corps, pied), m.texte + `\n\nNe plus rien recevoir : ${PAGE}?stop=${a.token}`);
      res.envoyes++;
    } catch (e) {
      await sb.from("envois").delete().in("cle", cles);
      console.error(String(e));
      return json({ ...res, erreur: "envoi impossible" }, 502);
    }
  }
  return json(res);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const u = new URL(req.url);
  try {
    if (req.method === "GET") {
      const tk = cleOk(u.searchParams.get("confirmer"), 64);
      if (!tk) return json({ ok: true, service: "relais d'alertes Stockaarud" });
      // ancien lien de confirmation : on renvoie vers la page, où la personne confirme d'un clic
      return Response.redirect(PAGE + "?confirmer=" + tk, 302);
    }
    const b = await req.json().catch(() => ({}));
    if (b.action === "stop") {
      // « Ne plus rien recevoir » : l'adresse disparaît de toutes les tables
      const tk = cleOk(b.token, 64);
      if (tk) {
        const { data: a } = await sb.from("abonnes").select("email").eq("token", tk).maybeSingle();
        if (a) {
          await sb.from("abonnes_bases").delete().eq("email", a.email);
          await sb.from("envois").delete().eq("email", a.email);
          await sb.from("abonnes").delete().eq("email", a.email);
        }
      }
      return json({ ok: true });
    }
    if (b.action === "confirmer") {
      const tk = cleOk(b.token, 64), ref = cleOk(b.ref, 40);
      const { data: a } = tk ? await sb.from("abonnes").select("email").eq("token", tk).maybeSingle() : { data: null };
      if (!a) return json({ etat: "inconnu" });
      const now = new Date().toISOString();
      let q = sb.from("abonnes_bases").update({ confirme_at: now }).eq("email", a.email).is("confirme_at", null);
      if (/^[a-z0-9]{20}$/.test(ref)) q = q.eq("ref", ref);
      else {
        // lien d'avant le 28 novembre 2026, sans CAARUD : on confirme le plus ancien rattachement
        const { data: l } = await sb.from("abonnes_bases").select("ref").eq("email", a.email).order("cree_at", { ascending: true }).limit(1).maybeSingle();
        if (!l) return json({ etat: "inconnu" });
        q = q.eq("ref", l.ref);
      }
      await q;
      const { data: ok } = await sb.from("abonnes_bases").select("ref").eq("email", a.email).not("confirme_at", "is", null).limit(1);
      if (!ok?.length) return json({ etat: "inconnu" });
      await sb.from("abonnes").update({ confirme_at: now }).eq("email", a.email).is("confirme_at", null);
      return json({ etat: "confirme" });
    }
    if (b.action === "reveil") return await reveil();
    const qui = await appelant(req, b);
    if (!qui) return json({ erreur: "appli non reconnue : reconnecte-toi à ta base Stockaarud" }, 401);
    if (b.action === "abonner") {
      if (qui.role !== "coordo") return json({ erreur: "réservé au responsable stock" }, 403);
      const out: Record<string, string> = {};
      for (const e of mails(b.emails)) out[e] = await abonner(e, propre(b.caarud, 60), qui.ref);
      return json({ etats: out });
    }
    if (b.action === "etat") {
      const tous = mails(b.emails), liens = await rattachees(qui.ref, tous);
      const out: Record<string, string> = {};
      for (const e of tous) { const a = liens.find((x) => x.email === e); out[e] = a ? (a.confirme_at ? "confirme" : "attente") : "inconnu"; }
      return json({ etats: out });
    }
    if (b.action === "envoyer") return await envoyer(b, qui.ref);
    if (b.action === "signaler") {
      // l'appli d'un responsable stock signale sa base une fois par mois : elle sera réveillée chaque matin
      if (qui.role !== "coordo") return json({ ok: false });
      const cle = clePublique(req.headers.get("apikey") ?? "");
      if (!cle) return json({ ok: false, erreur: "clé publique attendue" }, 400);
      await sb.from("bases_connues").update({ cle_pub: cle }).eq("ref", qui.ref);
      return json({ ok: true });
    }
    return json({ erreur: "action inconnue" }, 400);
  } catch (e) {
    console.error(String(e));
    return json({ erreur: "erreur du relais" }, 500);
  }
});
