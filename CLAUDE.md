# CLAUDE.md — Lyannaj (FEVES)

PWA de mise en relation seniors/jeunes en Guadeloupe (association FEVES). Voir
[global CLAUDE.md](~/.claude/CLAUDE.md) pour les règles générales (branches,
non-négociables, garde-fous). Ce fichier ne répète que ce qui est spécifique
à ce projet.

## Stack (vérifiée dans package.json)

- **Frontend**: React 18 + TypeScript, Vite 7, Tailwind CSS 3, Radix UI
  (shadcn), TanStack Query, react-hook-form + Zod, Wouter (routing),
  Framer Motion
- **Backend**: Node.js + Express 5 + TypeScript, exécuté via `tsx`, ESM natif
  (`"type": "module"`)
- **DB**: PostgreSQL sur Neon
- **ORM**: Prisma 7 (`@prisma/adapter-pg`) — pas Drizzle sur ce projet
- **Auth**: Passport.js (LocalStrategy) + bcryptjs + express-session
  (`connect-pg-simple`, sessions en base)
- **Paiement**: Mollie (API Payments en `fetch` direct, pas de SDK ; compte
  relié à Qonto) — crédits prépayés pour les ateliers
- **Email**: Brevo (API HTTP directe, pas de SDK)
- **Notifications**: web-push (VAPID) + SSE (`server/lib/sse.ts`) pour la
  messagerie temps réel
- **Fichiers**: multer (upload) + sharp (resize WebP) — photos stockées en
  base (`ProfilePhoto`), pas sur le filesystem Render (éphémère)
- **Tests**: Vitest + Supertest, base Postgres locale dédiée (`lyannaj_test`) ;
  Playwright (Chromium, ordinateur + mobile) dans `e2e/`, base `lyannaj_e2e_test`
  recréée à chaque lancement, port 5055, aucun `.env` lu
- **Build**: esbuild (bundle serveur) + Vite (client) — script custom
  `script/build.ts`
- **Déploiement**: Render (`build`/`start` dans package.json). Origine
  Replit encore visible (`.replit`, `replit.md`) mais plus la cible actuelle.

## Structure

```
client/src/        # SPA React (pages, components, hooks, lib)
server/            # Express: routes.ts (API), auth.ts, storage.ts (accès DB),
                    # lib/ (email, push, sse, mollie-provider, availability)
shared/            # Code partagé client/serveur: schema.ts (Zod), ateliers.ts,
                    # branding.ts, dates.ts, credit-offers.ts, availability.ts
prisma/            # schema.prisma + migrations/ (versionnées, pas de db push)
generated/prisma/  # Client Prisma généré — ne jamais modifier à la main
tests/             # Vitest + Supertest, un fichier par domaine
docs/              # ARCHITECTURE, API, DATABASE, DEPLOYMENT, SECURITY, decisions.md
.agents/memory/    # Mémoire projet (MEMORY.md + fichiers par sujet)
```

Alias TS : `@/*` → `client/src/*`, `@shared/*` → `shared/*`.

## Modèle de données (Prisma — 24 modèles)

User, ProfilePhoto, Category, UserCategory, Relation, Intervention,
Availability, AdminRecommendation, PaymentRecord, CreditLedger, Report,
Notification, NpsResponse, Favorite, Conversation, Message, PushSubscription,
TeacherStudent, TeacherComment, PasswordResetToken, InterventionCancellation,
JuniorDocument, JuniorDocumentFolder, JuniorPieceWaiver.

Le fichier `replit.md` à la racine décrit une version antérieure (Sprint 9,
avant Stripe/crédits) — ne pas s'y fier pour l'état actuel, il documente
l'historique. Source de vérité : `prisma/schema.prisma` et `docs/decisions.md`.

## Commandes

```bash
npm run dev        # serveur dev (tsx, NODE_ENV=development)
npm run build      # build prod (script/build.ts)
npm start          # lance dist/index.js (prod)
npm run check      # tsc --noEmit — doit rester à 0 erreur
npm test           # vitest run
npm run test:watch
npm run test:coverage  # couverture serveur (rapport dans coverage/)
npm run test:e2e   # navigateur (Playwright) — prépare sa propre base locale
npm run db:push    # prisma db push — NE PAS utiliser sur la base Neon avec données
```

