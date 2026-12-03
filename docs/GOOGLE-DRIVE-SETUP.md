# Brancher le dépôt des pièces sur le Drive de FEVES

Fiche pas à pas pour le pôle IT de FEVES (administrateur du Workspace
feves971.fr). Compter environ 45 minutes la première fois. À la fin, les
jeunes déposent leurs pièces dans Lyannaj et elles arrivent dans un Drive
partagé, un dossier par jeune.

Pourquoi ce montage (compte dédié + application interne, et pas un compte de
service) : voir `docs/decisions.md`, entrée du 2026-12-03.

**Rien à faire dans le code** : tout se règle dans Google, puis dans 4
variables Render.

---

## Ce qui sera créé

| Élément | Nom proposé | Rôle |
|---|---|---|
| Compte Workspace | `lyannaj@feves971.fr` | Le « robot » qui dépose. Personne ne s'en sert au quotidien. |
| Drive partagé | `12 — DÉPÔTS LYANNAJ` | Reçoit un dossier par jeune. |
| Projet Google Cloud | `lyannaj-depot-pieces` | Porte l'application et ses identifiants. |
| Application OAuth | `Lyannaj — dépôt des pièces`, type **Interne** | Autorise Lyannaj à agir au nom du compte. |

---

## Étape 1 — Le compte dédié

