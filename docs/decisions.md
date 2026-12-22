# Décisions techniques

Journal des choix d'architecture et de leurs raisons. Une entrée par décision,
la plus récente en haut.

## 2026-12-22 — Laisser Neon se mettre en veille, et ne jamais planter sur une tâche de fond

**Panne.** Le 2026-12-20, le site est tombé : Neon (offre gratuite) avait
épuisé son quota mensuel de calcul (100 CU-h). Au redémarrage, les rappels
lancés par `server/index.ts` appelaient `pool.connect()` hors de tout
`try/catch` : la promesse rejetée a arrêté Node (exit 1), en boucle, et
Render a suspendu le service (`stuck_crashlooping`).

**Pourquoi le quota était épuisé.** Neon facture le temps où la base est
allumée et l'éteint après 5 min sans requête. Deux choses la gardaient
éveillée en permanence, sans aucun utilisateur :
- la sonde Render `/api/health` faisait un `SELECT 1` toutes les quelques
  secondes ;
- `connect-pg-simple` purgeait les sessions expirées toutes les 15 min
  (valeur par défaut).

**Décision.**
- `/api/health` ne touche plus la base. La vérification de la base passe à
  `/api/health/db`, à appeler à la main, jamais par une sonde fréquente.
  Contrepartie assumée : si la base tombe, Render ne retire plus l'instance
  du trafic ; les pages renvoient une erreur, ce qui revient au même pour
  l'utilisateur avec une seule instance.
- Purge des sessions une fois par jour (une session expirée est déjà refusée
  à la lecture).
- Toute tâche de fond passe par `scheduleJob` (`server/lib/schedule-job.ts`),
  qui journalise l'erreur sans la propager.

**Restant.** La clôture automatique tourne toutes les heures et réveille donc
Neon environ 24 fois par jour (~5 min à chaque fois), ce qui reste bien en
dessous du quota. Ne pas raccourcir cet intervalle sans recalculer.

**Écarté.** Changer d'hébergeur de base : Neon est justement fait pour un site
peu utilisé, le problème venait de notre code. Ouvrir un second compte
gratuit : même quota, et contraire à l'esprit de l'offre.

## 2026-12-14 — 1 atelier = 1 crédit = 1 h = 1 service, partout

**Contexte.** Le code laissait une rencontre porter plusieurs services (boutons
« Prestation » cumulables, liste sans limite côté serveur), durer 30 à 60 min
(champ « durée » libre) ou n'en porter aucun. Une rencontre n'était donc pas
toujours « un atelier », ce qui compliquait le suivi et l'export de paie (la
durée d'une rencontre à 2 services était comptée pour chacun dans le récap).
Audrey : « c'est plus simple pour le process et le suivi ».

**Décision.** Une demande d'atelier = **1 service** de la liste officielle
(`shared/ateliers.ts`, obligatoire) = **1 h exacte** (`WORKSHOP_MINUTES`) =
**1 crédit**. Pour plus de temps, on enchaîne un autre atelier.

- **Exception unique : la première rencontre offerte** (promesse affichée sur
  l'accueil, `/forfaits` et les CGV) : 30 min, 1 service, pas de crédit,
  une seule par relation. Une première rencontre d'1 h est un atelier comme un
  autre (1 crédit). Choix d'Audrey ; écartés : première rencontre offerte
  d'1 h (FEVES paierait 1 h au jeune au lieu de 30 min, textes publics à
  réécrire) et suppression de l'offre.
- **Serveur.** `insertInterventionSchema` et `referentInterventionSchema` :
  `tasks` = exactement 1 élément de `ATELIERS`, `durationMinutes` = 30 ou 60.
  Que 30 min soit bien la rencontre offerte se décide **dans la transaction de
  création** (`createInterventionSafe`, `isValidWorkshopMinutes`) : « première
  rencontre » dépend de l'état de la relation à cet instant. Les deux routes
  (sénior/admin et aidant) passent par ce point unique.
- **Formulaire** (`relation-detail.tsx`) : plus de champ « durée » ; un seul
  atelier à choisir (toucher un autre remplace le choix), bouton désactivé
  tant qu'aucun n'est choisi ; 1re rencontre : « Offerte, 30 min » ou
  « Atelier d'1 h, 1 crédit ». La grille ne propose que les créneaux d'au
  moins 1 h (30 min pour la rencontre offerte).
- **Textes publics** : « 1 crédit = 1 atelier = 1 heure » (`/forfaits`, accueil,
  CGV, procédure).
- **Aucune migration, aucune donnée touchée.** Les anciennes rencontres (45 min,
  plusieurs services, aucun service) restent telles quelles : l'export de paie
  continue de les compter à leur durée réelle, la cellule « Service » joint
  les services par « / ». Seules les nouvelles demandes suivent la règle.

**Conséquence à connaître.** Un créneau de disponibilité de moins d'1 h n'est
plus réservable (sauf 30 min pour la rencontre offerte) : il faut que les
jeunes déclarent des créneaux d'au moins 1 h.

## 2026-12-09 — Export mensuel des heures des jeunes pour la paie

**Contexte.** Les jeunes sont **salariés** de FEVES : chaque rencontre tenue
est une heure payée. La paie est faite par le gestionnaire de paie de FEVES
(pas par Lyannaj, pas par le CEA, voir 2026-12-03). Il a besoin chaque mois
du nombre d'heures réalisées par jeune.

**Décision.** Onglet admin **« Heures (paie) »** : choix du mois, détail par
jeune, bouton « Télécharger le CSV ». Route `GET /api/admin/payroll-hours`,
règles dans `shared/paie.ts`. Pas de migration : tout se calcule depuis
`Intervention`.

- **Format du CSV** (revu le 2026-12-14 après essai sur données fictives ;
  on ne sait pas si la gestionnaire de paie lit ou importe le fichier) : deux
  parties dans un même fichier, sous un titre « Heures des jeunes – <mois> ».
  1. **Récapitulatif** : Jeune ; Total des heures ; Nombre de rencontres, une
     ligne par jeune puis une ligne TOTAL. C'est ce que saisit la paie.
  2. **Détail des rencontres** : Jeune ; Date ; Service ; Sénior ; Temps (h),
     une ligne par rencontre, le justificatif.
  Le nom est répété sur chaque ligne du détail : des cellules vides casseraient
  le tri, le filtre et le tableau croisé d'Excel. Écartés : les lignes
  « Total <jeune> » mêlées au détail (première version, gênent le filtre) et
  le nom écrit une seule fois par bloc (plus lisible, mais inexploitable dans
  Excel). Heures en décimales à la française (`1,5` = 1 h 30). Service =
  ateliers de la rencontre (`tasks`), séparés par « / ».
- **Comptée** = rencontre clôturée (`COMPLETED`, `COMPLETED_PENDING_FEEDBACK`).
  Annulée, refusée, jamais confirmée, ou déclarée « N'a pas eu lieu » par
  l'admin (elle repasse `CANCELLED`, crédit rendu) : jamais comptée. Le litige
  « le jeune n'est pas venu » passe donc par ce bouton, rien d'autre à faire.
- **Mois de Guadeloupe** (UTC-4) : une rencontre du 30 à 23 h 30 en
  Guadeloupe (1er à 3 h 30 UTC) compte pour le 30.
- **Export manuel, à partir du 1er du mois.** La clôture automatique a lieu
  48 h après la fin : le 1er, les rencontres du 30 et du 31 ne sont pas encore
  clôturées et manqueraient. Plutôt que d'imposer une date (le 3 avait été
  envisagé), l'onglet **liste** en alerte les rencontres du mois terminées mais
  pas encore clôturées (date, jeune, sénior, durée) avec la consigne : les
  clôturer (« Marquer réalisée ») ou les annuler (« Annuler ») dans l'onglet
  Rencontres, puis exporter. Audrey : « le 1 ou le 3, qu'importe puisqu'il est
  manuel ».

**Écarté.** Envoi automatique par e-mail au gestionnaire de paie : la clé
Brevo de prod n'est pas vérifiée, et le fichier contient noms et heures de
travail de mineurs ; un téléchargement par un admin connecté est plus sûr.
À reconsidérer si FEVES le demande.

**Limite.** Une rencontre corrigée (« N'a pas eu lieu ») **après** l'envoi du
fichier ne corrige pas la paie déjà faite : l'équipe prévient le gestionnaire
de paie à la main (la ligne disparaît si on re-télécharge le mois).
## 2026-12-09 — Pièces des jeunes : liste de la paie, « Je n'ai pas cette pièce », lieu de naissance

**Contexte.** La gestionnaire de paie de FEVES a fixé ce qu'il lui faut pour
embaucher les jeunes (CDD, 16 ans et plus, tous sous contrat) : pièce
d'identité du jeune, n° de sécurité sociale, et pour les mineurs la pièce
d'identité du responsable légal et l'autorisation parentale. Les dates de
contrat restent chez la RH : Lyannaj ne les demande pas.

**Choix.**
- Liste dans `shared/pieces.ts` : identité (CNI non obligatoire : passeport,
  permis, titre de séjour ; à défaut certificat de scolarité avec photo
  signé), carte Vitale (ou attestation de droits), identité du responsable
  légal et autorisation parentale (mineurs), certificat de scolarité et
  assurance RC gardés en facultatif (pas tranché par FEVES).
- N° de sécu : une **photo de la carte Vitale** déposée dans le Drive, jamais
  un numéro tapé et stocké en base (donnée très sensible, rien de plus à
  protéger chez nous). La carte Vitale n'est pas une pièce d'identité : elle
  n'est pas proposée comme telle. Sans carte, pas le n° du parent : chaque
  enfant a son propre NIR, il figure sur l'attestation de droits du parent.
- « Je n'ai pas cette pièce » : case pour les seules pièces `optional`,
  table `JuniorPieceWaiver` (une ligne par jeune et par pièce), avis aux
  admins, effacée si le jeune dépose finalement la pièce. Refusée si un dépôt
  attend ou est vérifié. Ne compte pas dans le badge « à vérifier ».
- Lieu de naissance : colonne `User.birthPlace`, obligatoire à l'inscription
  d'un jeune (la DPAE exige la commune de naissance, C. trav. R1221-1, que ni
  la carte Vitale ni le certificat de scolarité ne donnent). Retiré des
  profils publics (`sanitizeUserPublic`, liste noire). Visible de l'admin.
- Autorisation parentale : page publique `/autorisation-parentale`, à
  imprimer ou enregistrer en PDF (bouton du navigateur), plutôt qu'un PDF
  figé : le texte reste dans le code avec l'adresse de `shared/branding.ts`.
  Texte à faire valider par la RH.
- Bouton fixe « Nous contacter » (e-mail) sur l'inscription, la validation
  (aidant, professeur) et « Mes pièces » : un parent sans pièce d'identité,
  par exemple, n'a pas d'autre solution prévue.

- Fluidité (rien ne disait au jeune de déposer) : l'e-mail « compte ouvert »
  d'un jeune porte « Déposer mes pièces » + notification « Déposez vos
  pièces » s'il n'a rien déposé ; carte « Pièces à déposer » sur son tableau
  de bord ; « Dossier complet » au jeune et aux admins quand la dernière pièce
  est vérifiée ou déclarée absente (calcul partagé `dossierComplete`).