## Règles spécifiques à ce projet

- **Migrations**: toujours via `prisma migrate` (diff + resolve baseline
  posée sur Neon), jamais `db push` ni `migrate dev` directement sur la base
  de données avec des données réelles. Toute migration doit être réversible
  (règle globale) — voir `prisma/migrations/`.
- **Dates métier**: `scheduledDate`, `startAt`, `endAt` passent uniquement par
  `shared/dates.ts` (`fmtTime`, `fmtDayLongMonth`, etc.). Jamais
  `toLocaleDateString`/`toLocaleTimeString` sur ces champs — le serveur est en
  UTC, les utilisateurs en Guadeloupe (UTC-4 fixe), le dev à Paris (DST). Les
  dates purement administratives (`createdAt`, `birthDate`) restent en
  `toLocale*`. Une heure de rencontre est **toujours une heure de Guadeloupe**, même
  saisie par l'admin en métropole : jamais de `datetime-local` envoyé brut
  ni de `new Date("2026-10-20T10:00")` ; on choisit un créneau du jeune
  (`gpDateTimeToUtc`). Le serveur refuse une date sans fuseau.
- **Feedback**: le masquage de visibilité (jeune/sénior ne voient que leur
  propre feedback, le référent voit celui du sénior seulement) se fait côté
  serveur avant sérialisation (`scopeFeedback` / `scopeInterventionFeedback`)
  — jamais par affichage conditionnel côté client. **Toute route qui renvoie
  une intervention doit passer par ce filtre** : aujourd'hui
  `/api/meetings/history`, `/api/relations`, `/api/relations/:id`,
  `/api/referent/relations`, `/api/interventions/pending-feedback` et la
  réponse de `POST /api/interventions/:id/feedback` (les 3 dernières
  fuyaient, corrigé le 2026-10-12, tests dans `feedback-visibility.test.ts`).
- **1 atelier = 1 crédit = 1 h = 1 service** (2026-12-14) : une demande porte
  exactement 1 atelier de `shared/ateliers.ts` et dure `WORKSHOP_MINUTES` (1 h) ;
  pour plus de temps on enchaîne une autre demande, pas de panier. Seule
  exception : la 1re rencontre offerte (30 min, 1 service, une par relation),
  vérifiée dans la transaction de création (`isValidWorkshopMinutes`). Ne
  jamais rouvrir un champ « durée » ni plusieurs services dans le formulaire.
  Les anciennes rencontres (45 min, plusieurs services) restent comptées telles
  quelles. Les tests qui ont besoin de rencontres atypiques les posent en
  base, pas via l'API ; `ATELIER_TEST` (tests/helpers.ts) = un atelier valide.
- **Refus / annulation** (2026-11-30) : le jeune refuse seulement avant
  d'accepter (`/decline`, motif obligatoire, lu par l'admin et le professeur
  **uniquement**) ; accepté = engagé, seul l'admin annule. Sénior/aidant :
  `PROPOSED`, ou `CONFIRMED` jusqu'à 48 h avant. Règles dans
  `shared/meeting-check.ts` ; trace dans la table `InterventionCancellation`,
  jamais en colonne d'`Intervention` (même raison que le NPS).
- **Crédits**: 1 crédit = 1 atelier, décompté à la complétion
  (`CONFIRMED` → `COMPLETED_PENDING_FEEDBACK`), pas à la création. Solde
  dérivé de `CreditLedger` (historique), jamais d'un compteur brut. Détail
  complet dans `docs/decisions.md`. Correction manuelle (ex. après un
  remboursement Mollie) : uniquement par une nouvelle ligne `ADJUSTMENT` via
  `POST /api/admin/credits/adjustments` (raison obligatoire, référence
  obligatoire après remboursement, jamais en dessous des crédits disponibles) ;
  `adminNote` et `externalReference` ne sont jamais renvoyés au senior.
