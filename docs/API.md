# API — FEVES

Toutes les routes sont préfixées par `/api`. Le serveur tourne sur le port **5000**.

**Authentification** : basée sur les sessions (cookie `connect.sid`). Les routes marquées `Auth` exigent d'être connecté. Les routes marquées `Admin` exigent le rôle ADMIN.

**Format des réponses** : JSON. En cas d'erreur, la réponse contient un champ `message` et parfois `errors` (validation Zod).

---

## Auth & Compte

### `POST /api/auth/register`
Inscription d'un nouvel utilisateur.
- **Auth** : Non
- **Body** : `multipart/form-data` avec un champ `data` (JSON stringifié) + champ optionnel `photo` (image)
- **Champs data** : `email`, `password`, `firstName`, `lastName`, `role` (SENIOR|JUNIOR), `birthDate?`, `phone?`, `address?`, `city?`, `postalCode?`, `bio?`, `desiredActivity?`, `categoryIds?[]`, `validatorEmail`, `schoolName?` (JUNIOR), `referentTitle/FirstName/LastName/Email?` (JUNIOR), `trustedPersonName/Email?` (SENIOR)
- **Réponse 201** : `{ message: string, emailSent: boolean }`
- **Notes** : Crée le compte en `PENDING_VALIDATION`. Envoie un email de validation au `validatorEmail`. L'email validateur ≠ email utilisateur (anti-auto-validation). Si l'envoi de l'e-mail échoue, le compte existe quand même : réponse 201 avec `emailSent: false` (jamais 500, sinon un nouvel essai tomberait sur « adresse déjà utilisée »).

### `POST /api/auth/login`
Connexion.
- **Auth** : Non
- **Body** : `{ email: string, password: string }`
- **Réponse 200** : `{ user: User, hasPendingFeedback: boolean }`
- **Réponse 401** : Identifiants incorrects ou compte inactif

### `POST /api/auth/logout`
Déconnexion.
- **Auth** : Non
- **Réponse 200** : `{ message: string }`

### `GET /api/auth/me`
Récupère l'utilisateur connecté.
- **Auth** : Non (retourne 401 si non connecté)
- **Réponse 200** : `{ user: User }`

### `PATCH /api/auth/me`
Modifie le profil de l'utilisateur connecté.
- **Auth** : Oui
- **Body** : Champs du profil (partiels)
- **Réponse 200** : `{ user: User }`

### `PATCH /api/auth/me/password`
Change le mot de passe.
- **Auth** : Oui
- **Body** : `{ currentPassword: string, newPassword: string }`
- **Réponse 200** : `{ message: string }`

### `POST /api/auth/me/photo`
Upload ou remplace la photo de profil.
- **Auth** : Oui
- **Body** : `multipart/form-data` avec champ `photo` (JPG/PNG/WebP, max 5 Mo)
- **Réponse 200** : `{ user: User }`

### `DELETE /api/auth/me/photo`
Supprime la photo de profil.
- **Auth** : Oui
- **Réponse 200** : `{ user: User }`

### `GET /api/photos/:filename`
Sert une photo de profil de manière sécurisée.
- **Auth** : Oui
- **Params** : `filename` — nom du fichier sécurisé (36 caractères hexadécimaux/tirets + extension : `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.jpg|jpeg|png|webp`)
- **Réponse 200** : Image binaire avec `Content-Type` approprié
- **Réponse 400** : Nom de fichier invalide (regex anti path-traversal)
- **Réponse 404** : Photo non trouvée
- **Notes** : Le dossier `uploads/` n'est pas servi publiquement. Côté frontend, utiliser `getPhotoUrl()` de `client/src/lib/photo-url.ts` pour convertir les chemins `/uploads/xxx` en `/api/photos/xxx`.

### `POST /api/auth/resend-validation`
Renvoie l'email de validation pour un compte en attente.
- **Auth** : Non
- **Body** : `{ email: string }`
- **Réponse 200** : Message générique (toujours 200, même si compte non trouvé — sécurité)