1. [admin.google.com](https://admin.google.com) → **Annuaire → Utilisateurs →
   Ajouter un utilisateur** : `lyannaj@feves971.fr`. Le Workspace gratuit pour
   les associations ne facture pas ce compte en plus.
2. Mot de passe long (générateur), rangé dans le gestionnaire de mots de passe
   de FEVES. Ne le noter nulle part ailleurs.
3. Activer la **validation en deux étapes** pour ce compte (clé de sécurité ou
   application d'authentification gardée par le pôle IT).
4. **Ne l'ajouter à aucun groupe** (ni `acces-rh@`, ni une liste « tous ») et à
   aucun autre Drive partagé. C'est ce qui limite ce que le jeton peut voir :
   seulement le Drive des dépôts.

## Étape 2 — Le Drive partagé

1. Avec votre compte (pôle IT), dans Drive : **Nouveau → Drive partagé** →
   `12 — DÉPÔTS LYANNAJ`.
2. **Gérer les membres** :
   - `lyannaj@feves971.fr` → **Contributeur** (pas « Gestionnaire de contenu » :
     un contributeur peut ajouter des fichiers mais ne peut rien mettre à la
     corbeille ; c'est voulu) ;
   - groupe `acces-rh@feves971.fr` → **Gestionnaire de contenu** (la RH range et
     efface) ;
   - vous-même → **Gestionnaire**.
3. **Paramètres du Drive partagé** (roue dentée) — tout restreindre :
   - accès limité aux membres de feves971.fr : **activé** ;
   - accès limité aux membres de ce Drive partagé : **activé** ;
   - les lecteurs et commentateurs peuvent télécharger, copier et imprimer :
     **désactivé**.
4. Ouvrir le Drive partagé et copier la fin de l'adresse dans le navigateur :
   `https://drive.google.com/drive/folders/`**`0AbCdEf…`** → c'est
   `GOOGLE_DRIVE_ROOT_FOLDER_ID`.

## Étape 3 — Le projet Google Cloud et l'API Drive

1. [console.cloud.google.com](https://console.cloud.google.com), connecté avec
   **votre** compte pôle IT (pas `lyannaj@`) → **Nouveau projet** →
   `lyannaj-depot-pieces`, organisation `feves971.fr`.
2. **API et services → Bibliothèque** → « Google Drive API » → **Activer**.

## Étape 4 — L'application OAuth « interne »

1. **API et services → Écran de consentement OAuth** (ou « Google Auth
   Platform ») → **Type d'utilisateur : Interne**. Interne = seuls les comptes
   feves971.fr peuvent l'autoriser, Google ne demande aucune vérification, et le
   jeton n'expire pas au bout de 7 jours.
2. Nom : `Lyannaj — dépôt des pièces` ; e-mail d'assistance : le vôtre.
3. **Accès aux données → Ajouter des champs d'application** :
   `https://www.googleapis.com/auth/drive`.
   (Le champ plus étroit `drive.file` ne permet pas d'écrire dans un Drive
   partagé que l'application n'a pas créé ; voir docs/decisions.md.)
4. **Clients → Créer un client** → type **Application Web**, nom
   `Lyannaj serveur`. Dans **URI de redirection autorisés**, ajouter :
   `https://developers.google.com/oauthplayground`
5. Noter l'**ID client** (finit par `.apps.googleusercontent.com`) →
   `GOOGLE_DRIVE_CLIENT_ID`, et le **code secret** → `GOOGLE_DRIVE_CLIENT_SECRET`.

## Étape 5 — Obtenir le jeton (une seule fois)

Dans une **fenêtre de navigation privée** (pour ne pas mélanger les comptes) :

1. Ouvrir [OAuth 2.0 Playground](https://developers.google.com/oauthplayground).
2. Roue dentée en haut à droite → cocher **Use your own OAuth credentials** →
   coller l'ID client et le code secret de l'étape 4.
3. À gauche, dans « Input your own scopes », coller
   `https://www.googleapis.com/auth/drive` → **Authorize APIs**.
4. Se connecter avec **`lyannaj@feves971.fr`** (pas votre compte), accepter.
5. **Exchange authorization code for tokens** → copier le **Refresh token** →
   `GOOGLE_DRIVE_REFRESH_TOKEN`.
6. Toujours dans la roue dentée, retirer vos identifiants, puis fermer la
   fenêtre privée.

> Le jeton donne accès à tout ce que voit `lyannaj@`, c'est-à-dire au seul
> Drive des dépôts (étape 1, point 4). Ne jamais le coller ailleurs que dans
> Render : le dépôt GitHub de Lyannaj est **public**.

## Étape 6 — La console d'administration

1. **Sécurité → Accès et contrôle des données → Commandes des API → Gérer
   l'accès des applications tierces** : si Drive est « Restreint » chez vous,
   ajouter l'application (par son ID client) et la passer en **Approuvée**.
   Ne pas cocher « Faire confiance aux applications internes appartenant au
   domaine » : on approuve cette application-là seulement.
2. **Sécurité → Durée de session Google Cloud** : ne concerne que les
   applications Google Cloud, pas Drive. Rien à faire, sauf si un essai à
   l'étape 8 échoue après quelques heures (alors exclure `lyannaj@` de cette
   règle).

## Étape 7 — Render

Dans le service Render de Lyannaj → **Environment** :

| Variable | Valeur |
|---|---|
| `GOOGLE_DRIVE_CLIENT_ID` | ID client (étape 4) |
| `GOOGLE_DRIVE_CLIENT_SECRET` | Code secret (étape 4) |
| `GOOGLE_DRIVE_REFRESH_TOKEN` | Refresh token (étape 5) |
| `GOOGLE_DRIVE_ROOT_FOLDER_ID` | Identifiant du Drive partagé (étape 2) |

Les quatre ensemble ou aucune : une configuration partielle empêche le
serveur de démarrer (message clair dans les journaux).

## Étape 8 — Essai réel (obligatoire avant d'annoncer la fonction)

1. Se connecter à Lyannaj avec un **compte jeune de test** → onglet **Mes
   pièces** → déposer une photo quelconque comme « Pièce d'identité ».
2. Dans le Drive `12 — DÉPÔTS LYANNAJ` : un dossier `NOM Prénom — xxxxxx`
   contient `Pièce d'identité — AAAA-MM-JJ.jpg`.
3. Les admins reçoivent un e-mail « Nouvelle pièce déposée » ; dans
   l'administration, onglet **Pièces** → « Ouvrir le dossier » ouvre bien ce
   dossier → « Vérifiée ».
4. **Redémarrer** le service Render, redéposer une pièce : elle va dans le
   **même** dossier (le jeton se renouvelle seul).
5. Trois minutes après le redémarrage, les journaux Render ne doivent montrer
   aucune ligne `[PIECES] Accès Google Drive en panne`.
6. Supprimer le compte jeune de test dans l'administration → onglet **Pièces**
   → le dossier apparaît dans « Dossiers à effacer du Drive » → l'effacer dans
   le Drive → « C'est fait ».

---

## Pannes et renouvellement du jeton

Lyannaj vérifie l'accès au Drive chaque jour, et à chaque dépôt. En cas de
panne, les admins reçoivent **une** notification et un e-mail « Dépôt des
pièces en panne » (tout de suite si le jeton est révoqué), puis « Dépôt des
pièces rétabli » quand ça remarche. Les jeunes voient « Le dépôt n'a pas
abouti. Réessayez dans quelques minutes ». Aucun fichier n'est gardé par
Lyannaj en attendant.

**Dossier d'un jeune effacé ou mis à la corbeille par erreur** : au dépôt
suivant, Lyannaj crée un nouveau dossier et prévient les admins (« Dossier de
pièces recréé »). Regarder alors dans la corbeille du Drive si l'ancien
contient des pièces à garder.

| Message | Cause probable | Correction |
|---|---|---|
| « Le jeton Google Drive ne fonctionne plus » | Jeton révoqué : accès de l'application retiré au compte `lyannaj@`, application restreinte dans la console d'administration, ou 6 mois sans usage (ne devrait pas arriver : la vérification quotidienne s'en sert) | **Renouveler le jeton** : refaire l'étape 5, remplacer `GOOGLE_DRIVE_REFRESH_TOKEN` dans Render. |
| « n'arrive plus à joindre le Drive » | `lyannaj@` retiré du Drive, ou rôle baissé en dessous de Contributeur | Remettre `lyannaj@` **Contributeur** du Drive partagé. |
| Le serveur ne démarre pas, `[ENV] … Google Drive` | Une des 4 variables manque ou est mal copiée | Corriger dans Render (l'identifiant du Drive seul, pas l'URL entière). |

**Désactiver le dépôt** (incident, fuite suspectée) : supprimer les 4
variables dans Render, et retirer l'accès de l'application dans le compte
`lyannaj@` (myaccount.google.com → Sécurité → Applications tierces). Les
jeunes voient « Le dépôt des pièces n'est pas encore ouvert ».

## Consigne pour la RH : ouvrir les pièces dans le Drive

Ouvrir chaque pièce **dans l'aperçu du Drive** (double-clic dans le
navigateur), **jamais** la télécharger pour l'ouvrir dans un logiciel installé
(Acrobat…). Les photos sont nettoyées par Lyannaj ; les PDF sont transmis tels
quels, et seul l'aperçu du Drive n'exécute pas ce qu'un PDF piégé pourrait
contenir.

## Ce que Lyannaj ne fait jamais

- garder une copie d'une pièce (le fichier ne fait que traverser le serveur) ;
- relire, télécharger ou afficher une pièce, ou lister le Drive (il lit
  seulement si ses propres dossiers existent encore) ;
- supprimer quoi que ce soit dans le Drive : la RH efface à la main (onglet
  **Pièces**, « Dossiers à effacer du Drive »).
