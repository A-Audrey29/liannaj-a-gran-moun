/**
 * Google Drive : dépôt des pièces des jeunes dans le Drive partagé de FEVES.
 *
 * Appels HTTP directs (comme Mollie et Brevo), pas de SDK : quatre appels
 * suffisent (jeton, créer un dossier, envoyer un fichier, vérifier l'accès).
 *
 * Accès : compte Workspace dédié (lyannaj@feves971.fr), membre « Contributeur »
 * de ce seul Drive partagé, via une application OAuth « interne » au
 * Workspace. Le serveur garde un jeton de renouvellement (refresh token) et en
 * tire des jetons d'accès d'une heure. Pourquoi ce montage et pas un compte de
 * service : docs/decisions.md. Mise en place : docs/GOOGLE-DRIVE-SETUP.md.
 *
 * Volontairement absent : lire, télécharger, lister ou mettre à la corbeille
 * une pièce. Lyannaj dépose et lit seulement l'état de ses propres dossiers
 * (existe ? à la corbeille ?), jamais un fichier (et le rôle « Contributeur »
 * ne permet pas la corbeille). Ne pas ajouter ces fonctions sans revoir la
 * décision.
 */
import { env } from "../env";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_URL = "https://www.googleapis.com/drive/v3";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const TIMEOUT_MS = 20_000;
/** Marge avant l'expiration d'un jeton d'accès : on le renouvelle un peu avant. */
const TOKEN_MARGIN_MS = 60_000;
// Identifiants Drive : lettres, chiffres, - et _. Vérifiés avant de construire
// une URL avec, pour qu'une valeur inattendue ne puisse pas changer le chemin.
const DRIVE_ID = /^[A-Za-z0-9_-]+$/;

/** Erreur Google Drive. `authRevoked` : le jeton de renouvellement ne marche plus. */
export class DriveError extends Error {
  constructor(message: string, readonly authRevoked = false) {
    super(message);
    this.name = "DriveError";
  }
}

export function isDriveConfigured(): boolean {
  return !!(
    env.GOOGLE_DRIVE_CLIENT_ID &&
    env.GOOGLE_DRIVE_CLIENT_SECRET &&
    env.GOOGLE_DRIVE_REFRESH_TOKEN &&
    env.GOOGLE_DRIVE_ROOT_FOLDER_ID
  );
}

/** Lien d'ouverture d'un dossier dans Drive (pour la RH, jamais pour le jeune). */
export function driveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

let cachedToken: { value: string; expiresAt: number } | null = null;
/** Demande de jeton en cours : des dépôts simultanés attendent la même. */
let pendingToken: Promise<string> | null = null;

/** Pour les tests : oublie le jeton d'accès en mémoire. */
export function resetDriveTokenCache(): void {
  cachedToken = null;
  pendingToken = null;
}

async function failure(res: Response, action: string): Promise<DriveError> {
  // Les erreurs Google sont du JSON { error: ... } ; elles ne contiennent
  // jamais le jeton ni le secret.
  const text = await res.text().catch(() => "");
  return new DriveError(`Google Drive ${action} : HTTP ${res.status} ${text.slice(0, 300)}`);
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - TOKEN_MARGIN_MS) return cachedToken.value;
  pendingToken ??= requestAccessToken().finally(() => {
    pendingToken = null;
  });
  return pendingToken;
}

async function requestAccessToken(): Promise<string> {
  if (!isDriveConfigured()) throw new DriveError("Google Drive non configuré");

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_DRIVE_CLIENT_ID!,
      client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET!,
      refresh_token: env.GOOGLE_DRIVE_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // invalid_grant : jeton révoqué, inutilisé 6 mois, ou compte bloqué.
    // Seule correction : en générer un nouveau (docs/GOOGLE-DRIVE-SETUP.md).
    const revoked = text.includes("invalid_grant");
    throw new DriveError(`Google OAuth : HTTP ${res.status} ${text.slice(0, 200)}`, revoked);
  }
  const body = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== "string" || typeof body.expires_in !== "number") {
    throw new DriveError("Google OAuth : réponse inattendue");
  }
  cachedToken = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return cachedToken.value;
}

/**
 * Appel authentifié. Un 401 (jeton d'accès expiré plus tôt que prévu) vide le
 * cache et rejoue une seule fois.
 */
async function driveFetch(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAccessToken();
    const res = await fetch(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status !== 401 || attempt === 1) return res;
    cachedToken = null;
  }
  throw new DriveError("unreachable");
}