### `POST /api/auth/forgot-password`
Envoie un lien « choisir un nouveau mot de passe » (valable 1 h, usage unique).
- **Auth** : Non
- **Body** : `{ email: string }`
- **Réponse 200** : Message générique, que le compte existe ou non. Seuls les comptes `ACTIVE` reçoivent un e-mail ; une nouvelle demande annule le lien précédent.
- **Réponse 400** : Email mal formé
- **Limite** : 5 demandes / 15 min / IP

### `POST /api/auth/reset-password`
Remplace le mot de passe à partir du jeton reçu par e-mail, puis ferme toutes les sessions ouvertes du compte.
- **Auth** : Non
- **Body** : `{ token: string, password: string }` (6 caractères minimum)
- **Réponse 200** : `{ message: string }`
- **Réponse 400** : Données invalides, ou `{ message, reason: "invalid" | "expired" }` (lien inconnu, déjà utilisé ou expiré)
- **Limite** : 10 tentatives / 15 min / IP

### `GET /api/validate`
Lien reçu par e-mail. Redirige vers la page `/validate?token=…` **sans rien valider** (les scanners de messagerie préchargent les liens).
- **Auth** : Non
- **Params URL** : `?token=uuid`

### `GET /api/validate/info`
Lecture seule, pour la page `/validate`.
- **Auth** : Non (le token fait office de preuve)
- **Params URL** : `?token=uuid`
- **Réponse 200** : `{ firstName, role, aidantEmail: string | null, canCreateAidant: boolean }` — `aidantEmail` seulement pour un senior
- **Réponse 404 / 410** : lien inconnu ou déjà utilisé (`reason: "invalid"`) / expiré (`reason: "expired"`)