- **Clôture des rencontres** (2026-11-10) : le senior ou son aidant déclare
  « La rencontre a eu lieu » ; sinon clôture automatique 48h après la fin
  (`CONFIRMED` seulement). Toute clôture passe par `closeMeeting`
  (`server/lib/meeting-completion.ts`), jamais par `completeIntervention`
  directement. L'admin contrôle après coup (qui a clôturé, « N'a pas eu
  lieu » rend le crédit). Process FEVES : `docs/PROCESSUS-RENCONTRES.md`.
- **Validation d'un jeune** : par son professeur, qui voit tout le profil.
  Valider rattache l'élève au compte `TEACHER` de l'adresse qui a reçu le
  lien (ou le crée sur la page) ; refuser suspend le compte. Admins notifiés
  en arrière-plan. Même principe que l'aidant : jamais d'adresse venant de la
  requête.
- **Photos**: stockées en base (table `ProfilePhoto`), converties en WebP
  800px, EXIF supprimé — jamais sur le filesystem (Render est éphémère).
- **Seed** (`prisma/seed.ts`): wipe destructif de la base. Toujours confirmer
  avant exécution, jamais sur une base contenant des données réelles.
- **Branding**: nom produit = "Lyannaj" (pas "liannaj"), centralisé dans
  `shared/branding.ts`. FEVES = l'association porteuse, Lyannaj = la
  plateforme ; e-mails signés Lyannaj, FEVES créditée en pied de page.
  Onglet, nom de la PWA (`manifest.json`) et notifications disent « Lyannaj ».
  Le favicon vient de l'icône d'appli (`icons/icon-512x512.png`), jamais celui
  de Replit (3 carrés orange, gabarit d'origine) : garde-fou
  `tests/identite-visuelle.test.ts`. Le service worker sert les `.png` depuis
  son cache d'abord : **tout changement d'icône impose de changer
  `CACHE_NAME` dans `client/public/sw.js`** (et `?v=` sur le lien du favicon),
  sinon les visiteurs existants gardent l'ancienne image.
- **Ateliers**: catégories d'intérêt = "ateliers", source unique
  `shared/ateliers.ts`.
- **Paiement**: jamais d'appel direct à l'API Mollie dans routes/webhook —
  passer par le contrat `server/lib/payment-provider.ts`
  (impl : `mollie-provider.ts`). Le webhook Mollie (`/api/webhooks/payment`)
  n'est **pas signé** (juste `id=tr_...`) : ne jamais croire son contenu,
  toujours relire le paiement chez Mollie (`getPayment`) avant de créditer.
  Crédit fait une seule fois par `recordPaidPurchase` (routes.ts), appelé par
  le webhook ET par la page de retour (`checkout-status`) ; l'unicité de
  `PaymentRecord.externalPaymentId` (colonne `stripeSessionId`, nom gardé
  pour éviter une migration) empêche le double crédit. L'interface d'achat (`/forfaits`) est écrite
  comme si le prestataire était branché (décision du 2026-10-20) : toujours
  un bouton « Acheter », jamais de « paiement pas encore ouvert » ni de
  « demander à l'équipe » pour acheter (seulement un bouton « Besoin d'aide ? »).
  Sans prestataire (dev/QA), `POST /api/credits/checkout` répond 503 et le
  bouton affiche ce message. L'admin peut toujours saisir un paiement hors ligne
  (onglet Paiements). Détail dans `docs/decisions.md`.
- **Rétractation** (obligatoire depuis le 19/06/2026, Code conso D221-5) :
  bouton « Renoncer au contrat ici » dans « Mes achats » pendant 14 jours
  (`shared/withdrawal.ts` = délai + calcul, source unique ; les CGV doivent
  rester alignées). Remboursement des crédits non utilisés au prix du forfait,
  intégral si l'achat n'a pas `earlyStartRequestedAt`. Case « utiliser mes
  crédits tout de suite » obligatoire à l'achat, jamais pré-cochée. Détail
  dans `docs/decisions.md`.
