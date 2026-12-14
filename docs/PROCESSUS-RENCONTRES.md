# Processus — clôture des rencontres

Pour : l'équipe administratrice FEVES qui gère Lyannaj au quotidien.

## Le principe

**Dans le cas normal, l'équipe n'a rien à faire.**

- Après la rencontre, le **sénior** (ou son **aidant**) appuie sur
  **« La rencontre a eu lieu »**.
- S'il ne le fait pas, la rencontre est **clôturée automatiquement 48 heures
  après sa fin**, à condition que le jeune l'ait confirmée.

Une rencontre clôturée **décompte un crédit** du sénior (sauf la toute
première rencontre gratuite) et déclenche la demande d'avis aux deux
participants. C'est la même chose quel que soit l'auteur de la clôture.

L'équipe garde le **contrôle a posteriori** : elle voit qui a clôturé
chaque rencontre et peut corriger.

## Le cycle d'une rencontre

1. **Proposée** : le sénior ou son aidant (ou un admin pour la première
   rencontre) demande **un atelier d'1 h** : 1 atelier = 1 crédit = 1 h =
   1 service. Pour plus de temps, il enchaîne un autre atelier. Seule
   exception : la première rencontre, offerte, dure 30 min.
2. **Confirmée** : le jeune accepte, après un message qui l'avertit qu'il ne
   pourra plus annuler (il est payé pour ces heures). Le sénior et ses aidants
   sont prévenus.
3. **La rencontre a lieu.**
4. **Clôture**, par la première de ces actions :
   - le sénior ou son aidant appuie sur **« La rencontre a eu lieu »**
     (le bouton apparaît dès la fin de la rencontre) ;
   - un admin clique **« Marquer réalisée »** dans *Admin → Rencontres* ;
   - sans action de personne, **48 heures après la fin**, la plateforme la
     clôture seule.

## Refus et annulation

- **Le jeune** peut **refuser** une demande tant qu'il ne l'a pas acceptée,
  avec un motif obligatoire. Le motif arrive **seulement** à l'équipe et à
  son professeur ; le sénior et l'aidant apprennent juste qu'il ne peut pas,
  et sont invités à proposer une autre date. **Une fois acceptée, le jeune ne
  peut plus annuler** : en cas d'empêchement exceptionnel, il prévient
  l'équipe, qui annule.
- **Le sénior ou son aidant** peut annuler une demande pas encore acceptée,
  puis une rencontre acceptée **jusqu'à 48 h avant** le début. Plus tard,
  seule l'équipe peut annuler.
- **L'équipe** peut toujours annuler (*Admin → Rencontres*).

Une rencontre refusée ou annulée ne décompte aucun crédit : le crédit mis de
côté est rendu. Dans l'historique, l'équipe voit **qui a refusé ou annulé,
quand et le motif**.

## Ce que l'équipe voit et peut corriger

Dans *Admin → onglet Rencontres*, chaque rencontre clôturée indique **qui
l'a clôturée et quand** :

- « Déclarée réalisée par le senior (nom) » ;
- « Déclarée réalisée par l'aidant (nom) » ;
- « Marquée réalisée par l'équipe (nom) » ;
- « Clôturée automatiquement (48 h après la fin, sans déclaration du senior) ».

Le bouton **« N'a pas eu lieu »** corrige une clôture à tort : la rencontre
passe « annulée » et **le crédit est rendu** au sénior. Le sénior et le jeune
sont prévenus.

À chaque passage de la clôture automatique, les administrateurs reçoivent
**une notification** « Rencontres clôturées automatiquement », avec le
nombre de rencontres concernées. Pas d'e-mail : c'est une information, pas
une action à faire.

## Heures des jeunes pour la paie : chaque début de mois

Les jeunes sont salariés : chaque rencontre **clôturée** est une heure payée.

À partir du **1er du mois**, pour le mois précédent (l'export est manuel, le
jour exact importe peu) :

1. Ouvrir *Admin → onglet Heures (paie)*. Le mois précédent est déjà choisi.
2. Si un encadré orange liste des rencontres « terminées mais pas encore
   clôturées » (elles ne sont pas comptées) : dans l'onglet Rencontres,
   vérifier avec le sénior, puis cliquer **« Marquer réalisée »** si elle a eu
   lieu, ou **« Annuler »** si le jeune n'est pas venu.
3. Revenir sur *Heures (paie)* : l'encadré a disparu. Cliquer
   **« Télécharger le CSV »** et l'envoyer au gestionnaire de paie.

Le fichier contient d'abord un **récapitulatif** (une ligne par jeune : total
des heures et nombre de rencontres, puis le total général), ensuite le
**détail** de chaque rencontre (jeune, date, atelier, sénior, durée), qui sert
de justificatif.

Pourquoi l'encadré apparaît surtout le 1er et le 2 : une rencontre se clôture
automatiquement 48 h après sa fin. Celles du 30 et du 31 ne le sont donc pas
encore.

Ne sont **jamais** comptées : les rencontres annulées, refusées, jamais
confirmées, ou déclarées **« N'a pas eu lieu »** (par exemple quand le sénior
signale que le jeune n'est pas venu ; le crédit lui est alors rendu).

Si une rencontre est déclarée « N'a pas eu lieu » **après** l'envoi du
fichier, prévenir le gestionnaire de paie à la main.

## Le seul cas où l'équipe doit agir : la rencontre jamais confirmée

Une rencontre restée **« proposée »** (le jeune n'a jamais confirmé) ne se
clôture pas seule : on ne sait pas si elle a eu lieu.

Si elle est **terminée depuis plus de 24 heures**, tous les administrateurs
actifs reçoivent :

- une **notification** « Rencontres à clôturer » ;
- un **e-mail récapitulatif** (date, sénior, jeune), avec un bouton qui
  ouvre l'onglet Rencontres.

Chaque rencontre n'est signalée **qu'une fois**. Elle reste ensuite visible
avec le badge rouge **« En retard »** et le filtre **« À traiter (N) »**.

Que faire :

1. Ouvrir *Admin → Rencontres*, filtre **« À traiter »**.
2. Vérifier avec le sénior ou le jeune si elle a eu lieu.
3. Cliquer **« Marquer réalisée »** (possible même sans confirmation du
   jeune) ou **« Annuler »**.

Tant qu'elle n'est pas traitée, le crédit du sénior reste **réservé** et les
participants ne peuvent pas donner leur avis.

---

*Côté technique : règles dans `shared/meeting-check.ts`, clôture dans
`server/lib/meeting-completion.ts`, clôture automatique dans
`server/lib/meeting-auto-complete.ts`, relance dans
`server/lib/meeting-check-reminder.ts`, annulation dans
`PATCH /api/interventions/:id/cancel` et `/decline`. Décisions dans
`docs/decisions.md` (2026-10-12, 2026-11-10, 2026-11-30).*