### `POST /api/validate`
Valide l'inscription (clic humain). Pour un senior, peut créer en même temps l'espace aidant de la personne de confiance.
- **Auth** : Non
- **Body** : `{ token: string, aidant?: { firstName, lastName, password } }`
- **Réponse 200** : `{ message, aidantCreated: boolean }`
- **Erreurs** : 400 `invalid` (token manquant) / `aidant_invalid` (champs aidant) / `aidant_not_allowed` (pas un senior) ; 404 `invalid` ; 409 `aidant_exists` (adresse déjà utilisée, l'inscription reste en attente) ; 410 `expired`
- **Notes** : l'adresse du compte aidant est toujours le `validatorEmail` du senior, jamais une valeur de la requête. Activation du senior + création de l'aidant dans une seule transaction.

### `POST /api/account/deletion-request`
Demande de suppression de son compte. **Rien n'est supprimé** : la demande arrive chez les admins (onglet « Signalements », `reason: "ACCOUNT_DELETION"`, + e-mail), qui la traitent à la main.
- **Auth** : Oui (sauf ADMIN : 403)
- **Body** : `{ confirmed: true }` — la confirmation (« les ateliers non utilisés seront perdus ») est exigée côté serveur
- **Réponse 201** : `{ message }` — **200** `{ alreadyRequested: true, message }` si une demande ouverte existe déjà (pas de doublon)
- **Erreurs** : 400 confirmation absente ou différente de `true` ; 401 non connecté ; 403 admin
- **Notes** : pour un senior, le message de la demande indique son solde d'ateliers.

---

## Catégories

### `GET /api/categories`
Liste toutes les catégories d'activités.
- **Auth** : Non
- **Réponse 200** : `Category[]`

---

## Notifications

### `GET /api/notifications`
Liste les notifications de l'utilisateur connecté.
- **Auth** : Oui
- **Réponse 200** : `Notification[]`

### `GET /api/notifications/count`
Compteur de notifications non lues.
- **Auth** : Oui
- **Réponse 200** : `{ count: number }`

### `PATCH /api/notifications/:id/read`
Marque une notification comme lue.
- **Auth** : Oui (propriétaire uniquement)
- **Réponse 200** : `Notification`

### `PATCH /api/notifications/read-all`
Marque toutes les notifications comme lues.
- **Auth** : Oui
- **Réponse 200** : `{ message: string }`

---

## Favoris (Senior uniquement)

### `GET /api/favorites`
Liste les IDs des Jeunes mis en favori par le Senior connecté.
- **Auth** : Oui (Senior uniquement)
- **Réponse 200** : `string[]`

### `POST /api/favorites/:juniorId`
Ajoute un Jeune en favori.
- **Auth** : Oui (Senior uniquement)
- **Réponse 201** : `Favorite`

### `DELETE /api/favorites/:juniorId`
Retire un Jeune des favoris.
- **Auth** : Oui (Senior uniquement)
- **Réponse 200** : `{ message: string }`

---

## Matching

### `GET /api/matching/suggestions`
Liste les suggestions de Jeunes pour un Senior (ou l'inverse).
- **Auth** : Oui (Senior ou Junior — pas Admin)
- **Réponse 200** : `Array<{ user: User, commonCategories: string[], isRecommended: boolean, isFavorite: boolean }>`
- **Notes** : L'algorithme priorise la même ville, les catégories communes, et les recommandations admin.

---

## Relations

### `GET /api/relations`
Liste les relations de l'utilisateur connecté.
- **Auth** : Oui
- **Réponse 200** : `Relation[]` (avec `senior` et `junior` inclus, sans mot de passe)

### `GET /api/relations/:id`
Détail d'une relation avec ses interventions.
- **Auth** : Oui (participant ou Admin)
- **Réponse 200** : `Relation` (avec `senior`, `junior`, `interventions`)

### `POST /api/relations`
Envoie une demande de relation à un Jeune.
- **Auth** : Oui (Senior uniquement)
- **Body** : `{ juniorId: string }`
- **Réponse 201** : `Relation`

### `PATCH /api/relations/:id/accept`
Le Jeune accepte la demande → statut `PENDING_FIRST_MEETING`.
- **Auth** : Oui (Junior destinataire uniquement)
- **Réponse 200** : `Relation`

### `PATCH /api/relations/:id/reject`
Le Jeune refuse la demande → statut `CLOSED`.
- **Auth** : Oui (Junior destinataire uniquement)
- **Réponse 200** : `Relation`

### `PATCH /api/relations/:id/close`
Ferme la relation → statut `CLOSED`.
- **Auth** : Oui (participants ou Admin)
- **Réponse 200** : `Relation`

---

## Interventions (rencontres)

### `POST /api/relations/:relationId/interventions`
Crée une nouvelle rencontre.
- **Auth** : Oui
- **Body** : `{ scheduledDate: string (ISO), durationMinutes?: 60 | 30 (défaut 60), location?: string, tasks: [atelier] }` — `tasks` = exactement 1 atelier de `shared/ateliers.ts`. 30 min seulement pour la 1re rencontre offerte (une par relation). Autre durée ou autre nombre d'ateliers : 400 avec `errors.durationMinutes` / `errors.tasks`.
- **Réponse 201** : `Intervention`
- **Règles** :
  - Si relation `PENDING_FIRST_MEETING` : Admin uniquement
  - Si relation `ACTIVE` : Senior ou Admin

### `PATCH /api/interventions/:id/confirm`
Le Jeune confirme la rencontre → statut `CONFIRMED`. Il ne pourra plus l'annuler lui-même (seul l'admin le peut).
- **Auth** : Oui (Junior de la relation uniquement)
- **Réponse 200** : `Intervention`
- **Notes** : sénior (notification + e-mail) et aidants actifs (notification + e-mail) prévenus.

### `PATCH /api/interventions/:id/decline`
Le Jeune refuse une demande pas encore acceptée → statut `CANCELLED`, crédit réservé libéré.
- **Auth** : Oui (Junior de la relation uniquement)
- **Body** : `{ reason: string (3-500, obligatoire) }`
- **Réponse 200** : `Intervention` · **400** déjà acceptée ou motif manquant · **409** déjà traitée
- **Notes** : le motif est enregistré dans `InterventionCancellation` et envoyé **seulement** aux admins et aux professeurs du jeune. Sénior et aidants reçoivent « Atelier refusé » sans motif, avec un lien pour proposer une autre date.

### `PATCH /api/interventions/:id/done`
L'Admin valide que la rencontre a eu lieu → statut `COMPLETED_PENDING_FEEDBACK`.
- **Auth** : Admin
- **Réponse 200** : `Intervention`
- **Notes** : Si c'était la 1ère intervention, la relation passe à `ACTIVE` et la conversation est créée automatiquement.

### `PATCH /api/interventions/:id/cancel`
Annule la rencontre → statut `CANCELLED`, crédit réservé libéré.
- **Auth** : Oui (Senior de la relation, son aidant, ou Admin)
- **Body** : `{ reason?: string (≤ 500) }` — lu par l'admin seulement
- **Règles** : sénior / aidant → demande `PROPOSED`, ou `CONFIRMED` jusqu'à 48 h avant le début (sinon **403** `CANCEL_TOO_LATE`). Admin → toujours. Le jeune → **403** (il passe par `/decline` avant d'accepter).
- **Réponse 200** : `Intervention`
- **Notes** : qui / quand / motif dans `InterventionCancellation`. Le jeune et le foyer du sénior (sauf l'auteur) sont prévenus.

### `GET /api/interventions/pending-feedback`
Liste les interventions en attente du feedback de l'utilisateur connecté.
- **Auth** : Oui
- **Réponse 200** : `Intervention[]`

### `POST /api/interventions/:id/feedback`
Soumet le feedback d'une intervention (note 1-5 + commentaire optionnel).
- **Auth** : Oui (participant à la relation uniquement)
- **Body** : `{ rating: number (1-5), comment?: string }`
- **Réponse 200** : `Intervention`
- **Notes** : Quand les deux participants ont noté, l'intervention passe à `COMPLETED`.

---

## NPS (recommandation du service)

Voir `docs/decisions.md` (2026-10-08). Réservé aux rôles `SENIOR` et
`REFERENT_SENIOR`, après au moins une rencontre tenue, une réponse max. tous les
90 jours.

### `GET /api/nps/eligibility`
Dit si l'utilisateur connecté peut répondre maintenant (le client n'affiche la
carte « Donner mon avis » que si c'est `true`).
- **Auth** : Oui
- **Réponse 200** : `{ eligible: boolean }`

### `POST /api/nps`
Enregistre une réponse NPS.
- **Auth** : Oui
- **Body** : `{ score: number (entier 0-10), reason?: string | null (max 1000) }` — `0` est une note valide.
- **Réponse 201** : `{ id: string }`
- **Réponse 400** : `{ message: "Données invalides", errors: { score?: string[], reason?: string[] } }`
- **Réponse 403** : rôle non concerné, ou aucune rencontre tenue.
- **Réponse 409** : déjà répondu depuis moins de 90 jours (y compris deux envois simultanés).

### `GET /api/admin/nps`
Résultats pour l'onglet admin « Satisfaction ».
- **Auth** : Admin
- **Query** : `from`, `to` (optionnels, `YYYY-MM-DD`, jours en heure de Guadeloupe, `to` inclus, `from ≤ to`)
- **Réponse 200** : `NpsReport` (`shared/nps.ts`)
  ```json
  {
    "summary": { "total": 3, "promoters": 1, "passives": 1, "detractors": 1, "nps": 0 },
    "bySegment": { "SENIOR": { "...": "NpsSummary" }, "REFERENT_SENIOR": { "...": "NpsSummary" } },
    "responses": [{ "id": "", "createdAt": "ISO", "segment": "SENIOR", "score": 9,
                    "category": "PROMOTER", "reason": null, "firstName": "", "lastName": "" }]
  }
  ```
- **Notes** : `nps` vaut `null` s'il n'y a aucune réponse. Les noms sont destinés au suivi interne ; l'export CSV côté client ne les inclut pas.

### `GET /api/admin/payroll-hours`
Heures des jeunes pour la paie (onglet admin « Heures (paie) »).
- **Auth** : Admin
- **Query** : `month` (obligatoire, `YYYY-MM`, mois de Guadeloupe)
- **Réponse 200** : `PayrollReport` (`shared/paie.ts`)
  ```json
  {
    "month": "2026-11",
    "juniors": [{ "juniorId": "", "juniorName": "", "totalMinutes": 90,
                  "meetings": [{ "id": "", "scheduledDate": "ISO", "durationMinutes": 60,
                                 "tasks": ["Atelier de cuisine"], "seniorName": "" }] }],
    "notClosed": [{ "id": "", "scheduledDate": "ISO", "durationMinutes": 60,
                    "juniorName": "", "seniorName": "" }]
  }
  ```
- **Réponse 400** : `{ message: "Paramètres invalides", errors: { month: string[] } }`
- **Notes** : seules les rencontres clôturées comptent (`COMPLETED`, `COMPLETED_PENDING_FEEDBACK`). `notClosed` = rencontres du mois terminées mais encore `CONFIRMED` (non comptées), ordre chronologique. Le CSV est construit côté client.

---

## Messagerie

### `GET /api/messages/stream`
**Connexion SSE (Server-Sent Events)** pour la messagerie en temps réel.
- **Auth** : Oui
- **Réponse** : Flux d'événements SSE (connexion persistante, pas de JSON standard)
- **Événements** : `connected`, `new_message`, `message_sent`, `messages_read`, `message_deleted`
- **Notes** : Un heartbeat est envoyé toutes les 30s pour maintenir la connexion. Ne pas utiliser avec TanStack Query — géré par le hook `use-sse.ts`.

### `GET /api/messages/unread-count`
Compteur de messages non lus.
- **Auth** : Oui
- **Réponse 200** : `{ count: number }`

### `GET /api/messages/conversations`
Liste les conversations de l'utilisateur connecté.
- **Auth** : Oui
- **Réponse 200** : `Conversation[]` (avec dernier message et participants)

### `GET /api/messages/conversations/:id`
Messages d'une conversation (paginés, `:id` = `relationId`).
- **Auth** : Oui (participant uniquement)
- **Params URL** : `?limit=50&cursor=messageId`
- **Réponse 200** : `{ messages: Message[], conversationId: string }`
- **Notes** : La messagerie n'est disponible que pour les relations `ACTIVE`.

### `POST /api/messages/conversations/:id`
Envoie un message dans une conversation (`:id` = `relationId`).
- **Auth** : Oui (participant uniquement)
- **Body** : `{ content: string }` (max 2000 caractères)
- **Réponse 201** : `Message`

### `PATCH /api/messages/conversations/:id/read`
Marque les messages d'une conversation comme lus (`:id` = `relationId`).
- **Auth** : Oui (participant uniquement)
- **Réponse 200** : `{ message: string }`

---

## Notifications push (PWA)

### `GET /api/push/vapid-key`
Retourne la clé publique VAPID pour l'abonnement push côté client.
- **Auth** : Non
- **Réponse 200** : `{ publicKey: string | null }`

### `POST /api/push/subscribe`
Enregistre une souscription Web Push.
- **Auth** : Oui
- **Body** : Objet `PushSubscription` du navigateur (`endpoint`, `keys.p256dh`, `keys.auth`)
- **Réponse 201** : `{ message: string }`

---

## Admin — Utilisateurs

### `GET /api/admin/users`
Liste tous les utilisateurs.
- **Auth** : Admin
- **Réponse 200** : `User[]` (sans mot de passe)

### `PATCH /api/admin/users/:id/validate`
Valide manuellement un compte `PENDING_VALIDATION` → `ACTIVE`.
- **Auth** : Admin
- **Réponse 200** : `User`

### `PATCH /api/admin/users/:id/suspend`
Suspend un compte → `SUSPENDED`.
- **Auth** : Admin (impossible sur un Admin)
- **Réponse 200** : `User`

### `DELETE /api/admin/users/:id`
Supprime définitivement un compte.
- **Auth** : Admin (impossible sur un Admin)
- **Réponse 200** : `{ message: string }`

### `POST /api/admin/create-admin`
Crée un nouveau compte administrateur.
- **Auth** : Admin
- **Body** : `{ email, password, firstName, lastName }`
- **Réponse 201** : `User`

---

## Admin — Relations & Interventions

### `GET /api/admin/relations`
Liste toutes les relations.
- **Auth** : Admin
- **Réponse 200** : `Relation[]` (avec `senior` et `junior`)

### `GET /api/admin/relations/pending-meeting`
Liste les relations en statut `PENDING_FIRST_MEETING`.
- **Auth** : Admin
- **Réponse 200** : `Relation[]`

### `GET /api/admin/interventions`
Liste toutes les interventions avec participants.
- **Auth** : Admin
- **Réponse 200** : `Intervention[]` (avec `relation.senior` et `relation.junior`)

---

## Admin — Matching & Recommandations

### `POST /api/admin/recommendations`
Crée une recommandation de matching admin.
- **Auth** : Admin
- **Body** : `{ seniorId: string, juniorId: string, note?: string }`
- **Réponse 201** : `AdminRecommendation`

### `DELETE /api/admin/recommendations/:id`
Supprime une recommandation.
- **Auth** : Admin
- **Réponse 200** : `{ message: string }`

---

## Admin — Paiements

### `GET /api/admin/payments`
Liste tous les paiements.
- **Auth** : Admin
- **Réponse 200** : `PaymentRecord[]` (avec `user`)

### `POST /api/admin/payments`
Enregistre un paiement (et, si `credits` est fourni, crédite le senior concerné). N'écrit plus `subscriptionActive` (champ inutilisé depuis le 2026-10-13, voir `docs/decisions.md`).
- **Auth** : Admin
- **Body** : `{ userId: string, amount: number, label: string, date?: string, credits?: number }`
- **Réponse 201** : `PaymentRecord`

## Admin — Crédits

### `GET /api/admin/credits/ledger?seniorId=`
Historique complet des crédits d'un senior, avec l'auteur, la référence et la note des ajustements.
- **Auth** : Admin
- **Réponse 200** : `AdminCreditLedgerEntry[]` (`shared/credits.ts`), du plus récent au plus ancien
- **404** : `seniorId` absent, inconnu ou pas un senior

### `POST /api/admin/credits/adjustments`
Ajoute ou retire des crédits à la main (nouvelle ligne `ADJUSTMENT`, rien n'est modifié ni supprimé).
- **Auth** : Admin
- **Body** : `{ seniorId: string, amount: number (entier, -10..10, ≠ 0), afterRefund: boolean, externalReference?: string, adminNote: string (10-500) }` — `afterRefund: true` impose un retrait et une référence
- **Réponse 201** : `{ id }`
- **400** : données invalides · **404** : pas un senior · **409** : retrait supérieur aux crédits disponibles, ou référence de remboursement déjà utilisée

---

## Admin — Notifications

### `GET /api/admin/notifications`
Liste toutes les notifications de tous les utilisateurs.
- **Auth** : Admin
- **Réponse 200** : `Notification[]` (avec `user`)

---

## Admin — Messagerie (modération)

### `GET /api/admin/messages/conversations`
Liste toutes les conversations.
- **Auth** : Admin
- **Réponse 200** : `Conversation[]`

### `GET /api/admin/messages/conversations/:id`
Messages d'une conversation (inclut les messages supprimés).
- **Auth** : Admin
- **Réponse 200** : `{ messages: Message[], conversationId: string }`

### `DELETE /api/admin/messages/:messageId`
Supprime un message (soft delete — le message reste en base avec `isDeleted: true`).
- **Auth** : Admin
- **Réponse 200** : `{ message: string }`

---

## Pièces des jeunes

Fichiers envoyés **directement** dans le Drive partagé de FEVES (jamais gardés
par Lyannaj). Code : `server/documents-routes.ts`, `server/lib/junior-documents.ts`,
`server/lib/google-drive.ts`. Liste des pièces : `shared/pieces.ts` (provisoire).
Décision : `docs/decisions.md` (2026-12-03).

### `GET /api/documents`
Pièces demandées au jeune connecté et état du dernier dépôt de chacune.
L'autorisation parentale n'est demandée qu'aux mineurs.
- **Auth** : Junior
- **Réponse 200** : `MyPiecesResponse` (`shared/pieces.ts`) —
  `{ available, items: [{ type, label, hint, latest: { status, uploadedAt, rejectionReason } | null }] }`.
  `available: false` si Google Drive n'est pas configuré. Aucun identifiant ni
  lien Drive n'est renvoyé au jeune.

### `POST /api/documents`
Dépôt d'une pièce (`multipart/form-data`).
- **Auth** : Junior — limite : 20 dépôts / 15 min par compte (production)
- **Champs** : `type` (id d'une pièce de `shared/pieces.ts`), `file` (PDF, JPEG ou PNG, 10 Mo max, vérifié sur le contenu)
- **Logique** : photo ré-encodée en JPEG (métadonnées retirées, 50 Mpx max) ; dossier Drive du jeune créé au premier dépôt (file d'attente par jeune) ; fichier envoyé ; trace `JuniorDocument` en `RECEIVED` ; admins prévenus (notification + e-mail).
- **Réponse 201** : `MyPiecesResponse` à jour
- **400** : pièce non demandée, déjà vérifiée (seule la RH peut la redemander), format refusé, image illisible ou trop grande (50 Mpx), fichier trop lourd ou absent
- **503** : Drive non configuré, ou Google en erreur (rien n'est enregistré, aucune copie gardée)

### `GET /api/admin/documents`
Onglet admin « Pièces ».
- **Auth** : Admin
- **Réponse 200** : `AdminPiecesResponse` — `{ juniors: [{ userId, firstName, lastName, folderUrl, documents: [...] }], foldersToDelete: [{ id, folderName, folderUrl, createdAt }] }`. Documents du plus récent au plus ancien. Pas d'identifiant de fichier Drive.

### `GET /api/admin/documents/count`
Badge de l'onglet : dernier dépôt de chaque pièce encore `RECEIVED` + dossiers de comptes supprimés à effacer.
- **Auth** : Admin
- **Réponse 200** : `{ count: number }`

### `POST /api/admin/documents/:id/review`
- **Auth** : Admin
- **Body** : `{ "status": "VERIFIED" }` ou `{ "status": "REJECTED", "reason": "3 à 500 caractères" }` (le jeune lit le motif ; bornes `PIECE_REJECTION_MIN/MAX`)
- **Réponse 200** : `{ ok: true }` — **404** : pièce inconnue — **409** : le jeune a déposé une version plus récente de cette pièce (seul le dernier dépôt se tranche)
- **Effet** : `REJECTED` prévient le jeune (notification + e-mail avec le motif, lien `/mon-espace?tab=pieces`).

### `DELETE /api/admin/document-folders/:id`
La RH a effacé du Drive le dossier d'un compte supprimé : retire la ligne.
Lyannaj ne supprime rien dans Drive.
- **Auth** : Admin
- **Réponse 204** — **404** : dossier inconnu ou encore lié à un compte

## Signalements

### `POST /api/reports`
Crée un signalement depuis l'onglet "Aide" (Senior ou Junior).
- **Auth** : Oui
- **Body** :
  ```json
  {
    "reason": "PERSON" | "QUESTION" | "OTHER",
    "relationId": "string (optionnel, si reason=PERSON)",
    "message": "string (optionnel, max 2000 chars)"
  }
  ```
- **Logique** : Si `reason=PERSON` et `relationId` fourni, le `targetId` est déduit automatiquement (l'autre participant de la relation).
- **Réponse 201** : `Report`

### `GET /api/admin/reports`
Liste tous les signalements avec le reporter et la personne signalée.
- **Auth** : Admin
- **Réponse 200** : `(Report & { reporter: User; target: User | null })[]` — ordonnés du plus récent au plus ancien, OPEN en premier.

### `GET /api/admin/reports/count`
Nombre de signalements ouverts (pour le badge dans l'onglet admin).
- **Auth** : Admin
- **Réponse 200** : `{ count: number }`

### `PATCH /api/admin/reports/:id/handle`
Marque un signalement comme traité (`status: "HANDLED"`). Enregistre le commentaire de l'admin et la date de traitement.
- **Auth** : Admin
- **Body** : `{ "handledNote": "string (obligatoire, min 5 chars)" }`
- **Réponse 200** : `Report` (avec `handledNote`, `handledAt`, `status: "HANDLED"`)
- **Réponse 400** : si `handledNote` absent ou vide

**Statuts Report** : `OPEN` (défaut) | `HANDLED`  
**Raisons** : `PERSON` (problème avec une personne) | `QUESTION` (question sur l'app) | `OTHER` (autre)

> **Email automatique** : dès qu'un signalement est soumis, un email est envoyé à **tous les admins actifs** (template `getNewReportEmailHtml` dans `server/lib/email-templates.ts`). L'email contient le nom du déclarant, le type de problème, le message libre, et un lien direct vers le panneau admin.