- Lien d'e-mail ouvert sans être connecté : `/login?next=…` ramène sur la
  page demandée (avant : toujours l'accueil). `shared/safe-redirect.ts`
  n'accepte qu'un chemin du site (pas d'adresse externe ni « //site »).

**Écarté.** Case « même n° que le responsable légal » (faux : le NIR du
jeune est le sien) ; saisie du n° de sécu ; dates de contrat dans Lyannaj.

**Migration.** `20261209120000_pieces_paie` (colonne + table, aucune donnée
touchée), `down.sql` fourni. À appliquer sur Neon après merge.

## 2026-12-08 — E-mail pour toute action qui attend quelqu'un, et tests navigateur

**Contexte.** Audit des notifications : 10 actions qui attendent une réponse
ou une présence ne prévenaient que dans l'application (cloche). Un senior ou
un jeune qui se connecte peu ne les voyait jamais : demande de relation au
jeune, 1re rencontre à organiser (admins), atelier demandé par l'aidant ou
l'admin (le jeune doit confirmer, le senior doit être là), annulation d'une
rencontre (quelqu'un pouvait se déplacer pour rien), relation fermée, compte
réactivé (la personne ne peut pas lire la cloche tant qu'elle est bloquée).

**Décision.** Ces actions envoient aussi un e-mail, par les helpers existants
(`notifyMeetingUsers` avec son paramètre `email`, `notifyAdmins` avec
`{ about }`, `sendAccountActivated`). Avant la 1re rencontre, l'e-mail au
jeune ne donne que l'initiale du nom du senior (décision du 2026-12-01).
`tests/emails-notifications.test.ts` tient la table action → destinataires ;
ces 10 tests échouent sur l'ancien code.

**Écarté.** E-mail pour chaque message du chat : trop de courrier, le push
suffit. Refus de relation, avance par l'admin, rencontre « non tenue » :
informatifs, la cloche suffit.

**Tests navigateur.** Playwright ajouté (`e2e/`, `npm run test:e2e`) : pages
publiques, connexion des 5 rôles, cloisonnement, messagerie, sur ordinateur
et mobile. Base dédiée `lyannaj_e2e_test` vidée à chaque lancement
(garde-fou : locale et suffixe `_test`), et `DOTENV_CONFIG_PATH` pointé sur un
fichier inexistant pour que le `.env` (base Neon) ne soit jamais lu.

**Correctifs liés.** Feedback enregistré par une écriture conditionnelle
(`recordFeedback`) : un double-clic ne note plus deux fois. Note entière
obligatoire. 404 au lieu de 500 sur message ou signalement inexistant.
Recommandation admin : senior et jeune vérifiés.

## 2026-12-03 — Pièces des jeunes : dépôt dans Lyannaj, stockage dans le Drive de FEVES

**Contexte.** FEVES demande des pièces aux jeunes (identité, scolarité,
assurance, autorisation parentale…). La liste n'est pas fixée : une liste
**provisoire** vit dans `shared/pieces.ts`. Question posée : faut-il un coffre-
fort numérique ? **Non** : aucun texte ne l'impose (le RGPD demande une
sécurité adaptée, art. 32, et de ne garder que le nécessaire, art. 5).
Les bulletins de paie sont hors sujet (gestionnaire de paie de FEVES ;
L3243-2 C. trav. : la remise électronique est une faculté).

**Décision.**
- Le jeune dépose dans Lyannaj (onglet « Mes pièces ») ; le serveur envoie le
  fichier **directement** dans un Drive partagé du Workspace de FEVES
  (`12 — DÉPÔTS LYANNAJ`), un dossier par jeune créé au premier dépôt
  (`NOM Prénom — 6 derniers caractères de l'id`). Le fichier ne fait que
  traverser le serveur, en mémoire : **jamais en base, jamais sur disque**.
  Lyannaj garde la trace (`JuniorDocument` : type, statut, id Drive) et
  l'id du dossier (`JuniorDocumentFolder`).
- Photos ré-encodées en JPEG (métadonnées et GPS retirés, 2400 px max,
  50 Mpx au plus à décoder contre les « bombes » de décompression) ; PDF
  transmis tels quels ; format vérifié sur le contenu ; 10 Mo max.
- Un seul dossier par jeune : file d'attente **en mémoire** par jeune, pas un
  verrou Postgres. Un verrou de base garderait une connexion du pool pendant
  l'appel à Google : une classe qui dépose en même temps bloquerait l'app.
  Une seule instance Render ; la contrainte unique sur `userId` reste le
  filet si un jour il y en a plusieurs (dossier en trop journalisé).
- Seul le **dernier dépôt** d'une pièce compte : le badge l'ignore une fois
  remplacée, et l'admin ne peut plus la trancher (409).
- Une pièce **vérifiée** ne peut pas être remplacée par le jeune (400) ; la
  RH la redemande avec « À redéposer » (ex. carte expirée). Le jeune est alors
  prévenu (notification + e-mail, avec le motif).
- Dossier effacé, déplacé ou mis à la corbeille dans le Drive (erreur de
  manipulation) : vérifié avant chaque dépôt, recréé, et la RH est prévenue.
  Sans cela, le jeune ne pouvait plus jamais déposer. Lyannaj lit donc
  l'**état** de ses dossiers (existe, à la corbeille), jamais leur contenu.
- Pannes : alerte immédiate si un dépôt échoue sur un jeton révoqué (sans
  attendre la vérification du jour), une seule alerte par panne, et un avis
  « rétabli » quand le dépôt refonctionne.
- Relecture du 2026-12-03 (6 relecteurs) : la même « bombe » de
  décompression existait sur les **photos de profil** (en production) ;
  corrigée dans cette branche avec la même borne de 50 Mpx.
- La RH (compte admin) est prévenue à chaque dépôt (notification + e-mail),
  ouvre le dossier Drive depuis l'onglet admin « Pièces », puis marque la
  pièce **vérifiée** ou **à redéposer** (motif obligatoire, lu par le jeune).
  Lyannaj n'affiche jamais une pièce.
- **Aucune suppression automatique** (durée de conservation non fixée par
  FEVES) : à la suppression d'un compte, le dossier survit (`userId` → NULL),
  les admins sont prévenus, la RH l'efface du Drive puis clique « C'est
  fait ».
- Accès Google : compte dédié `lyannaj@feves971.fr`, **Contributeur** de ce
  seul Drive, application OAuth **interne**, jeton de renouvellement dans
  Render, appels HTTP directs (pas de SDK, comme Mollie/Brevo). Vérification
  quotidienne de l'accès (garde aussi le jeton actif) ; une alerte admin par
  panne. Mise en place : `docs/GOOGLE-DRIVE-SETUP.md`.

**Vérifié dans la documentation Google (2026-12-03).** Application interne :
pas de vérification Google, pas d'expiration à 7 jours. Le jeton tombe s'il
est révoqué, inutilisé 6 mois, ou si l'admin restreint le service. La durée
de session « Google Cloud » ne vise que les applications Google Cloud.
Envoi « avec reprise » (resumable) car l'envoi en une requête est limité à
5 Mo. Google LLC certifié Data Privacy Framework (données RH incluses).

**Alternatives écartées.**
- *Coffre-fort numérique* : pas d'obligation, coût mensuel, un outil de plus.
- *Fichiers en base comme les photos* : copie de pièces d'identité de mineurs
  dans la base de l'app ; si l'app fuit, les pièces fuient. Le Drive de FEVES
  est déjà l'espace RH.
- *Compte de service Google* : exige de débloquer la création de clés
  privées dans l'organisation, et risque d'être refusé par un Drive limité
  aux comptes feves971.fr. Le compte dédié n'impose aucune de ces exceptions.
- *Champ `drive.file` (accès aux seuls fichiers créés par l'app)* : ne permet
  pas d'écrire dans un dossier de Drive partagé non créé par l'app sans
  passer par le sélecteur Google Picker (script Google dans la page, CSP à
  ouvrir). Remplacé par le champ `drive` complet, borné par l'appartenance du
  compte à ce seul Drive.
- *Rôle « Gestionnaire de contenu »* : permettrait de mettre à la corbeille
  un fichier orphelin, mais aussi d'effacer les pièces avec un jeton volé.
  Contributeur : un échec en base après l'envoi laisse un fichier en trop
  dans le dossier du jeune (journalisé), sans risque.

**Limites assumées.**
- Pas de verrou entre instances pour la vérification quotidienne (lecture
  seule ; une seule instance Render). L'état « déjà prévenu » est en mémoire :
  un redémarrage pendant une panne renvoie une alerte.
- Liste admin sans pagination (tout l'historique) : suffisant au volume
  actuel, à paginer si les promotions s'accumulent.
- Un e-mail par dépôt et par admin : à revoir (récapitulatif quotidien) si
  le volume gêne la RH.
- PDF non ré-encodés : la RH les ouvre dans l'aperçu du Drive, sans les
  télécharger.
- Liste des pièces et durée de conservation **à fixer par FEVES** ; la
  politique de confidentialité dit aujourd'hui « tant que le compte existe ».

## 2026-12-01 — Points moyens et mineurs de l'audit des parcours

**Contexte.** Suite de l'entrée ci-dessous : ce qui ne bloquait pas la mise en
prod mais produisait des données fausses ou des erreurs incompréhensibles.

**Décisions.**
- **Verrous des tâches planifiées** : un numéro par tâche, tous dans
  `server/lib/job-locks.ts`. La clôture automatique et le rappel de
  disponibilités partageaient le même : l'un sautait sa passe. Un test refuse
  un numéro en dur dans `server/lib/`.
- **Date de naissance** : `YYYY-MM-DD`, jour réel, entre 1900 et aujourd'hui.
  Un jeune doit avoir **16 ans** à l'inscription (âge légal du contrat de
  travail, L.4153-1 ; l'exception 14-15 ans ne vaut que pour les vacances
  scolaires, pas pour le CDI intermittent). Seuil `JUNIOR_MIN_AGE`
  (`shared/schema.ts`), **à faire confirmer par FEVES**.
- **Disponibilité unique** (`POST /api/availabilities`) : heure avec fuseau
  (même règle que les rencontres), 24 h au plus, pas dans le passé, pas de
  chevauchement avec un créneau **du même type** (une indisponibilité posée
  sur une disponibilité est une exception voulue). Écarté : fusionner les
  créneaux qui se touchent — plus de code pour un cas rare.
- **Longueurs** : nom/prénom 80 caractères (espaces retirés, vide refusé),
  autres champs texte du profil 200. Avant : un prénom de 50 000 caractères
  passait.
- **`PATCH /api/auth/me`** renvoie la même forme que `GET` (`mapUserToSession`) :
  plus de colonnes internes. Plus de `req.login()` : la session relit
  l'utilisateur en base à chaque requête.
- **Erreurs propres** : commentaire d'un autre professeur → 404 (plus de 500
  Prisma) ; date de paiement admin invalide → 400.
- **Temps réel (SSE)** : en cas d'échec, le client redemande la session ; si
  elle est perdue, il recharge l'utilisateur (l'`AuthGuard` renvoie vers la
  connexion) au lieu de réessayer toutes les 5 s à vie. Sinon il réessaie de
  5 s à 60 s. Le délai de reconnexion est annulé au démontage (une connexion
  se rouvrait après déconnexion).
- **Accessibilité** : cartes élèves du professeur utilisables au clavier,
  champs d'heure nommés, zone tactile de 44 px autour des interrupteurs et de
  la corbeille des créneaux (pseudo-élément, sans changer le dessin).

## 2026-12-01 — Corrections de l'audit des 5 parcours

**Contexte.** Audit par rôle (senior, jeune, aidant, professeur, admin) sur
`origin/main`. Cinq défauts sérieux, aucun couvert par les tests existants.

**Suppression de compte.** Elle échouait (500) dès que la personne avait fait
un signalement, demandé sa suppression ou été recommandée par l'admin
(contraintes RESTRICT) : le parcours RGPD « demande → l'admin supprime » était
cassé. Désormais :
- les **paiements restent** (preuve comptable, 10 ans) : `PaymentRecord.userId`
  devient nullable (SET NULL) et l'identité de l'acheteur est figée à l'achat
  dans `buyerName` / `buyerEmail`. Écarté : garder sans identité (impossible à
  rapprocher d'un remboursement), effacer (ce qui se faisait, à tort) ;
- les **signalements restent, anonymes** (`reporterId` SET NULL) pour repérer
  un comportement répété envers des mineurs ou des personnes âgées. La demande
  de suppression elle-même contient nom et e-mail : son message est vidé et
  elle passe « traitée » ;
- les **recommandations de l'admin** partent avec le compte (CASCADE).
Migration `20261201120000_account_deletion_keeps_payments` (avec `down.sql`).

**Fermeture d'une relation.** Les rencontres à venir (proposées ou confirmées)
sont annulées dans la même transaction (`storage.closeRelation`), le crédit
est rendu et l'autre personne est prévenue. Les rencontres déjà commencées
restent (elles ont eu lieu ou sont à déclarer). Le jeune ne peut plus
confirmer une rencontre d'une relation fermée. Écarté : refuser la fermeture
tant qu'il reste une rencontre (lourd pour un senior qui veut arrêter).

**Ce que senior et jeune voient l'un de l'autre.** Liste blanche
(`counterpartProfile`), plus jamais la liste noire `sanitizeUserPublic` entre
eux : prénom, **initiale du nom** tant que la relation n'est pas active, ville,
bio, photo, ateliers, `isMinor`. Jamais l'e-mail, la date de naissance,
l'école ni les dates de compte (avant : envoyés à tout senior pour tous les
jeunes, mineurs compris). Même règle dans les notifications et e-mails
d'avant la relation active, et pour le professeur qui voit les seniors de son
élève. Le sélecteur de créneaux reçoit `isMinor` au lieu de la date de
naissance (inconnu = traité comme mineur).

**Compte suspendu.** Bouton « Réactiver » (admin, `PATCH
/api/admin/users/:id/reactivate`, suspendu → actif seulement). Message de
connexion : « suspendu, écrivez à l'équipe » au lieu de « en attente de
validation » ; en attente : « votre professeur » ou « votre aidant ».

## 2026-11-30 — E-mails à la personne inscrite et confirmation d'adresse (non bloquante)

**Contexte.** Un sénior inscrit n'a reçu aucun e-mail : seul le valideur
(aidant ou professeur) en recevait un, et l'adresse du sénior / jeune n'était
jamais vérifiée. Une faute de frappe rendait muets les rappels et la
récupération de mot de passe, sans que personne ne s'en aperçoive.

**Décision.**
- À l'inscription, le sénior / jeune reçoit « Inscription reçue : confirmez
  votre adresse » (lien vers `/confirmer-email`), en plus de l'e-mail du valideur.
- À la validation (aidant, professeur ou admin), il reçoit « Votre compte est ouvert ».
- Colonne `User.emailVerifiedAt`. **Non bloquante** (choix d'Audrey) : un
  compte non confirmé se connecte normalement, voit un bandeau « Recevoir un
  nouveau lien », et l'admin voit un badge « E-mail non confirmé ».
- L'aidant et le professeur créés depuis le lien de validation sont confirmés
  d'office : ils ont cliqué sur un lien reçu à cette adresse. Les comptes créés
  par l'admin, eux, ne le sont pas (adresse saisie à la main).
- Jeton **signé** (HMAC dérivé de `SESSION_SECRET`, 30 jours), pas stocké :
  il contient l'id et l'adresse, donc un lien envoyé à une ancienne adresse
  ne confirme rien. Changer `SESSION_SECRET` invalide les liens en cours (il
  suffit d'en redemander un).
- La confirmation se fait par un clic sur la page (POST), jamais à l'ouverture
  du lien : les antivirus de messagerie pré-ouvrent les liens (même raison que
  `/api/validate`).

**Écarté.** Confirmation obligatoire pour se connecter : trop de friction
pour des seniors déjà accompagnés par un aidant. Jeton stocké en base : deux
colonnes et un nettoyage de plus pour rien.

**Limite connue.** `sendEmail` renvoie sans erreur quand `BREVO_API_KEY` est
absente : l'inscription annonce alors « e-mail envoyé » alors que rien ne part.

## 2026-11-30 — Refus par le jeune, annulation par le sénior / l'aidant

**Contexte.** Le jeune est payé en CDI intermittent : un atelier qu'il accepte
l'engage. Avant, le jeune ne pouvait ni refuser (son bouton « Refuser » de la
fiche relation appelait `/cancel`, qui lui répondait 403), le sénior n'avait
aucun bouton d'annulation (seul l'admin en avait un), l'aidant ne pouvait pas
annuler et n'était pas prévenu quand le jeune acceptait.

**Décision.** Règles dans `shared/meeting-check.ts` (`canJuniorDecline`,
`canHouseholdCancel`), appliquées par le serveur et l'écran :
- jeune : refuse une demande `PROPOSED` (`PATCH /decline`, motif obligatoire) ;
  accepter passe par une seconde confirmation qui l'avertit qu'il ne pourra
  plus annuler ; une fois `CONFIRMED`, seul l'admin annule ;
- sénior / aidant : `PROPOSED` toujours, `CONFIRMED` jusqu'à 48 h avant le
  début (re-vérifié dans l'UPDATE, pas seulement avant) ;
- admin : toujours.
Le motif du jeune va **seulement** à l'admin et à ses professeurs
(notification, e-mail pour le professeur, historique) ; sénior et aidants
apprennent qu'il ne peut pas et reçoivent un lien « Proposer une autre date ».
Les aidants actifs sont prévenus des réponses du jeune comme le sénior.

**Trace.** Table `InterventionCancellation` (qui, quand, motif), pas des
colonnes d'`Intervention` : même raison que le NPS, les routes qui renvoient
une rencontre au sénior la sérialiseraient en entier. `scopeFeedback` vide le
motif pour tout autre lecteur que l'admin et le professeur. Migration
`20261130130000_intervention_cancellation` (table nouvelle, `down.sql` =
`DROP TABLE`) — **à appliquer sur Neon** avant le déploiement.

**Alternatives écartées.** Laisser le jeune annuler après acceptation
(décision FEVES : non, l'admin s'en charge). Envoyer le motif au sénior
(décision FEVES : non, admin et professeur seulement).

## 2026-11-30 — Un atelier dure 1 h au plus ; « Demander un autre atelier »

**Contexte.** Une demande avait une durée libre de 30 min à 8 h et ne coûtait
qu'un crédit : 3 h d'atelier coûtaient autant qu'1 h. FEVES veut qu'un senior
ou son aidant puisse demander plusieurs ateliers d'affilée.

**Décision.** 1 atelier = 1 h au plus = 1 crédit (`MAX_WORKSHOP_MINUTES`,
`shared/credits.ts`, appliqué par les deux schémas Zod de création). Pour plus
de temps, on fait une autre demande. Après l'envoi, le formulaire reste
ouvert sur « Atelier demandé » avec « Demander un autre atelier » : il
repart juste après l'atelier précédent dans le même créneau (même lieu,
prestations à rechoisir) ; si le créneau n'a plus 30 min libres, il se ferme
et invite à choisir un autre créneau. Aucune limite par jour (choix d'Audrey).

**Alternatives écartées.** Un panier (plusieurs ateliers envoyés ensemble) :
plus lourd (nouvel écran, acceptation partielle par le jeune, crédits
réservés en bloc) pour le même résultat. Chaque atelier reste une rencontre
indépendante : le jeune accepte, le crédit est débité et la rencontre est
clôturée atelier par atelier.

## 2026-11-30 — Mise en conformité des documents légaux avant ouverture

**Contexte.** Sur `main`, les 4 pages légales n'étaient que des encadrés
« À compléter ». Une version rédigée (branche `feature/pages-legales`, 5/11)
n'avait jamais été poussée et contenait des erreurs : base « à Francfort »
alors qu'elle est en us-east-1, aidant présenté comme pouvant annuler un
atelier (le code le refuse), « convention de stage » pour les jeunes.

**Décisions.**
- Base Neon laissée en us-east-1 pour l'ouverture : le transfert est légal
  (Neon via Databricks et Render certifiés Data Privacy Framework, Render
  signe aussi les clauses contractuelles types) et le dire honnêtement suffit.
  Migrer vers Francfort le jour de l'ouverture = risque d'incident pour un
  gain juridique faible. À reconsidérer plus tard, Render et Neon ensemble
  (les deux doivent être dans la même région, sinon chaque requête traverse
  l'Atlantique).
- Signalements : 24 mois après traitement (au lieu de 2 mois promis par le
  brouillon), purge automatique quotidienne. Raison : repérer un
  comportement répété envers des mineurs ou des personnes âgées, et ne
  dépendre d'aucun passage manuel de l'équipe. NPS : 24 mois, même purge.
- Prix : « toutes taxes comprises » (FEVES ne récupère pas la TVA, décision
  d'Audrey). Mention exacte du CGI sur les reçus à confirmer par le trésorier.
- Inscription : case CGU obligatoire, vérifiée côté serveur, sans colonne en
  base (tout compte créé l'a forcément cochée ; pas de migration le jour J).
  Si une preuve datée par version des CGU devient nécessaire : ajouter
  `termsAcceptedAt`.
- Google Fonts retiré (IP des visiteurs envoyée à Google, et déjà bloqué par
  la CSP `fontSrc 'self'`) : `@fontsource/inter` servi par le site.
- Téléphone FEVES et médiateur de la consommation : constantes `null` dans
  `shared/branding.ts`, affichées « À compléter » tant qu'elles manquent.
  Pas de vente réelle (clé Mollie live) avant le médiateur.

## 2026-11-30 — Droit de rétractation : bouton en ligne, prorata, demande expresse

**Contexte.** Depuis le 19/06/2026, tout contrat conclu en ligne doit offrir
une fonction de rétractation en ligne (Code conso L221-21, D221-5, décret
n° 2026-3) : bouton « Renoncer au contrat ici », déclaration (nom, prénom,
contrat, e-mail), bouton « Confirmer la rétractation », accusé de réception
daté sur support durable. Un e-mail seul ne suffit plus. Sans information
correcte à l'achat, le délai passe à 12 mois + 14 jours (L221-20).

**Décision.**
- 14 jours pour tout achat en ligne, alors que l'exception L221-28 12°
  (loisirs à date déterminée) aurait pu être discutée : choix de FEVES.
- Délai calculé selon L221-19 (lendemain de l'achat, fin du dernier jour
  heure de Guadeloupe, report au jour ouvré si samedi/dimanche/férié GP) :
  `shared/withdrawal.ts`. Vendredi saint compté par précaution (un jour de
  trop est légal, un jour de moins ne l'est pas).
- Remboursement L221-25 : crédits non utilisés au prix du forfait. Les
  crédits les plus anciens sont réputés utilisés d'abord, donc
  non utilisés = min(crédits achetés, solde). Un atelier prévu mais pas
  réalisé compte comme non utilisé.
- La demande expresse (« utiliser mes crédits tout de suite ») est une case
  **obligatoire** pour acheter, jamais pré-cochée, horodatée dans
  `PaymentRecord.earlyStartRequestedAt`. Alternative écartée : case
  facultative — un acheteur pourrait faire ses ateliers puis tout se faire
  rembourser (sans demande expresse, rien n'est dû). Risque assumé, à faire
  valider par un juriste : si la demande était jugée non libre, FEVES
  rembourserait tout, ce qui revient au cas de la case facultative.
- Achat sans `earlyStartRequestedAt` (achats antérieurs) : remboursement
  intégral.
- Le bouton retire les crédits tout de suite ; le remboursement est fait à la
  main par un admin dans Mollie (e-mail aux admins), sous 14 jours. Écrit le
  2026-11-05 pour Stripe, porté sur Mollie le 2026-11-30 : la demande expresse
  passe dans les `metadata` du paiement Mollie.
- Paiements saisis hors ligne par l'admin : pas de bouton, rétractation par
  écrit à FEVES.
- Après 14 jours : crédits non remboursables, sans date d'expiration,
  perdus à la suppression du compte (écrit dans les CGV).

## 2026-11-25 — Ajustement manuel des crédits par l'admin

**Contexte.** Un remboursement se fait dans Mollie (ou par virement Qonto),
mais les crédits restaient au senior : aucun écran ne permettait d'en
retirer. Le solde devenait faux.

**Décision.** Fiche d'un senior (admin) → « Ajuster les crédits » :
ajouter ou retirer 1 à 10 crédits (`POST /api/admin/credits/adjustments`).
Chaque ajustement est une **nouvelle ligne** `ADJUSTMENT` de `CreditLedger` :
on ne modifie ni ne supprime jamais une ligne existante, le solde reste la
somme de l'historique.

**Garde-fous (tous côté serveur, testés par sabotage).**
- Raison obligatoire (10 à 500 caractères).
- « Suite à un remboursement » : c'est un retrait, et la référence est
  obligatoire. Une référence de remboursement ne sert qu'à **un** retrait, même
  sur un autre senior (verrou sur la référence : pas de double retrait par
  double clic ou par deux admins).
- Format de la référence : une référence Mollie (`tr_`, `re_`, `chb_`) doit être
  bien formée ; une référence de virement Qonto est libre (lettres, chiffres,
  `- _ . /`, 3 à 100 caractères).
- Un retrait ne prend jamais plus que les crédits **disponibles** : le solde ne
  devient jamais négatif, et les ateliers déjà prévus gardent leur crédit
  (il faut d'abord les annuler). Même verrou par senior que la réservation.
- Cible : un senior seulement (l'aidant agit sur le solde de son senior).
- Confirmation à l'écran avant l'envoi.

**Noms des colonnes (migration `20261125120000_credit_adjustment_audit`, 2 colonnes
nullables, `down.sql` fourni).**
- `externalReference` plutôt que `reference` : dans un historique, « reference »
  seul pourrait désigner un identifiant interne. `external` dit que c'est
  l'identifiant **chez le prestataire** (Mollie, Qonto), comme
  `PaymentRecord.externalPaymentId`.
- `adminNote` (la raison) plutôt que de l'écrire dans `reason` : le senior lit
  `reason` dans « Mes ateliers ». La note et la référence restent côté admin
  (`GET /api/admin/credits/ledger`) ; le senior voit un libellé fixe
  (« Achat remboursé — crédits retirés », « Crédits ajoutés/retirés par
  l'équipe »).

**Écarté.** Lancer le remboursement Mollie depuis Lyannaj : plus risqué (un
bug rembourse de l'argent), et le volume ne le justifie pas. On rembourse dans
Mollie, puis on ajuste dans Lyannaj.

## 2026-11-24 — Paiement en ligne par Mollie (remplace Stripe)

**Décision.** L'association encaisse via Qonto, relié à Mollie (choix de
FEVES, après Stripe puis HelloAsso). Stripe est retiré du code. Mollie est
branché derrière le même contrat `server/lib/payment-provider.ts`
(impl. `mollie-provider.ts`) ; la page `/forfaits` n'a pas changé.

**API Payments en direct, pas les « liens de paiement » Qonto.** Les liens
Qonto ne portent ni lien de retour ni métadonnées : impossible de savoir qui
a payé quelle offre, donc pas de crédit automatique. **Clé API standard**
(un seul profil) plutôt qu'un jeton d'accès avancé : Lyannaj ne fait que
créer et lire des paiements. Appels en `fetch` (3 appels), sans SDK, comme
Brevo.

**Webhook non signé.** Mollie n'envoie que `id=tr_...`. Le serveur relit
toujours le paiement chez Mollie avec sa clé (statut, montant, métadonnées)
et ne crédite que si : statut `paid`, métadonnées Lyannaj présentes, montant
égal au prix serveur de l'offre. Réponse 200 pour un id inconnu (conseil
Mollie : ne rien apprendre à qui teste des ids), 500 sur erreur passagère
(Mollie réessaie 10 fois sur 26 h). Limite de 120 appels / min par IP sur
le webhook : chaque appel coûte un appel à l'API Mollie, un flot ferait
brider notre clé.

**Argent reçu mais pas crédité → signalement à l'équipe.** Montant
inattendu (prix changé pendant le paiement), offre inconnue, compte supprimé
entre-temps : on répond 200 (rejouer n'y changerait rien) et on crée un
signalement `PAYMENT_NOT_CREDITED` dans l'onglet Signalements, un seul par
paiement (le webhook et la page de retour peuvent buter plusieurs fois sur
le même problème). Rattaché au payeur, ou à un admin si le payeur n'existe
plus. Un simple log serait passé inaperçu. Un paiement déjà remboursé chez
Mollie (il reste « paid ») n'est jamais crédité.

**Deux chemins de crédit, une seule écriture.** Le webhook et la page de
retour (`GET /api/credits/checkout-status`) passent tous deux par
`recordPaidPurchase`. Raisons : Mollie refuse un webhook `localhost` (en
local, seule la page de retour crédite) et, en production, le payeur voit
ses crédits sans attendre le webhook. L'unicité de l'identifiant de paiement
en base garantit un seul crédit et un seul e-mail, même s'ils arrivent
ensemble (testé).

**Lien de retour.** Mollie ne met pas l'id du paiement dans l'URL de retour
(Stripe le faisait) : on le crée, puis on met à jour son `redirectUrl` avec
`?payment_id=`. Si cette mise à jour échoue, l'achat fonctionne quand même
(le webhook crédite), seule la page de retour ne peut pas suivre le paiement.

**Page de retour : quatre états** (`credited`, `processing`, `unpaid`,
`failed`). Trouvé en essai réel : après une tentative ratée, « Page
précédente » chez Mollie renvoie sur la page de *succès* avec un paiement
encore ouvert ; l'ancienne page affichait « Paiement reçu », faux. Un
paiement ouvert affiche maintenant « Paiement non abouti, vous n'avez pas été
débité ». Un autre utilisateur qui interroge un id n'apprend rien
(`processing`).

**Colonne non renommée.** Le champ Prisma s'appelle `externalPaymentId` mais
pointe sur la colonne existante `stripeSessionId` (`@map`) : aucune
migration sur Neon (diff Prisma vide, vérifié).

**Non traité.** Remboursements et litiges (chargebacks) : faits à la main
dans Mollie, les crédits ne sont pas retirés automatiquement : l'admin les
retire ensuite à la main (voir l'entrée 2026-11-25). Moyens de paiement : ceux activés dans le tableau de bord Mollie
(aujourd'hui carte, PayPal, iDEAL) ; la page `/forfaits` dit « par carte
bancaire ».

## 2026-11-10 — Clôture des rencontres par le senior et automatique ; validation des élèves par leur professeur

**Contexte.** En préparant la présentation aux professeurs, deux écarts sont
apparus entre le parcours raconté et le code. 1) Seul un admin pouvait
marquer une rencontre réalisée (décision du 2026-10-12) : FEVES devait
cliquer pour chaque rencontre, sinon ni débit ni demande d'avis. 2) Le
professeur validait l'élève depuis un e-mail qui n'affichait que le prénom,
ne pouvait pas refuser, et l'élève n'arrivait pas dans son espace : FEVES
faisait le lien à la main. Objectif d'Audrey : FEVES a le moins possible à
faire, avec un contrôle en arrière-plan.

**Décision — le senior (ou son aidant) déclare la rencontre réalisée.**
Revient sur le refus du 2026-10-12 : c'est lui qui paie, il déclenche donc
lui-même le débit. Conditions côté serveur : rencontre `CONFIRMED` et
terminée (`isMeetingEnded`). Le jeune ne peut pas. L'admin peut tout
clôturer, y compris une rencontre jamais confirmée (`PROPOSED`).

**Décision — clôture automatique 48h après la fin.** Une rencontre
`CONFIRMED` non clôturée ni annulée 48h après sa fin est clôturée par le job
`server/lib/meeting-auto-complete.ts` (toutes les heures, verrou advisory
`4_812_359`). Les quatre chemins (senior, aidant, admin, auto) passent par
`closeMeeting` (`server/lib/meeting-completion.ts`) : même débit, mêmes
demandes d'avis. Une rencontre `PROPOSED` ne se clôture jamais seule (on ne
sait pas si elle a eu lieu) : c'est le seul cas encore relancé aux admins
(24h, `isMeetingOverdue` réduit à `PROPOSED`).

**Décision — contrôle a posteriori plutôt qu'a priori.** Chaque clôture
garde qui et quand (`Intervention.completedAt`, `completedById`,
`completedAutomatically`, migration `20261110120000_intervention_completion_audit`,
`down.sql` fourni). L'onglet Rencontres l'affiche, et le bouton
« N'a pas eu lieu » (`PATCH /api/interventions/:id/not-held`) annule une
rencontre clôturée et rend exactement le crédit débité (ajustement `+1`,
calculé sur le solde net de la rencontre dans le ledger : jamais deux fois,
rien pour une rencontre gratuite). Écarté : notifier l'admin à chaque
déclaration du senior (trop de bruit) ; seules les clôtures automatiques
font l'objet d'une notification récapitulative, sans e-mail.

**Décision — le professeur voit tout le profil, valide ou refuse, et
l'élève lui est attribué.** `GET /api/validate/info` renvoie pour un jeune :
nom, âge, ville, établissement, bio, ateliers, et la photo via
`GET /api/validate/photo?token=` (le prof n'a pas encore de session ; le
jeton en attente est la preuve, comme pour l'aidant). Jamais l'e-mail, le
téléphone ou l'adresse du jeune. À la validation :
- l'adresse qui a reçu le lien a un compte `TEACHER` → l'élève y est rattaché ;
- pas de compte → le prof peut créer son espace professeur sur la page, avec
  cette adresse (jamais une adresse venant de la requête), même modèle que
  l'aidant ; activation + compte + lien dans une transaction
  (`activateJuniorWithTeacher`) ;
- il peut aussi valider sans compte, ou l'adresse appartient à un autre rôle
  → élève actif, admins notifiés pour faire le lien.
`POST /api/validate/refuse` (« Ce n'est pas mon élève ») passe le compte en
`SUSPENDED` (jamais de suppression automatique), consomme le lien, écrit au
jeune et notifie les admins, qui peuvent réactiver depuis l'admin.

**Contrôle FEVES côté professeurs.** Notification aux admins pour chaque
espace professeur créé depuis un lien, chaque élève validé sans professeur
rattaché, et chaque refus. Les liens prof-élève restent modifiables dans
l'admin.
## 2026-11-05 — Comptes inactifs : avertissement automatique, suppression humaine (RGPD)

**Besoin.** Conservation des données limitée : un compte sans connexion depuis
2 ans doit être repéré, son titulaire prévenu, et l'admin informé.

**Décision.**
- `User.lastLoginAt` et `User.inactivityWarnedAt` (migration
  `20261105120000_add_user_inactivity_tracking`, additive, `down.sql` fourni,
  pas de backfill). Inactivité = `COALESCE(lastLoginAt, createdAt)`. Posé à la
  connexion réussie (`LocalStrategy`), qui efface aussi l'avertissement.
- Seuils dans un seul fichier : `shared/inactivity.ts` (2 ans, 30 jours de
  délai de grâce).
- Job `server/lib/inactivity.ts` : e-mail d'avertissement unique (idempotent via
  `inactivityWarnedAt`), verrou consultatif Postgres, un échec d'e-mail n'arrête
  pas la passe et ne marque pas le compte (retenté le lendemain). Exclut les
  ADMIN et tout compte non `ACTIVE` (en attente, suspendu, banni).
- **La suppression n'est jamais automatique** (règle projet). Après avertissement
  + 30 jours le compte apparaît « Délai dépassé — à supprimer » dans l'onglet
  admin Inactivité ; un humain supprime via l'onglet Utilisateurs.
- **Foyer sénior + aidants.** L'aidant (`REFERENT_SENIOR`, lié par
  `linkedSeniorId`, plusieurs possibles) utilise souvent la plateforme à la
  place du sénior. Date d'activité retenue = la plus récente du foyer
  (`householdActivity`, `shared/inactivity.ts`) : une connexion de l'un garde
  tous les comptes actifs. Chaque compte inactif reçoit son propre e-mail, qui
  nomme les autres membres (« il suffit que l'un de vous se connecte »).
  L'onglet admin affiche « (via aidant X) » quand la date vient d'un autre
  membre. Une connexion efface l'avertissement de **tout** le foyer, sinon un
  sénior averti garderait un `inactivityWarnedAt` périmé et passerait direct
  « à supprimer » au cycle suivant. Écarté : recopier `lastLoginAt` de l'aidant
  sur le sénior (plus court, mais fausse la donnée : on ne saurait plus qui
  s'est connecté).
- **Avertissement périmé** (revue du 2026-11-05) : un avertissement ne compte
  que s'il a été envoyé alors que le foyer était inactif depuis 2 ans
  (`effectiveWarnedAt`). Sinon (connexion pendant l'envoi, aidant créé après,
  échec d'enregistrement de connexion), il est ignoré : nouvel e-mail, jamais
  de passage direct « à supprimer ». Seuls les membres `ACTIVE` du foyer comptent.
- Suppression depuis l'onglet Inactivité : `DELETE /api/admin/inactive-accounts/:id`
  recalcule le statut au moment du clic et répond 409 si le compte n'est plus
  « à supprimer » (onglet resté ouvert, reconnexion du compte ou de son aidant).
  La suppression générale (onglet Utilisateurs) reste inchangée.
- Quota e-mail : 100 envois max par passe, passe interrompue sur 401/403/429
  du prestataire ; bouton admin limité à 5 lancements / 15 min.
- Hébergement prévu : Render **payant** (pas de mise en veille), donc la passe
  quotidienne in-process est fiable.
- Lien de l'e-mail : `getBaseUrl()` de `server/env.ts` (BASE_URL), jamais
  `X-Forwarded-Host` (pas de requête dans un job, et cet en-tête est falsifiable).

**Ordonnancement : `setInterval` dans le processus** (1re passe 1 min après le
démarrage, puis toutes les 24 h, `unref`), comme les autres relances. Alternative
écartée : cron Render / dépendance de planification, plus fiable mais un service
de plus à configurer pour un job quotidien et idempotent. Limite : si l'instance
dort (offre gratuite Render), la passe est retardée jusqu'au réveil, sans perte.
Désactivable avec `INACTIVITY_JOB_ENABLED=false` ; jamais lancé en test.

**À faire au branchement (pas encore fait au 2026-11-05).**
- **Render** (service pas encore créé) : mettre dans `DATABASE_URL` l'URL
  **directe** de Neon, pas celle en `-pooler`. Les verrous consultatifs de
  session (`pg_try_advisory_lock`, utilisés par ce job et les 3 relances) ne
  sont pas fiables derrière un pooler en mode transaction : passes sautées ou
  doublons possibles. Le `.env` local pointe aujourd'hui sur l'URL `-pooler`.
- **Prestataire e-mail** (Brevo ou autre, pas encore choisi) : un envoi accepté
  n'est pas un e-mail reçu. Une adresse morte déclenche quand même les 30 jours.
  Une fois le prestataire choisi, voir avec FEVES s'il faut tenir compte des
  rebonds (webhook « hard bounce ») avant de marquer un compte averti.
- Comptes existants : uniquement des comptes de test à ce jour, donc pas de
  vague d'avertissements au lancement.

**Limites.** Un utilisateur qui reste connecté par cookie (7 jours max) sans se
reconnecter est comparé à sa dernière connexion, pas à son dernier usage : sans
conséquence à l'échelle de 2 ans. Les comptes jamais validés
(`PENDING_VALIDATION`) ne sont pas couverts par ce mécanisme.

## 2026-11-04 — Correctifs de sécurité avant la mise en ligne

Trouvés à l'audit « prêt pour la mise en ligne » (hors paiement et pages
légales). Tests : `tests/securite-go-live.test.ts`.

**Session d'un compte suspendu.** Avant, `deserializeUser` ne regardait pas le
statut : un compte suspendu gardait l'accès jusqu'à la fin de son cookie
(7 jours). Sur une plateforme où des adultes écrivent à des jeunes parfois
mineurs, une suspension doit agir tout de suite. Désormais : statut vérifié à
chaque requête (seul `ACTIVE` passe) **et** sessions effacées à la suspension
et à la suppression. Les deux, parce que la vérification seule couvre aussi un
statut changé directement en base, et l'effacement évite de garder des
sessions mortes. Helper partagé `destroyUserSessions` (`server/lib/sessions.ts`).
Il ferme aussi les flux temps réel (SSE) ouverts du compte : un flux n'est
jamais ré-authentifié, il aurait continué à recevoir les événements. Le
navigateur se reconnecte seul après 5 s ; seule une session encore valide y
parvient.

**Changement de mot de passe.** Les autres appareils sont déconnectés,
l'appareil courant reste connecté (même logique que la réinitialisation, qui
fermait déjà tout).

**Liens dans les e-mails.** L'ancien `getBaseUrl(req)` lisait
`X-Forwarded-Host` : l'auteur d'une requête (ex. un jeune qui accepte une
relation) pouvait faire pointer le lien de l'e-mail reçu par *l'autre* personne
vers un site de phishing. Tous les liens passent maintenant par `BASE_URL`
(`getBaseUrl()` de `server/env.ts`, obligatoire en production). Écarté : une
liste blanche d'hôtes, inutile tant qu'il n'y a qu'un domaine.

**Limites de débit** sur les routes qui envoient un e-mail ou un message :
renvoi du lien de validation (5 / 15 min par IP), signalements et contact
référent (10 / h par compte), messages (30 / min par compte). Par compte et
non par IP pour les routes connectées : plusieurs familles peuvent partager une
IP (box, lycée).

**Divers.** Page de messages plafonnée à 100 ; une erreur 500 ne renvoie plus
son message interne au navigateur ; `multer` 2.5.0 et `body-parser` 2.4.0
(failles « high » de `npm audit`).

**Laissé de côté.** `zod` 3 (faille « high » : mémoire épuisée par une très
grosse collection) : la correction impose zod 4, changement cassant sur tous
les schémas. Risque faible ici, le corps JSON est limité à 100 ko par Express.
À faire dans une branche dédiée.

## 2026-10-20 — Un atelier dure 60 minutes par défaut, « Demander un atelier »

**Décision.** Sans durée choisie, un atelier dure **60 minutes** (avant : 120) :
formulaire (`relation-detail.tsx`), schémas Zod serveur et défaut de colonne
(migration `20261020120000`, réversible, seul le défaut change). Constante
partagée `DEFAULT_WORKSHOP_MINUTES` (`shared/credits.ts`). La première rencontre
offerte garde ses 30 minutes (au-delà elle coûte un crédit).

**Vocabulaire.** Le senior et l'aidant « demandent un atelier » (bouton,
fenêtre, message de confirmation) au lieu de « proposer une rencontre ».
Les statuts (`Proposée`, `Confirmée`…) ne changent pas.

## 2026-10-20 — Parcours senior : achat guidé, menu toujours accessible, demande de suppression

Retours d'Audrey après recette du profil senior sur mobile.

**Achat d'ateliers.** Le tableau de bord et « Mes achats » n'affichent plus la
liste des forfaits : un seul bouton « Acheter des ateliers » mène à `/forfaits`,
qui devient la page d'achat (3 étapes : choisir, payer, retrouver ses crédits
dans « Mes achats » ; bloc « Acheter en confiance » ; règles des crédits). Le
paiement se lance depuis cette page (`useCheckout`). La page est écrite comme
si le prestataire était branché (mise en production prévue avec le paiement) :
pas de « paiement pas encore ouvert », pas de « demander à l'équipe » pour
acheter, seulement un bouton « Besoin d'aide ? ». Cela remplace la décision
« Achat sans prestataire » du 2026-10-13 côté interface ; sans prestataire
(dev/QA) le bouton « Acheter » affiche l'erreur 503 du serveur. Chaque phrase de la page doit rester
vraie par rapport au code (voir le commentaire en tête de `forfaits.tsx`).

**Menu burger jamais sans issue.** `client/src/lib/space-tabs.ts` est la source
unique des onglets par rôle. Sur une page sans onglets (Mes achats, une
rencontre, notifications…), le burger liste les onglets de l'espace
(`/mon-espace?tab=…`, `/mes-ateliers` pour « Mes achats »). Seniors, jeunes et
aidants ; admin et professeur n'ont pas de sous-pages.

**Demande de suppression de compte.** `POST /api/account/deletion-request`
(Zod `{ confirmed: true }`). Aucune suppression automatique : la demande est
un `Report` (`reason: ACCOUNT_DELETION`) visible dans « Signalements », plus
un e-mail aux admins. Pas de migration : `Report.reason` est une chaîne
libre. Alternative écartée : une table `AccountDeletionRequest` (migration
inutile tant que le volume est de quelques demandes). Une seule demande
ouverte par personne. La fenêtre de confirmation prévient que les ateliers non
utilisés sont perdus (le solde est affiché pour un senior).

**Couleur de marque par jetons.** `bg-primary` / `text-primary`, plus de
`bg-[#c0354a]` : `twMerge` retirait `bg-primary` du `<Button>` et, tant que
Tailwind n'avait pas recompilé, le bouton perdait son fond (texte blanc sur
blanc). Après un changement de couleur ou de config Tailwind, redémarrer le
serveur de dev.

**Divers.** « Exporter CSV » de l'historique des rencontres : admin seulement.
« Trouver un profil » s'ouvre sur le carrousel. Pas de « Proposer une
rencontre » sur « Mes informations ».

## 2026-10-20 — Accessibilité et mobile-first

Public visé : seniors (vue et dextérité réduites) et jeunes (téléphone d'abord).

**Constat.** Audit axe-core (WCAG 2.2 AA) + Playwright sur 63 états en 320 /
375 / 414 px : zoom bloqué, fenêtre NPS coupée sur petit écran, page profil
jeune qui défilait en horizontal, boutons-icônes sans nom, rouge de marque
`#dc4256` à 4,2:1 (il faut 4,5:1).

**Décisions.**
- **Rouge de marque `#c0354a`** (5,5:1 sur blanc, 4,7:1 sur le fond lavande
  `#f3eaff`), survol `#a82b3d`. `--primary` suit (`351 57% 48%`). Violet de
  texte `#6d28d9`, violet de fond `#7c3aed`. Ne pas revenir à `#dc4256` : un
  test le vérifie. Les e-mails (`server/lib/email-templates.ts`) gardent
  l'ancien rouge : hors de ce périmètre, à aligner plus tard.
- **Cibles tactiles 44 px sur mobile, compactes dès `md`** : `Button`,
  `Input`, `Select`, `Tabs` en `min-h-11 md:min-h-9`. Le desktop garde sa
  densité.
- **Dialogues défilants** (`max-h-[calc(100dvh-2rem)] overflow-y-auto`) :
  un dialogue plus haut que l'écran rendait le bouton « Envoyer » du NPS
  inatteignable.
- **Pas de contrôle qui n'existe qu'au survol** : les actions photo étaient
  en `opacity-0 group-hover`, donc invisibles au doigt.
- **`UserAvatar` pour toute photo de profil** (repli sur les initiales) :
  `getPhotoUrl` renvoie `undefined` pour les anciennes URLs ui-avatars, un
  `<img>` nu affichait alors son texte alternatif.
- **`Badge` est `whitespace-nowrap`** : pour un texte libre (nom d'atelier),
  ajouter `h-auto whitespace-normal text-left`. Un badge en `absolute` doit
  porter `no-default-hover-elevate` (sinon `.hover-elevate` le repasse en
  `position: relative`).
- **Texte minimum 12 px** (`text-xs`), jamais `text-[9..11px]`.
- **Images de la landing en WebP 720 px** (2,9 Mo → 134 Ko), `loading="lazy"`
  sous la ligne de flottaison.

**Garde-fous.** `tests/accessibilite-mobile.test.ts` (contrôles statiques).
Avant une mise en production, relancer un passage axe + Playwright sur
320 / 375 / 414 px : les tests statiques ne voient pas le rendu.

**Non traité.** Cibles tactiles des liens dans le texte courant (24 px WCAG
atteints, 44 px non), filtres admin à 30 px, titre de page « FEVES - lyannaj a
gran moun » (nom produit à trancher).

## 2026-10-19 — Disponibilités du jeune : planning mémorisé, prolongation, rappel

Demande d'Audrey : les disponibilités d'un jeune « expiraient » sans prévenir.

**Pourquoi elles s'arrêtent.** Le planning habituel n'est pas stocké comme une
règle : à l'enregistrement, le serveur génère des créneaux datés pour N
semaines (4 par défaut, plafond 90 jours posé à la relecture du 2026-08-11
contre une boucle sans fin). Après la dernière date, plus aucun créneau, donc
plus aucune proposition possible. Le formulaire revenait vide : prolonger
voulait dire tout ressaisir. Seul un bandeau dans l'onglet prévenait.

**Décision.**
- Le planning est mémorisé sur le jeune (`User.availabilityTemplate`, JSON),
  dans la même transaction que les créneaux. Le formulaire est pré-rempli.
- Bouton « Prolonger de 4 semaines » (`POST /api/availabilities/extend`) : le
  même planning est ajouté après le dernier créneau (ou à partir d'aujourd'hui
  s'ils sont tous passés). Rien n'est effacé, aucun créneau n'est créé sur une
  absence déclarée, plafond de 90 jours après aujourd'hui conservé.
- Rappel 7 jours avant la fin (notification + e-mail, lien vers l'onglet),
  une fois par date de fin (`User.availabilityReminderSentAt`,
  `isAvailabilityReminderDue` dans `shared/availability.ts`). Job toutes les
  6 h dans le process web, comme les autres relances, avec son verrou.

**Alternative écartée : renouvellement automatique sans fin.** Plus simple
pour le jeune, mais un jeune qui ne se connecte plus resterait « disponible »
indéfiniment et les seniors lui proposeraient des rencontres dans le vide.
La date de fin garde une information utile : le jeune est toujours là.

**Comptes existants.** Les jeunes qui ont enregistré leur planning avant ce
changement n'ont pas de modèle : l'onglet leur demande de le réenregistrer
une fois, et ils ne reçoivent pas de rappel tant que ce n'est pas fait.

## 2026-10-19 — Audit pré-production : heure des rencontres, achat via l'équipe

Audit navigateur des 5 rôles avant la mise en production (base locale).

**Heure saisie par l'admin et l'aidant.** L'admin est en métropole, les
utilisateurs en Guadeloupe. Les formulaires « Cadrage » (admin) et « Demander
une prestation » (aidant) envoyaient la valeur d'un champ `datetime-local`
sans fuseau ; le serveur la lisait dans son propre fuseau (UTC sur Render,
Paris en dev). Vérifié : saisie 15:00 depuis Paris → affichée 9h00.

*Décision* : ces deux formulaires sont supprimés. L'admin et l'aidant passent
par la page de la relation, qui affiche les créneaux du jeune et calcule
l'instant avec `gpDateTimeToUtc` (même chemin que le senior). Toute heure de
rencontre est une heure de Guadeloupe. En défense, le schéma serveur refuse
désormais une date sans fuseau (`Z` ou `±hh:mm`) au lieu de la deviner.

*Alternative écartée* : garder les champs libres avec conversion. L'heure
serait juste, mais une date tapée sans voir le planning du jeune était
souvent refusée « hors disponibilités » (règle volontaire, `validateSlot`
dans `server/routes.ts`).

**1ère rencontre : 30 min par défaut.** Le formulaire proposait 120 min,
ce qui transformait la rencontre gratuite en rencontre payante (refusée si
le senior n'a pas de crédit). `FREE_FIRST_MEETING_MAX_MINUTES` est passé
dans `shared/credits.ts` pour que client et serveur partagent la valeur.

**Achat sans prestataire de paiement.** Stripe est abandonné, HelloAsso
n'est pas encore branché : les boutons « Acheter » répondaient 503. Route
publique `GET /api/credits/payment-status` (`{ online }`) : sans prestataire,
les offres restent visibles et le bouton devient « écrivez à l'équipe » ;
l'admin enregistre le paiement (onglet Paiements, offre pré-remplie). Le
jour où HelloAsso est configuré, les boutons reviennent sans autre
changement.

**Déconnexion sur appareil partagé.** Senior et aidant partagent souvent une
tablette. La déconnexion vide maintenant le cache des requêtes et les
onglets mémorisés (`client/src/lib/logout.ts`) : le compte suivant héritait
de l'onglet du précédent (page vide) et voyait brièvement ses données.

**Non tranché, laissé tel quel** : le jeune ne peut ni refuser ni annuler
une rencontre (seuls senior et admin annulent). L'interface et l'e-mail lui
indiquent de prévenir l'équipe via le bouton Aide.

## 2026-10-14 — L'aidant ouvre son espace depuis le lien de validation

Décision d'Audrey : l'aidant doit pouvoir ouvrir son compte lui-même, sans
attendre l'admin.

**Comment.** La personne de confiance désignée par le senior à l'inscription
(`validatorEmail`) reçoit le lien de validation. Sur `/validate`, elle peut
« Valider et créer mon espace aidant » : `POST /api/validate` avec un champ
`aidant` (prénom, nom, mot de passe) active le senior ET crée un
`REFERENT_SENIOR` rattaché (`linkedSeniorId`), dans une seule transaction
(`storage.activateSeniorWithAidant`). « Valider seulement » reste possible.
`GET /api/validate/info` (lecture seule) fournit le prénom du senior et
l'adresse de connexion à afficher. La page d'inscription a un onglet
« Aidant » qui explique ces 3 étapes puis ouvre le formulaire senior.

**Pourquoi ce lien comme preuve.** Un compte aidant voit les rencontres et
paie pour un senior : il faut prouver le lien senior-aidant. Le lien e-mail
(token UUID à usage unique) prouve que la personne contrôle l'adresse choisie
par le senior. L'adresse du compte aidant est donc toujours
`validatorEmail`, jamais une valeur de la requête.

**Alternatives écartées.** Inscription libre de l'aidant + approbation du
rattachement (plus de code, demandes abusives à filtrer) ; l'aidant inscrit
les deux comptes (exige de rendre l'e-mail du senior facultatif, migration).

**Faux seniors (décision d'Audrey, 2026-10-15).** Rien ne vérifie qu'un
senior inscrit est réel : quelqu'un avec deux adresses e-mail peut inscrire un
faux senior, le valider et obtenir un espace aidant. Risque accepté : un faux
profil sera détecté à la première rencontre, qui est organisée et encadrée
par l'équipe. Pas de validation admin préalable ni de vérification de l'e-mail
du senior pour l'instant. Pas de nouveau risque par rapport à avant : le
validateur pouvait déjà valider un faux senior.

**Limites connues.** Un seul aidant par ce chemin (règle « 1 référent = 1
senior » inchangée) ; un 2e aidant, ou une adresse ayant déjà un compte,
passe encore par l'admin (`POST /api/admin/referents`). Le senior doit avoir
sa propre adresse e-mail, différente de celle de l'aidant. Tests :
`tests/validation-aidant.test.ts`.

## 2026-10-13 — Mot de passe oublié par lien e-mail

**Contexte.** Aucun parcours de réinitialisation n'existait : un sénior qui
oublie son mot de passe dépendait de l'admin. Bloquant pour le lancement.

**Choix.**
- Table `PasswordResetToken` séparée, pas de colonnes sur `User` : les routes
  qui renvoient un utilisateur retirent les champs sensibles un par un
  (`password`, `validationToken`…), une nouvelle colonne y aurait fuité.
- Seule l'empreinte SHA-256 du jeton est en base (jeton aléatoire 256 bits) :
  une fuite de la base ne donne aucun lien utilisable. bcrypt est inutile ici,
  le jeton n'est pas devinable comme un mot de passe.
- Lien valable 1 h, usage unique (consommation conditionnelle : deux
  soumissions simultanées, une seule passe), une nouvelle demande annule
  l'ancienne.
- Lien envoyé aux seuls comptes `ACTIVE` ; réponse identique dans tous les cas
  pour ne pas révéler quels e-mails sont inscrits.
- L'URL du lien vient de `BASE_URL` (`getBaseUrl` de `server/env.ts`), jamais
  des en-têtes de la requête : un en-tête `Host` falsifié enverrait sinon le
  jeton vers un site tiers (« reset poisoning »).
- Après réinitialisation, toutes les sessions du compte sont supprimées.

*Alternatives écartées* : mot de passe temporaire envoyé par e-mail (le mot de
passe circule en clair et reste valable) ; réinitialisation par l'admin seul
(charge manuelle, et l'admin connaîtrait le mot de passe).

**Non traité.** Les autres e-mails (relation acceptée, rencontre proposée…)
construisent encore leurs liens à partir des en-têtes de la requête
(`getBaseUrl(req)` dans `server/routes.ts`). Sans jeton secret, l'impact est
moindre, mais à aligner sur `BASE_URL`.

## 2026-10-13 — Un référent = un senior ; pas de recharge automatique ; plus d'abonnement

Décisions d'Audrey (revue de #16 et #17, ticket bobby#48).

**1 référent = 1 senior, pour l'instant.** Le modèle reste `User.linkedSeniorId`
(un seul senior par référent). `canBuyCredits(user)` vaut exactement
`creditOwnerId(user) !== null` (`shared/credits.ts`) : un référent sans senior
lié ne voit ni bouton ni phrase d'achat, et « Mes achats » lui dit de
contacter l'équipe. *Alternative écartée* : plusieurs seniors par référent
(table de liaison + choix du senior à l'achat) ; à revoir après le lancement
s'il y a de la demande.

**Pas de recharge automatique au lancement.** Une réservation refusée faute de
crédit (402 `INSUFFICIENT_CREDITS`, règle serveur inchangée) affiche « Vous
n'avez plus d'atelier disponible. » et, seulement à qui peut acheter, une
action « Acheter des ateliers » vers « Mes achats » ; au jeune : « Le senior
n'a plus d'atelier disponible. », sans achat (`insufficientCreditsNotice`).
*Alternative écartée* : recharge automatique (bobby#42, en attente).

**`subscriptionActive` n'est plus utilisé.** Lyannaj vend des crédits, pas un
abonnement : le champ n'est plus écrit (`createPayment`) ni affiché (admin). Il
reste en base. *Alternative écartée* : le supprimer maintenant — c'est une
migration, hors périmètre ; à faire dans une migration future réversible.

**« Mes achats » dans le menu.** Onglet du senior (`/mon-espace`) et du
référent (`/espace-referent`) qui ouvre la page existante `/mes-ateliers`
(pas de copie du contenu dans l'onglet : une seule page, un seul bouton
« Retour » vers l'espace d'origine).
Le 2026-10-13, l'onglet et le titre « Mes ateliers » ont été renommés
« Mes achats » à la demande d'Audrey (bobby#51) ; l'URL `/mes-ateliers` est
gardée pour ne casser aucun lien.

## 2026-10-13 — Forfaits nommés et page de vente `/forfaits`

**Décision.** `CreditOffer` gagne un champ `name` (Découverte, Essentiel,
Sérénité — provisoires). Trois offres : `pack-1` 18 €, `pack-5` 85 €,
`pack-10` 160 €. `shared/credit-offers.ts` reste la seule source : carte
d'achat, admin et page publique `/forfaits` lisent `CREDIT_OFFERS`.

**Raison.** Les id `pack-1` et `pack-5` sont conservés : le webhook relit
`metadata.offerId`, un id renommé ferait perdre les crédits d'un paiement en
cours. La page de vente ne décrit que des règles présentes dans le code
(`server/storage.ts`, `shared/credits.ts`) ; une règle ajoutée ou modifiée
côté serveur impose de relire `client/src/pages/forfaits.tsx`.

**Alternative écartée.** Prix et textes en base avec écran d'admin : inutile
tant que les prix changent rarement (un redéploiement suffit).

## 2026-10-12 — Relance des rencontres non clôturées : aux admins, une seule fois

**Contexte.** Les rencontres `PROPOSED`/`CONFIRMED` dont la date est passée
restaient bloquées (blocker #4). La première version de la relance écrivait
au sénior et au jeune « confirmez ou annulez », mais **seul un admin peut
marquer une rencontre réalisée** (`PATCH /api/interventions/:id/done` est
`requireAdmin`, et c'est elle qui débite le crédit) : les participants
recevaient une demande sans pouvoir y répondre.

**Décision — on relance les admins.** Pas de nouveau droit pour les
participants : laisser un sénior déclencher lui-même le débit de son crédit
est une décision métier sensible, non retenue. Une passe (toutes les 6h)
envoie à chaque admin actif **une** notification et **un** e-mail
récapitulatif (date, sénior, jeune), lien `/admin?tab=rencontres`.

**Décision — quand.** « En retard » = toujours `PROPOSED`/`CONFIRMED` **24h
après la fin** (début + durée), règle unique `shared/meeting-check.ts`
(`isMeetingOverdue`) utilisée par le job, le badge et le filtre « À traiter ».
Les boutons admin, eux, apparaissent dès la fin (`isMeetingEnded`) : le délai
de 24h ne concerne que la relance. Badge réservé aux admins.

**Décision — e-mails en une seule tentative.** Relance des rencontres : la
notification dans l'appli est la garantie (créée avec le marquage, dans une
transaction), l'e-mail est best effort. Rappel de feedback (e-mail seul) :
la rencontre est marquée dès qu'un destinataire a été servi ; si **tous**
les envois échouent (panne Brevo), personne n'a rien reçu et on retente à la
passe suivante, jusqu'à 7 jours après la rencontre (au-delà, abandon
journalisé : sinon une adresse définitivement invalide serait retentée sans
fin). Avant, un échec empêchait le marquage et le destinataire
servi recevait le même e-mail toutes les 6h, sans fin si l'autre adresse
était invalide.

**Processus côté équipe** : `docs/PROCESSUS-RENCONTRES.md`, à transmettre aux
administrateurs FEVES.

## 2026-10-12 — Crédits : réservation à la réservation, une seule rencontre gratuite

**Contexte.** Review avant mise en prod. Le contrôle à la création ne
vérifiait que `solde > 0` : avec 1 crédit, un senior pouvait prévoir 5
ateliers et finir à -4. La « première rencontre gratuite » était décidée par
le seul statut de la relation : deux rencontres courtes créées avant la
première validation passaient toutes deux sans contrôle. Enfin, deux
validations simultanées d'une même rencontre (double clic, deux admins)
débitaient deux crédits.

**Décision — les ateliers prévus réservent un crédit.** Crédits disponibles =
solde du `CreditLedger` − ateliers payants `PROPOSED`/`CONFIRMED`. Une
création exige au moins 1 crédit disponible. Le **débit reste à la
complétion** (règle du 2026-09-07 inchangée) ; annuler un atelier libère sa
réservation. Pas de nouvelle table : la réservation se déduit des rencontres
prévues, comme le solde se déduit du ledger. Le contrôle tourne dans la
transaction de création, sous un verrou advisory par senior
(`credits:<seniorId>`) : sans lui, des réservations simultanées sur des
jeunes différents consommaient le même dernier crédit (reproduit en test).

**Décision — une seule rencontre gratuite par relation, décidée à la
création et mémorisée.** Gratuite si la relation attend sa première
rencontre, si elle dure 30 min ou moins **et** s'il n'existe encore aucune
rencontre non annulée sur la relation (`isFreeMeeting`, `server/storage.ts`).
Le résultat est stocké dans `Intervention.isFree` (migration
`20261012120000_add_intervention_is_free`) : la réservation compte les
rencontres prévues non gratuites, le débit à la complétion lit le drapeau.
Recalculer à la complétion dépendait de l'ordre de clôture (une payante
clôturée avant la gratuite faisait passer la relation ACTIVE, et la gratuite
était débitée à son tour). Si la rencontre gratuite est annulée, le
drapeau passe à la plus ancienne rencontre courte encore prévue sur la
relation (`cancelIntervention`, même transaction), qui libère ainsi son
crédit réservé.

**Décision — clôture idempotente.** `completeIntervention` ne passe à
`COMPLETED_PENDING_FEEDBACK` que si la rencontre est encore `CONFIRMED`, et
`cancelIntervention` ne passe à `CANCELLED` que si elle est encore
`PROPOSED`/`CONFIRMED`, et `confirmIntervention` ne confirme qu'une rencontre
encore `PROPOSED` (mises à jour conditionnelles) ; sinon 409. Une rencontre
ne peut donc être ni débitée deux fois, ni annulée après débit, ni
reconfirmée après annulation.

**Conséquence.** Le solde négatif ne peut plus venir que d'un ajustement
admin après réservation ; l'alerte « Solde de crédits négatif » est conservée
pour ce cas.

## 2026-10-08 — NPS (recommandation du service) pour le financeur

**Contexte.** Le dossier SORTIR + (annexe 1) impose de systématiser le Net
Promoter Score : question « Recommanderiez-vous Lyannaj à votre entourage ? »
(0 à 10) + question qualitative « pourquoi cette note ? », puis lecture en
promoteurs / passifs / détracteurs. Rien n'existait : seule la note 1-5 étoiles
par rencontre (`Intervention.seniorRating`).

**Décision — table séparée `NpsResponse`, jamais de colonne sur
`Intervention`.** Le NPS mesure le service, pas une rencontre. Surtout : toute
colonne ajoutée à `Intervention` est sérialisée par les 3 routes à masquage de
feedback (`/api/meetings/history`, `/api/relations`, `/api/relations/:id`) et
fuirait vers le jeune si on oubliait de la masquer. Une table à part n'est lue
que par les routes NPS.

**Décision — qui répond, quand.** Seniors **et** référents (le référent paie
souvent pour le senior), jamais les jeunes (le NPS jeune mesure une autre
chose : la satisfaction du prestataire). Au plus une réponse par personne tous
les 90 jours (`NPS_COOLDOWN_DAYS`, évite la fatigue d'enquête), et seulement
après au moins une rencontre tenue (`COMPLETED` / `COMPLETED_PENDING_FEEDBACK`)
pour le senior concerné. Éligibilité décidée **côté serveur uniquement**
(`findNpsIneligibility`, `server/storage.ts`) ; le client ne fait que
masquer la carte. Création sous verrou advisory par utilisateur
(`pg_advisory_xact_lock`) : deux envois simultanés ne produisent qu'une ligne.

**Décision — seule la note brute est stockée.** Catégorie (0-6 détracteur,
7-8 passif, 9-10 promoteur) et score (`% promoteurs − % détracteurs`) sont
calculés par `shared/nps.ts`. Segments senior / référent affichés séparément :
deux populations différentes. Contraintes `CHECK` en base (note 0-10, rôle
senior/référent) car Prisma ne sait pas les exprimer et le chiffre part chez le
financeur.

**Décision — restitution : onglet admin + CSV pseudonymisé.** L'onglet
« Satisfaction » affiche le score avec **n** et un avertissement sous 30
réponses (un seul détracteur sur 10 réponses fait −10 points). Les noms y sont
visibles pour que l'équipe puisse rappeler un détracteur ; l'export CSV
(`;` + BOM pour Excel FR) n'en contient aucun — le financeur n'a pas à
identifier les personnes. Pas de rôle « financeur » (enum + gardes + tests de
permissions : trop pour un MVP).

**Compromis assumés.**
- Suppression d'un compte (décision du 2026-10-12) : la **note est conservée,
  anonyme** (`userId` passe à `NULL`, `onDelete: SetNull`) et le **motif libre
  est effacé** (`storage.deleteUser`, même transaction), car il peut identifier
  la personne. Ainsi un bilan déjà transmis au financeur reste reproductible.
  Une note seule, sans lien vers la personne ni texte, n'est plus une donnée
  personnelle. L'onglet admin affiche « Compte supprimé ».
- `GET /api/admin/nps` renvoie toutes les réponses de la période, sans
  pagination. Suffisant à l'échelle actuelle ; à revoir (GROUP BY + page) si
  les volumes grossissent.
- « Plus tard » est mémorisé en `localStorage` (par appareil, 14 jours) pour
  éviter une colonne `User` dans un MVP.
- Pas de rappel e-mail en V1 (déclencheur = carte sur le tableau de bord). À
  ajouter sur le modèle de `meeting-check-reminder.ts` si le taux de réponse
  est faible.
- Le texte du dossier collé s'arrêtait avant le détail des catégories de
  clients : les seuils sont ceux du NPS standard. À confirmer avec le texte
  complet du financeur.

## 2026-09-14 — Paiement en ligne des crédits via Stripe Checkout

**Contexte.** La décision du 2026-09-07 excluait Stripe du MVP (achat 100%
admin manuel). Revenu dessus : le parcours admin-only demandait un
aller-retour humain à chaque achat, non tenable au-delà de quelques seniors.

**Décision — provider abstrait, pas de couplage direct au SDK Stripe.**
`server/lib/payment-provider.ts` définit un contrat (`PaymentProvider`)
indépendant du prestataire ; `server/lib/stripe-provider.ts` l'implémente.
Routes et webhook n'importent jamais `stripe` directement — changer de
prestataire = nouvelle implémentation du contrat + changer l'export dans
`payment-provider.ts`.

**Décision — webhook idempotent, toujours 200 après signature valide.**
`POST /api/webhooks/payment` déduplique par `stripeSessionId` et renvoie 200
même en cas d'erreur métier post-validation, pour éviter que Stripe ne
retente indéfiniment un événement qu'on ne peut de toute façon pas traiter
différemment. Nécessite le body brut (`req.rawBody`, capturé dans
`server/app.ts`) pour la vérification de signature — jamais le body déjà
parsé en JSON.

**Le parcours admin manuel (`POST /api/admin/payments`) reste actif** en
parallèle, pour les cas où un aidant paie hors ligne.

**Non traité par ce changement** (voir `.agents/memory/blockers.md`) : le
solde crédit peut passer négatif si un admin valide deux interventions
`CONFIRMED` coup sur coup sur un solde à 1 — `completeIntervention` ne
revérifie pas le solde au moment du décompte, seule la création le bloque.

## 2026-09-07 — Crédits prépayés : 1 crédit = 1 atelier, décompte à la complétion

**Contexte.** La facturation était 100% manuelle et déclarative : un admin
saisit un `PaymentRecord` (montant + libellé) qui active juste un booléen
`subscriptionActive`, sans aucune notion de quantité ni de contrôle bloquant.
On passe à un modèle où le Senior (ou son aidant) achète un pack de N crédits,
1 crédit = 1 atelier consommé.

**Décision 1 — solde par Senior, historisé.** Le solde de crédits appartient
toujours au Senior, jamais à l'aidant/référent même quand c'est lui qui paie
(`linkedSeniorId` résolu côté route admin). Il est dérivé d'un historique
`CreditLedger` (achats, consommations, ajustements), pas d'un compteur brut,
pour rester justifiable en cas de litige aidant/senior.

**Décision 2 — décompte à la complétion, pas à la création.** Le crédit est
retiré au passage `CONFIRMED` → `COMPLETED_PENDING_FEEDBACK`
(`storage.completeIntervention`), le seul point de non-retour du cycle de vie
actuel (`CANCELLED` n'est plus possible après). Décrémenter plus tôt aurait
demandé une logique de remboursement en cas d'annulation.

**Décision 3 — première rencontre gratuite sous 30 minutes.** La toute
première rencontre d'une relation (`PENDING_FIRST_MEETING`) ne consomme pas de
crédit tant que sa durée prévue ne dépasse pas 30 minutes ; au-delà, elle est
traitée comme n'importe quelle rencontre suivante. Seule la durée **prévue** à
la création compte, jamais une durée réelle mesurée après coup.

**Décision 4 — blocage à la création, pas à la complétion.** Solde à 0 → 402
sur les trois chemins de création d'intervention, avec message et code
`INSUFFICIENT_CREDITS`. Un solde négatif au moment de la complétion (cas des
rencontres déjà engagées avant l'introduction du système) n'est pas bloqué :
il documente une dette plutôt que de figer une intervention déjà confirmée
sans porte de sortie.

**Pas de paiement en ligne.** L'achat reste un geste admin via le formulaire
`POST /api/admin/payments` existant, étendu d'un champ `credits` optionnel —
cohérent avec la cible (seniors peu digital-native, aidants souvent payeurs à
distance) et évite d'introduire Stripe/checkout pour ce MVP.

## 2026-08-13 — Historique des rencontres : endpoint unique et feedbacks cloisonnés

**Contexte.** Chaque rôle devait disposer d'un historique/récap des rencontres
(service, heures, personne rencontrée, date et heure, feedback). L'historique
existait déjà **quatre fois**, implémenté indépendamment dans `home.tsx`,
`teacher.tsx`, `referent.tsx` et `admin.tsx`, avec une couverture inégale :
seul l'admin avait l'export CSV, le référent n'affichait ni durée ni heure,
aucune vue ne montrait de total d'heures.

**Décision 1 — une seule source.** `GET /api/meetings/history` sert les cinq
rôles, avec `storage.getMeetingHistory(scope, filters)` côté données et
`client/src/components/meeting-history.tsx` côté rendu. Le périmètre dérive
**toujours** de `req.user` : `?userId=` est réservé à l'admin et au professeur
pour ses seuls élèves affiliés (403 sinon), et n'élargit jamais le périmètre.

**Décision 2 — visibilité des feedbacks au moindre privilège.** Jeune et sénior
ne voient que leur propre note et commentaire ; le référent voit celui de son
sénior affilié mais pas celui du jeune ; admin et professeur voient les deux.

Le masquage est fait **serveur, avant sérialisation** (`scopeFeedback` et
`scopeInterventionFeedback` dans `server/routes.ts`), pas par affichage
conditionnel : la réponse JSON ne doit pas transporter un commentaire que
l'appelant n'a pas le droit de lire.

Trois routes servent ces feedbacks et sont toutes filtrées :
`/api/meetings/history`, `/api/relations` et `/api/relations/:id`. Les deux
routes relations les renvoyaient en clair — ne filtrer que l'historique aurait
rendu la règle contournable en ouvrant la fiche relation. Conséquence assumée :
le sénior ne voit plus le commentaire du jeune sur la fiche relation, alors
qu'il le voyait avant.

**Notion de « service ».** C'est le champ `tasks` de l'intervention, soit les
ateliers de `shared/ateliers.ts`. Aucun champ `service` distinct n'a été
introduit : ce serait un doublon du modèle existant.

**Piège du récap.** `summary.byService` compte la durée entière d'une rencontre
pour *chacun* de ses ateliers. La somme par service dépasse donc légitimement
`totalMinutes` — ce sont des heures par service, pas une partition, d'où le
libellé « Heures par service ». Seuls les statuts `COMPLETED` et
`COMPLETED_PENDING_FEEDBACK` sont comptabilisés : une rencontre annulée ou
simplement proposée ne représente aucune heure passée.

**Pas de migration.** Les index existants (`Intervention @@index([relationId,
status])`, `Relation @@index([seniorId, status])` et `([juniorId, status])`)
couvrent ces accès.

## 2026-08-12 — Affichage des dates : heure Guadeloupe obligatoire

**Contexte.** Le développement se fait depuis la France métropolitaine
(Europe/Paris, avec changement d'heure), les utilisateurs sont en Guadeloupe
(UTC-4 fixe, sans changement d'heure), et le serveur Render tourne en UTC.
Trois fuseaux différents pour une même donnée.

**Problème.** L'heure des rencontres n'était pas affichée dans l'espace jeune.
L'ajouter avec `toLocaleTimeString` aurait rendu l'heure du navigateur : une
rencontre à 14h30 en Guadeloupe s'affichait 20h30 depuis Paris. Côté serveur
(notifications, e-mails), une rencontre à 21h heure Guadeloupe tombe le
lendemain 01h UTC — le mauvais **jour** était annoncé, pas seulement la
mauvaise heure.

**Décision.** `shared/dates.ts` est la source unique de formatage des dates
métier. Aucun appel `toLocaleDateString` / `toLocaleTimeString` sur
`scheduledDate`, `startAt` ou `endAt`, ni côté client ni côté serveur.

Helpers disponibles : `gpParts`, `fmtTime` ("14h30"), `fmtDayShort`,
`fmtDayLongMonth` ("mercredi 19 août"), `fmtDayLongMonthYear`,
`fmtDayNumeric` ("19/08/2026"), `gpDateTimeToUtc`. Le client y accède via
`client/src/lib/availability-format.ts` (simple ré-export).

**Le stockage n'était pas en cause** : les créneaux passent déjà par
`gpDateTimeToUtc`, `scheduledDate` est un instant UTC correct. Le correctif
portait uniquement sur l'affichage.

**Limite assumée.** L'offset UTC-4 est figé dans `GP_OFFSET_MS`. Ce code est
correct en Guadeloupe et faux partout où le DST s'applique. Toute extension
hors de l'archipel impose de passer à une implémentation à timezone
paramétrable (`Intl.DateTimeFormat` ou `date-fns-tz`).

**Hors périmètre.** Les dates purement administratives (`createdAt`,
`birthDate`, horodatage de la messagerie) restent en `toLocale*`. Même piège
si elles doivent un jour être exactes à l'heure près.