- **Compte aidant** (`REFERENT_SENIOR`, appelé « aidant » dans l'interface) :
  l'aidant l'ouvre lui-même depuis le lien de validation de l'inscription du
  senior (`POST /api/validate` + champ `aidant`), avec l'adresse qui a reçu
  le lien (`validatorEmail`) — jamais une adresse venant de la requête. Les
  autres cas passent par l'admin. Détail dans `docs/decisions.md`.
- **UI mobile/a11y** : couleur de marque via `bg-primary` / `text-primary` (jamais
  `bg-[#hex]` : `twMerge` retire `bg-primary` du `<Button>`), texte ≥ 12 px,
  cibles tactiles 44 px, `<img>` de photo de profil via `UserAvatar`. Garde-fous :
  `tests/accessibilite-mobile.test.ts`. Détail dans `docs/decisions.md`.
- **Confirmation d'adresse e-mail** (2026-11-30) : non bloquante. `User.emailVerifiedAt`
  (null = bandeau de rappel + badge admin, jamais de refus de connexion). Lien
  signé, non stocké (`server/lib/email-verification.ts`), confirmé par un clic
  sur `/confirmer-email` (POST), jamais par un GET. Aidant/prof créés depuis le
  lien de validation = confirmés d'office. Le sénior/jeune reçoit un e-mail à
  l'inscription et à l'ouverture du compte. Détail dans `docs/decisions.md`.
- **Pièces des jeunes** (2026-12-03) : déposées dans Lyannaj, envoyées
  directement dans le Drive partagé de FEVES (`server/lib/google-drive.ts`) —
  **jamais en base ni sur disque**, jamais réaffichées par Lyannaj. Liste
  provisoire unique : `shared/pieces.ts`. Lyannaj ne lit, ne liste ni ne
  supprime aucune pièce dans Drive (il lit seulement l'état de ses dossiers) ;
  la RH vérifie (onglet admin « Pièces ») et
  efface à la main les dossiers des comptes supprimés. Mise en place Google :
  `docs/GOOGLE-DRIVE-SETUP.md`. Détail dans `docs/decisions.md`.
- **E-mails de notification** (2026-12-08) : toute action qui attend une
  réponse ou une présence de quelqu'un (demande de relation, atelier demandé,
  1re rencontre à organiser, annulation, relation fermée, compte réactivé…)
  lui arrive **aussi par e-mail**, pas seulement en notification in-app — via
  `notifyMeetingUsers(..., email)` ou `notifyAdmins(..., { about })`. Table
  action → destinataires : `tests/emails-notifications.test.ts`. Les messages
  du chat restent en push seulement.
- **Heures des jeunes (paie)** : les jeunes sont salariés, une rencontre
  clôturée = heures payées. Onglet admin « Heures (paie) », export CSV manuel
  à partir du 1er ; les rencontres pas encore clôturées (clôture auto à 48 h)
  sont listées en alerte, non comptées. Ne compter que `COMPLETED_STATUSES`,
  par mois de Guadeloupe (`shared/paie.ts`). Détail dans `docs/decisions.md`.
- **Pièces des jeunes** (liste de la paie FEVES, 2026-12-09) : source unique
  `shared/pieces.ts`, fichiers dans le Drive de FEVES, jamais en base.
  N° de sécu = photo de la carte Vitale, **jamais un numéro saisi ni stocké** ;
  jamais « même n° que le parent » (chaque jeune a son propre NIR). La carte
  Vitale n'est pas une pièce d'identité. « Je n'ai pas cette pièce » réservé
  aux pièces `optional` (`JuniorPieceWaiver`). `User.birthPlace` obligatoire
  pour un jeune (DPAE) et retiré des profils publics (`sanitizeUserPublic` est
  une liste noire : tout nouveau champ personnel doit y être ajouté). Dates de
  contrat : chez la RH, jamais dans Lyannaj. Détail dans `docs/decisions.md`.
- **Suppression de compte** : jamais automatique. `POST /api/account/deletion-request`
  dépose une demande chez les admins (onglet Signalements) ; un humain supprime.
  La suppression garde les paiements (`buyerName`/`buyerEmail` figés, 10 ans)
  et les signalements (anonymes) : toute nouvelle FK vers `User` doit dire
  `onDelete` (sinon RESTRICT bloque la suppression). Test : `audit-parcours.test.ts`.
- **Profils entre senior et jeune** : jamais `sanitizeUserPublic` (liste noire)
  vers l'autre partie, toujours `counterpartProfile` / `relationSidesFor`
  (liste blanche) : pas d'e-mail, de date de naissance ni d'école ; nom en
  initiale tant que la relation n'est pas active.
- **Fermer une relation** passe par `storage.closeRelation` : annule les
  rencontres à venir et rend le crédit dans la même transaction.
- **NPS** (exigence du financeur): réponses dans `NpsResponse`, **jamais** en
  colonne d'`Intervention` (les routes à masquage de feedback la
  sérialiseraient). Éligibilité décidée côté serveur seulement (rôle senior /
  référent, rencontre tenue, 90 jours). Note 0 valide : ne jamais tester
  `score === 0` / `!score`. L'export CSV pour le financeur ne contient aucun
  nom ni e-mail. Détail dans `docs/decisions.md`.