function rootFolderId(): string {
  const id = env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  if (!id || !DRIVE_ID.test(id)) throw new DriveError("GOOGLE_DRIVE_ROOT_FOLDER_ID invalide");
  return id;
}

function readId(body: unknown, action: string): string {
  const id = (body as { id?: unknown } | null)?.id;
  if (typeof id !== "string" || !DRIVE_ID.test(id)) throw new DriveError(`Google Drive ${action} : identifiant manquant`);
  return id;
}

/** Crée un dossier dans le Drive des pièces et renvoie son identifiant. */
export async function createDriveFolder(name: string): Promise<string> {
  const res = await driveFetch(`${API_URL}/files?supportsAllDrives=true&fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [rootFolderId()] }),
  });
  if (!res.ok) throw await failure(res, "création de dossier");
  return readId(await res.json(), "création de dossier");
}

/**
 * Envoie un fichier dans un dossier et renvoie son identifiant.
 *
 * Envoi « avec reprise » (resumable) en deux requêtes, même pour un petit
 * fichier : Google réserve l'envoi en une requête (multipart) aux fichiers de
 * 5 Mo au plus, et les pièces vont jusqu'à 10 Mo.
 */
export async function uploadDriveFile(params: {
  folderId: string;
  name: string;
  mimeType: string;
  data: Buffer;
}): Promise<string> {
  if (!DRIVE_ID.test(params.folderId)) throw new DriveError("identifiant de dossier invalide");

  const start = await driveFetch(`${UPLOAD_URL}/files?uploadType=resumable&supportsAllDrives=true&fields=id`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": params.mimeType,
      "X-Upload-Content-Length": String(params.data.length),
    },
    body: JSON.stringify({ name: params.name, parents: [params.folderId] }),
  });
  if (!start.ok) throw await failure(start, "début d'envoi");
  const sessionUrl = start.headers.get("location");
  // L'adresse d'envoi vient de Google : on vérifie quand même qu'elle reste
  // chez Google avant d'y envoyer une pièce d'identité.
  if (!sessionUrl || !sessionUrl.startsWith(`${UPLOAD_URL}/`)) {
    throw new DriveError("Google Drive début d'envoi : adresse d'envoi inattendue");
  }

  // L'adresse d'envoi porte sa propre autorisation (pas de jeton à renvoyer).
  const res = await fetch(sessionUrl, {
    method: "PUT",
    headers: { "Content-Type": params.mimeType },
    body: new Uint8Array(params.data),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw await failure(res, "envoi du fichier");
  return readId(await res.json(), "envoi du fichier");
}

/**
 * Le dossier d'un jeune peut-il encore recevoir des fichiers ? false s'il a
 * été effacé, déplacé hors de portée ou mis à la corbeille (par la RH, par
 * erreur) : un dépôt y partirait dans le vide. Lit l'état du dossier, jamais
 * son contenu.
 */
export async function driveFolderUsable(folderId: string): Promise<boolean> {
  if (!DRIVE_ID.test(folderId)) return false;
  const res = await driveFetch(
    `${API_URL}/files/${folderId}?supportsAllDrives=true&fields=id,trashed,capabilities/canAddChildren`,
    { method: "GET" }
  );
  if (res.status === 404) return false;
  if (!res.ok) throw await failure(res, "état du dossier");
  const body = (await res.json()) as { trashed?: unknown; capabilities?: { canAddChildren?: unknown } };
  return body.trashed !== true && body.capabilities?.canAddChildren === true;
}

/**
 * Vérifie que le jeton marche et que le compte peut encore déposer dans le
 * Drive des pièces. Utilisé chaque jour par la tâche de surveillance, ce qui
 * garde aussi le jeton « utilisé » (Google le révoque après 6 mois sans usage).
 */
export async function checkDriveAccess(): Promise<void> {
  const res = await driveFetch(
    `${API_URL}/files/${rootFolderId()}?supportsAllDrives=true&fields=id,capabilities/canAddChildren`,
    { method: "GET" }
  );
  if (!res.ok) throw await failure(res, "vérification d'accès");
  const body = (await res.json()) as { capabilities?: { canAddChildren?: unknown } };
  if (body.capabilities?.canAddChildren !== true) {
    throw new DriveError("Google Drive : le compte n'a plus le droit d'ajouter des fichiers dans le Drive des pièces");
  }
}
