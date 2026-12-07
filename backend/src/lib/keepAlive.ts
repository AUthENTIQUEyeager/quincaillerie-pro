// Garde le serveur Render (offre gratuite) éveillé : Render l'endort après ~15 min sans requête
// entrante. Toutes les 5 min, le serveur s'appelle lui-même par son adresse publique, ce qui
// compte comme du trafic externe. Limite : si le serveur est déjà endormi, ce code ne tourne
// plus ; c'est le rôle du workflow GitHub `.github/workflows/keep-alive.yml` de le réveiller.
const INTERVAL_MS = 5 * 60 * 1000;

export function startKeepAlive() {
  // RENDER_EXTERNAL_URL est fourni automatiquement par Render ; KEEP_ALIVE_URL permet de le forcer.
  const base = process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL;
  if (!base || process.env.KEEP_ALIVE === "false") return; // inactif en local
  const url = `${base.replace(/\/$/, "")}/api/health`;

  const ping = async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      console.log(`[keep-alive] ${res.status} ${url}`);
    } catch (err) {
      console.warn(`[keep-alive] échec : ${(err as Error).message}`);
    }
  };

  const timer = setInterval(ping, INTERVAL_MS);
  timer.unref(); // ne bloque jamais l'arrêt du processus
  console.log(`[keep-alive] actif : ${url} toutes les 5 min`);
}