- **Pages légales** (`client/src/pages/` : mentions, CGU, CGV, confidentialité) :
  chaque phrase doit rester vraie dans le code (qui annule, durées, hébergeurs).
  Identité FEVES, téléphone et médiateur dans `shared/branding.ts` (`null` =
  encadré « À compléter » visible). Base Neon en **us-east-1 (USA)**, pas en
  Europe : Render et Neon certifiés Data Privacy Framework. Jeunes = salariés
  FEVES en CDI intermittent. Inscription impossible sans la case CGU
  (`requireTermsAccepted`, vérifiée par le serveur). Aucune ressource externe
  dans `client/index.html` (police Inter auto-hébergée, test `aucun-tiers`).
- **Conservation automatique** : signalements traités et réponses NPS
  supprimés après 24 mois (`server/lib/retention.ts`, durées dans
  `shared/retention.ts`, affichées dans la politique). Les signalements
  `PAYMENT_NOT_CREDITED` ne sont jamais purgés.
- **Comptes inactifs (RGPD)** : 2 ans sans connexion → e-mail d'avertissement
  automatique (`server/lib/inactivity.ts`), puis 30 jours plus tard le compte
  est « à supprimer » dans l'onglet admin Inactivité. **Jamais de suppression
  automatique.** Seuils uniquement dans `shared/inactivity.ts` ; inactivité =
  `COALESCE(lastLoginAt, createdAt)`, prise sur tout le **foyer** (sénior +
  ses aidants : la connexion de l'un garde les autres) ; admins exclus. Détail dans
  `docs/decisions.md`.

## Skills — maintenir CLAUDE.md et la mémoire projet à jour

Ce fichier et `.agents/memory/` ne doivent pas dériver du code réel. Règles
de maintenance :

1. **Quand mettre à jour CLAUDE.md** (ce fichier) :
   - Changement de stack (nouvelle dépendance structurante, migration
     d'ORM/DB/déploiement) → mettre à jour la section Stack.
   - Nouveau modèle Prisma structurant, ou renommage de modèle → mettre à
     jour la section Modèle de données.
   - Nouvelle règle métier non-évidente qui a coûté un bug ou un
     aller-retour avec l'utilisateur → l'ajouter à "Règles spécifiques".
   - Ne jamais copier ici du contenu déjà exhaustif ailleurs (docs/API.md,
     docs/DATABASE.md) — renvoyer vers le fichier source, pas dupliquer.

2. **Quand écrire dans `.agents/memory/`** (mémoire projet, distincte de la
   mémoire globale `~/.claude/projects/.../memory/`) :
   - `docs/decisions.md` : une entrée par décision d'architecture, avec le
     **pourquoi** (contexte, alternatives écartées) — pas juste le quoi.
   - `.agents/memory/MEMORY.md` : index one-liner par fichier de mémoire
     projet, format `- [Titre](fichier.md) — résumé`.
   - Ne pas dupliquer ce qui est déjà dans git log/blame ou dans le code.

3. **Avant d'affirmer un fait sur ce projet** : vérifier dans le code
   (`package.json`, `prisma/schema.prisma`, fichier concerné), ne jamais
   se fier à `replit.md` (obsolète) ni à une mémoire ancienne sans la
   recouper avec l'état actuel du repo.

4. **Cadence** : à la fin d'une tâche qui change la stack, le schéma, ou
   une règle métier non-évidente, proposer spontanément la mise à jour de
   CLAUDE.md et/ou `docs/decisions.md` — ne pas attendre que l'utilisateur
   le demande.
