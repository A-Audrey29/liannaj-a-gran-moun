import { PLATFORM_NAME, PLATFORM_TAGLINE, PLATFORM_ATTRIBUTION, ORGANIZATION_NAME, ORGANIZATION_LEGAL, CONTACT_EMAIL } from "../../shared/branding";

/**
 * Every value inserted into an email goes through this: names, comments and
 * messages are typed by users, and an unescaped `<a href=...>` in a first name
 * would become a working link inside a Lyannaj-branded email (phishing).
 */
export function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getValidationEmailHtml(
  validatorName: string | null,
  userName: string,
  validationUrl: string,
  /** Senior registration: the validator is the trusted person (aidant). */
  forAidant = false
): string {
  const roleLabel = forAidant
    ? "personne de confiance (son aidant)"
    : "professeur(e)";
  const aidantParagraph = forAidant
    ? `<p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
                En validant, vous pourrez aussi cr&eacute;er votre <strong>espace aidant</strong>&nbsp;: suivre ses rencontres, demander un atelier pour lui ou elle, payer ses forfaits et &eacute;crire &agrave; l'&eacute;quipe.
              </p>`
    : `<p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
                Vous verrez son profil complet (biographie, ateliers) avant de d&eacute;cider. En validant, l'&eacute;l&egrave;ve rejoint votre <strong>espace professeur</strong>, que vous pouvez cr&eacute;er au m&ecirc;me moment. Si ce n'est pas votre &eacute;l&egrave;ve, vous pourrez refuser.
              </p>`;
  const greeting = validatorName
    ? `Bonjour ${escapeHtml(validatorName)},`
    : "Bonjour,";

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Validation d'inscription ${PLATFORM_NAME}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8f4fc;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8f4fc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#e91e8c,#7c3aed);padding:28px 32px;text-align:center;">
              <h1 style="margin:0;color:#ffffff;font-size:26px;font-weight:700;letter-spacing:1px;">${PLATFORM_NAME}</h1>
              <p style="margin:6px 0 0;color:rgba(255,255,255,0.85);font-size:13px;">${PLATFORM_TAGLINE}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">${greeting}</p>
              <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
                Une nouvelle inscription est en attente de votre validation.
              </p>
              <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
                <strong>${escapeHtml(userName)}</strong> souhaite rejoindre ${PLATFORM_NAME} et vous a d&eacute;sign&eacute;(e) comme ${roleLabel}.
              </p>
              ${aidantParagraph}
              <p style="margin:0 0 24px;color:#1f1f1f;font-size:15px;line-height:1.6;">
                Cliquez sur le bouton ci-dessous pour valider son inscription&nbsp;:
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
                <tr>
                  <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
                    <a href="${escapeHtml(validationUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
                      Valider l'inscription
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 18px;color:#6b7280;font-size:13px;line-height:1.5;">
                Si le bouton ne fonctionne pas, copiez-collez le lien suivant dans votre navigateur&nbsp;:
              </p>
              <p style="margin:0 0 24px;word-break:break-all;color:#7c3aed;font-size:13px;line-height:1.5;">
                ${escapeHtml(validationUrl)}
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border-top:1px solid #e5e7eb;">
                <tr><td style="height:18px;"></td></tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f9fafb;padding:20px 32px;text-align:center;border-top:1px solid #e5e7eb;">
              <p style="margin:0;color:#9ca3af;font-size:12px;line-height:1.5;">
                Cet email a &eacute;t&eacute; envoy&eacute; automatiquement par la plateforme ${PLATFORM_NAME}.<br />
                ${PLATFORM_ATTRIBUTION}<br />
                Si vous n'&ecirc;tes pas concern&eacute;(e), veuillez ignorer ce message.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function emailWrapper(title: string, bodyContent: string): string {
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8f4fc;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8f4fc;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#e91e8c,#7c3aed);padding:28px 32px;text-align:center;">
              <h1 style="margin:0;color:#ffffff;font-size:26px;font-weight:700;letter-spacing:1px;">${PLATFORM_NAME}</h1>
              <p style="margin:6px 0 0;color:rgba(255,255,255,0.85);font-size:13px;">${PLATFORM_TAGLINE}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              ${bodyContent}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f9fafb;padding:20px 32px;text-align:center;border-top:1px solid #e5e7eb;">
              <p style="margin:0;color:#9ca3af;font-size:12px;line-height:1.5;">
                Cet email a &eacute;t&eacute; envoy&eacute; automatiquement par la plateforme ${PLATFORM_NAME}.<br />
                ${PLATFORM_ATTRIBUTION}<br />
                Si vous n'&ecirc;tes pas concern&eacute;(e), veuillez ignorer ce message.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function getRelationAcceptedEmailHtml(
  seniorName: string,
  juniorName: string,
  relationUrl: string
): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(seniorName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Bonne nouvelle ! Votre demande de relation avec <strong>${escapeHtml(juniorName)}</strong> a &eacute;t&eacute; accept&eacute;e.
    </p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Vous pouvez d&egrave;s maintenant planifier des rencontres ensemble sur la plateforme ${PLATFORM_NAME}.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(relationUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Voir ma relation
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Relation accept\u00e9e - ${PLATFORM_NAME}`, body);
}

export function getInterventionProposedEmailHtml(
  userName: string,
  date: string,
  location: string,
  relationUrl: string
): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Un atelier vous est demand&eacute; :
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background-color:#f8f4fc;border-radius:6px;padding:16px;">
      <tr>
        <td style="padding:8px 16px;">
          <p style="margin:0 0 8px;color:#7c3aed;font-size:13px;font-weight:600;text-transform:uppercase;">Date</p>
          <p style="margin:0;color:#1f1f1f;font-size:15px;font-weight:600;">${escapeHtml(date)}</p>
        </td>
      </tr>
      <tr>
        <td style="padding:8px 16px;">
          <p style="margin:0 0 8px;color:#7c3aed;font-size:13px;font-weight:600;text-transform:uppercase;">Lieu</p>
          <p style="margin:0;color:#1f1f1f;font-size:15px;font-weight:600;">${escapeHtml(location)}</p>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Connectez-vous pour confirmer cet atelier. En cas d'emp&ecirc;chement, &eacute;crivez &agrave; l'&eacute;quipe depuis le bouton Aide de votre espace.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(relationUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Voir l&rsquo;atelier
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Atelier demand\u00e9 - ${PLATFORM_NAME}`, body);
}

export function getInterventionConfirmedEmailHtml(
  userName: string,
  date: string,
  relationUrl: string
): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      La rencontre pr&eacute;vue le <strong>${escapeHtml(date)}</strong> a &eacute;t&eacute; confirm&eacute;e.
    </p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Tout est en ordre ! Rendez-vous le jour J.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(relationUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Voir les d&eacute;tails
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Rencontre confirm\u00e9e - ${PLATFORM_NAME}`, body);
}

/**
 * Plain notice about a meeting (refusal, cancellation, acceptance seen by an
 * aidant): a greeting, a few text paragraphs (escaped) and one button.
 */
export function getMeetingNoticeEmailHtml(
  userName: string,
  title: string,
  paragraphs: string[],
  buttonLabel: string,
  url: string
): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    ${paragraphs
      .map((p) => `<p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">${escapeHtml(p)}</p>`)
      .join("\n    ")}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            ${escapeHtml(buttonLabel)}
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`${title} - ${PLATFORM_NAME}`, body);
}

export function getNegativeCreditBalanceEmailHtml(
  userName: string,
  seniorName: string,
  balance: number,
  buyUrl: string
): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Le solde de cr&eacute;dits de <strong>${escapeHtml(seniorName)}</strong> est n&eacute;gatif
      (<strong>${balance}</strong>) suite &agrave; une rencontre r&eacute;alis&eacute;e.
    </p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Un rattrapage est n&eacute;cessaire pour continuer &agrave; organiser de nouvelles
      rencontres. Aucun nouvel atelier ne pourra &ecirc;tre demand&eacute; tant que
      le solde n'est pas r&eacute;gularis&eacute;.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(buyUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Acheter des ateliers
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Solde de crédits négatif - ${PLATFORM_NAME}`, body);
}

const P = 'style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;"';

/**
 * Model withdrawal form (annex to article R221-1 of the Code de la
 * consommation), adapted to a service. Must accompany the purchase
 * confirmation (L221-13).
 */
function withdrawalFormHtml(): string {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border:1px solid #d6c3ea;border-radius:6px;">
      <tr>
        <td style="padding:16px;color:#1f1f1f;font-size:14px;line-height:1.6;">
          <p style="margin:0 0 8px;font-weight:600;">Formulaire de r&eacute;tractation</p>
          <p style="margin:0 0 8px;">(Veuillez compl&eacute;ter et renvoyer le pr&eacute;sent formulaire uniquement si vous souhaitez vous r&eacute;tracter du contrat.)</p>
          <p style="margin:0 0 8px;">&Agrave; l'attention de ${escapeHtml(ORGANIZATION_NAME)}, ${escapeHtml(ORGANIZATION_LEGAL.address)}, ${escapeHtml(CONTACT_EMAIL)}&nbsp;:</p>
          <p style="margin:0 0 8px;">Je vous notifie par la pr&eacute;sente ma r&eacute;tractation du contrat portant sur la prestation de services ci-dessous&nbsp;:</p>
          <p style="margin:0;">Command&eacute; le&nbsp;:<br />Nom du consommateur&nbsp;:<br />Adresse du consommateur&nbsp;:<br />Signature du consommateur (uniquement en cas de notification sur papier)&nbsp;:<br />Date&nbsp;:</p>
        </td>
      </tr>
    </table>`;
}

export function getCreditPurchaseConfirmedEmailHtml(
  userName: string,
  offerLabel: string,
  newBalance: number,
  withdrawal: { deadlineLabel: string; withdrawUrl: string; earlyStartRequested: boolean }
): string {
  const costParagraph = withdrawal.earlyStartRequested
    ? `Vous avez demand&eacute; &agrave; pouvoir utiliser vos cr&eacute;dits avant la fin de ce d&eacute;lai. Si vous vous r&eacute;tractez, les ateliers d&eacute;j&agrave; r&eacute;alis&eacute;s restent dus, au prix de votre forfait&nbsp;; les cr&eacute;dits non utilis&eacute;s vous sont rembours&eacute;s.`
    : `Si vous vous r&eacute;tractez, la totalit&eacute; du prix vous est rembours&eacute;e.`;
  const body = `
    <p ${P}>Bonjour ${escapeHtml(userName)},</p>
    <p ${P}>
      Votre achat <strong>${escapeHtml(offerLabel)}</strong> a &eacute;t&eacute; confirm&eacute;.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background-color:#f8f4fc;border-radius:6px;">
      <tr>
        <td style="padding:16px;color:#1f1f1f;font-size:15px;">
          Nouveau solde : <strong>${newBalance} cr&eacute;dit${newBalance > 1 ? "s" : ""}</strong>
        </td>
      </tr>
    </table>
    <p ${P}>
      <strong>Droit de r&eacute;tractation</strong>&nbsp;: vous pouvez renoncer &agrave; cet achat, sans avoir &agrave; vous justifier, jusqu'au <strong>${escapeHtml(withdrawal.deadlineLabel)}</strong> inclus.
      Utilisez le bouton &laquo;&nbsp;Renoncer au contrat ici&nbsp;&raquo; de la page
      <a href="${escapeHtml(withdrawal.withdrawUrl)}" target="_blank" style="color:#7c3aed;">Mes achats</a>,
      ou renvoyez-nous le formulaire ci-dessous. ${costParagraph}
      Le remboursement est fait sous 14 jours, par le m&ecirc;me moyen de paiement.
    </p>
    ${withdrawalFormHtml()}
    <p ${P}>
      Merci de votre confiance !
    </p>`;
  return emailWrapper(`Confirmation d'achat - ${PLATFORM_NAME}`, body);
}

/** Acknowledgment of receipt of a withdrawal, on a durable medium (Code conso D221-5). */
export function getWithdrawalReceiptEmailHtml(params: {
  name: string;
  email: string;
  offerLabel: string;
  purchaseDateLabel: string;
  sentAtLabel: string;
  creditsRemoved: number;
  refundEuros: number;
}): string {
  const refund = params.refundEuros.toFixed(2).replace(".", ",");
  const body = `
    <p ${P}>Bonjour ${escapeHtml(params.name)},</p>
    <p ${P}>Nous avons bien re&ccedil;u votre r&eacute;tractation. Voici le contenu de votre d&eacute;claration&nbsp;:</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background-color:#f8f4fc;border-radius:6px;">
      <tr>
        <td style="padding:16px;color:#1f1f1f;font-size:15px;line-height:1.7;">
          Nom&nbsp;: <strong>${escapeHtml(params.name)}</strong><br />
          Contrat&nbsp;: <strong>${escapeHtml(params.offerLabel)}</strong>, achet&eacute; le ${escapeHtml(params.purchaseDateLabel)}<br />
          Adresse e-mail pour la r&eacute;ponse&nbsp;: ${escapeHtml(params.email)}<br />
          Envoy&eacute;e le&nbsp;: <strong>${escapeHtml(params.sentAtLabel)}</strong> (heure de Guadeloupe)
        </td>
      </tr>
    </table>
    <p ${P}>
      Cr&eacute;dits retir&eacute;s de votre solde&nbsp;: <strong>${params.creditsRemoved}</strong>.
      Montant qui vous sera rembours&eacute;&nbsp;: <strong>${refund}&nbsp;&euro;</strong>, sous 14 jours, par le m&ecirc;me moyen de paiement.
    </p>
    <p ${P}>Conservez cet e-mail&nbsp;: il vaut accus&eacute; de r&eacute;ception.</p>`;
  return emailWrapper(`Accusé de réception de votre rétractation - ${PLATFORM_NAME}`, body);
}

export function getFeedbackReminderEmailHtml(
  userName: string,
  interventionDate: string,
  feedbackUrl?: string
): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      La rencontre du <strong>${escapeHtml(interventionDate)}</strong> s'est termin&eacute;e il y a quelques jours.
    </p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Votre avis est pr&eacute;cieux ! Prenez quelques instants pour laisser un retour sur cette exp&eacute;rience.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(feedbackUrl || '#')}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Donner mon avis
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 18px;color:#6b7280;font-size:13px;line-height:1.5;">
      Ce retour aide &agrave; am&eacute;liorer la qualit&eacute; des &eacute;changes sur la plateforme ${PLATFORM_NAME}.
    </p>`;
  return emailWrapper(`Rappel : donnez votre avis - ${PLATFORM_NAME}`, body);
}

/** Relance des admins : rencontres terminées depuis plus de 24h, jamais clôturées. */
export function getMeetingCheckAdminEmailHtml(
  adminName: string,
  meetings: { date: string; seniorName: string; juniorName: string }[],
  adminUrl: string
): string {
  const rows = meetings
    .map(
      (m) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#1f1f1f;font-size:14px;">${escapeHtml(m.date)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#1f1f1f;font-size:14px;">${escapeHtml(m.seniorName)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#1f1f1f;font-size:14px;">${escapeHtml(m.juniorName)}</td>
      </tr>`
    )
    .join("");
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(adminName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Ces rencontres sont termin&eacute;es depuis plus de 24h mais n&rsquo;ont pas &eacute;t&eacute; cl&ocirc;tur&eacute;es.
      Merci de v&eacute;rifier avec les participants puis de les marquer <strong>r&eacute;alis&eacute;es</strong>
      (le cr&eacute;dit est alors d&eacute;compt&eacute; et le feedback demand&eacute;) ou <strong>annul&eacute;es</strong>.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border-collapse:collapse;">
      <tr>
        <th align="left" style="padding:8px 12px;color:#7c3aed;font-size:12px;text-transform:uppercase;">Date</th>
        <th align="left" style="padding:8px 12px;color:#7c3aed;font-size:12px;text-transform:uppercase;">S&eacute;nior</th>
        <th align="left" style="padding:8px 12px;color:#7c3aed;font-size:12px;text-transform:uppercase;">Jeune</th>
      </tr>${rows}
    </table>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(adminUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Cl&ocirc;turer les rencontres
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Rencontres à clôturer - ${PLATFORM_NAME}`, body);
}

export function getNewReportEmailHtml(
  adminName: string,
  reporterName: string,
  reason: string,
  message: string | null,
  adminUrl?: string
): string {
  const reasonLabels: Record<string, string> = {
    PERSON: "Problème avec une personne",
    QUESTION: "Question sur l'application",
    OTHER: "Autre chose",
  };
  const reasonLabel = reasonLabels[reason] ?? reason;
  const messageSection = message
    ? `<p style="margin:0 0 8px;color:#7c3aed;font-size:13px;font-weight:600;text-transform:uppercase;">Message</p>
       <p style="margin:0;color:#1f1f1f;font-size:15px;font-style:italic;">"${escapeHtml(message)}"</p>`
    : "";
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(adminName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Un utilisateur vient d&rsquo;envoyer un signalement via l&rsquo;onglet Aide.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background-color:#fff4f4;border-left:4px solid #dc4256;border-radius:6px;">
      <tr>
        <td style="padding:16px;">
          <p style="margin:0 0 8px;color:#dc4256;font-size:13px;font-weight:600;text-transform:uppercase;">Expéditeur</p>
          <p style="margin:0 0 16px;color:#1f1f1f;font-size:15px;font-weight:600;">${escapeHtml(reporterName)}</p>
          <p style="margin:0 0 8px;color:#dc4256;font-size:13px;font-weight:600;text-transform:uppercase;">Type</p>
          <p style="margin:0 0 16px;color:#1f1f1f;font-size:15px;">${escapeHtml(reasonLabel)}</p>
          ${messageSection}
        </td>
      </tr>
    </table>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#dc4256,#8b5cf6);">
          <a href="${escapeHtml(adminUrl || '#')}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Voir les signalements
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Nouveau signalement - ${PLATFORM_NAME}`, body);
}

export function getNewAdminNotificationEmailHtml(
  adminName: string,
  userName: string,
  eventDescription: string,
  adminUrl?: string
): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(adminName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Un nouvel &eacute;v&eacute;nement n&eacute;cessite votre attention :
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background-color:#f8f4fc;border-radius:6px;">
      <tr>
        <td style="padding:16px;">
          <p style="margin:0 0 8px;color:#7c3aed;font-size:13px;font-weight:600;text-transform:uppercase;">Utilisateur</p>
          <p style="margin:0 0 16px;color:#1f1f1f;font-size:15px;font-weight:600;">${escapeHtml(userName)}</p>
          <p style="margin:0 0 8px;color:#7c3aed;font-size:13px;font-weight:600;text-transform:uppercase;">&Eacute;v&eacute;nement</p>
          <p style="margin:0;color:#1f1f1f;font-size:15px;">${escapeHtml(eventDescription)}</p>
        </td>
      </tr>
    </table>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(adminUrl || '#')}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Acc&eacute;der au tableau de bord
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Notification admin - ${PLATFORM_NAME}`, body);
}

/** Lien "mot de passe oublié", valable 1 heure. */
export function getPasswordResetEmailHtml(userName: string, resetUrl: string): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Vous avez demand&eacute; &agrave; changer votre mot de passe ${PLATFORM_NAME}. Cliquez sur le bouton ci-dessous pour en choisir un nouveau.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(resetUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Choisir un nouveau mot de passe
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 18px;color:#6b7280;font-size:13px;line-height:1.5;">
      Ce lien est valable 1 heure et ne peut servir qu'une fois. Si vous n'&ecirc;tes pas &agrave; l'origine de cette demande, ignorez ce message : votre mot de passe actuel reste inchang&eacute;.
    </p>
    <p style="margin:0;color:#6b7280;font-size:12px;line-height:1.5;word-break:break-all;">
      ${escapeHtml(resetUrl)}
    </p>`;
  return emailWrapper(`Nouveau mot de passe - ${PLATFORM_NAME}`, body);
}

export function getAvailabilityEndingEmailHtml(
  firstName: string,
  lastDate: string,
  availabilityUrl: string
): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(firstName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Vos disponibilit&eacute;s sur ${escapeHtml(PLATFORM_NAME)} s&rsquo;arr&ecirc;tent le <strong>${escapeHtml(lastDate)}</strong>.
      Apr&egrave;s cette date, les s&eacute;niors ne pourront plus vous demander d&rsquo;atelier.
    </p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Un clic suffit pour prolonger le m&ecirc;me planning de quelques semaines.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(availabilityUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">
            Prolonger mes disponibilit&eacute;s
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Vos disponibilités se terminent bientôt - ${PLATFORM_NAME}`, body);
}

/**
 * To the person who registered (senior, junior) or to an account asking for
 * a new link: proves the address is theirs. Also says what happens next.
 */
export function getEmailConfirmationHtml(
  userName: string,
  confirmUrl: string,
  /** Registration still waiting for the aidant / teacher. */
  pendingValidator: "aidant" | "professeur" | null,
): string {
  const next = pendingValidator
    ? `<p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Votre inscription a bien &eacute;t&eacute; re&ccedil;ue. Elle doit encore &ecirc;tre valid&eacute;e par ${pendingValidator === "aidant" ? "votre personne de confiance" : "votre professeur(e)"}, qui a re&ccedil;u un e-mail. Vous recevrez un message d&egrave;s que votre compte sera ouvert.
    </p>`
    : "";
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    ${next}
    <p style="margin:0 0 24px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Merci de confirmer que cette adresse e-mail est bien la v&ocirc;tre&nbsp;: c'est l&agrave; que nous vous pr&eacute;viendrons de vos rencontres et que vous pourrez retrouver votre mot de passe.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 24px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(confirmUrl)}" target="_blank" style="display:inline-block;padding:14px 32px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;border-radius:6px;">
            Confirmer mon adresse e-mail
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0;color:#6b7280;font-size:13px;line-height:1.6;">
      Ce lien est valable 30 jours. Si vous n'&ecirc;tes pas &agrave; l'origine de cette inscription, ignorez ce message.
    </p>`;
  return emailWrapper(`Confirmez votre adresse e-mail - ${PLATFORM_NAME}`, body);
}

/**
 * To the senior / junior: the aidant, the teacher or FEVES validated the
 * registration. A junior also gets the next step: the documents FEVES needs
 * for the contract (`piecesUrl`), with the button leading straight there.
 */
export function getAccountActivatedEmailHtml(userName: string, loginUrl: string, piecesUrl?: string): string {
  const nextStep = piecesUrl
    ? `
    <p style="margin:0 0 24px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      <strong>Prochaine &eacute;tape&nbsp;:</strong> d&eacute;posez les pi&egrave;ces dont l'association ${escapeHtml(ORGANIZATION_NAME)} a besoin pour votre contrat (pi&egrave;ce d'identit&eacute;, carte Vitale, et pour les mineurs l'autorisation parentale). Une photo nette avec votre t&eacute;l&eacute;phone suffit.
    </p>`
    : "";
  const button = piecesUrl ? { url: piecesUrl, label: "D&eacute;poser mes pi&egrave;ces" } : { url: loginUrl, label: "Me connecter" };
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    <p style="margin:0 0 24px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      Bonne nouvelle&nbsp;: votre inscription sur ${PLATFORM_NAME} a &eacute;t&eacute; valid&eacute;e. Votre compte est ouvert, vous pouvez vous connecter avec l'adresse e-mail et le mot de passe choisis &agrave; l'inscription.
    </p>${nextStep}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 8px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(button.url)}" target="_blank" style="display:inline-block;padding:14px 32px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;border-radius:6px;">
            ${button.label}
          </a>
        </td>
      </tr>
    </table>`;
  return emailWrapper(`Votre compte est ouvert - ${PLATFORM_NAME}`, body);
}

/** To the junior: the address they gave refused to validate their registration. */
export function getRegistrationRefusedEmailHtml(userName: string, contactEmail: string): string {
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      La personne dont vous avez donn&eacute; l'adresse n'a pas valid&eacute; votre inscription sur ${PLATFORM_NAME}. Votre compte n'est donc pas ouvert.
    </p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:15px;line-height:1.6;">
      S'il s'agit d'une erreur (mauvaise adresse, autre professeur), &eacute;crivez &agrave; l'&eacute;quipe&nbsp;: <a href="mailto:${escapeHtml(contactEmail)}" style="color:#7c3aed;">${escapeHtml(contactEmail)}</a>.
    </p>`;
  return emailWrapper(`Inscription non validée - ${PLATFORM_NAME}`, body);
}

/**
 * Avertissement d'inactivité (RGPD). Le compte n'est jamais supprimé
 * automatiquement : on dit seulement que l'équipe pourra le faire.
 */
export function getInactivityWarningEmailHtml(
  userName: string,
  loginUrl: string,
  years: number,
  graceDays: number,
  /** Other members of the household (senior / aidants): one login keeps all. */
  householdNames: string[] = []
): string {
  const household = householdNames.length
    ? `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:16px;line-height:1.6;">
      Votre compte est li&eacute; &agrave; celui de ${householdNames.map((n) => `<strong>${escapeHtml(n)}</strong>`).join(", ")} :
      il suffit que l&rsquo;un de vous se connecte pour garder les comptes.
    </p>`
    : "";
  const body = `
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:16px;line-height:1.6;">Bonjour ${escapeHtml(userName)},</p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:16px;line-height:1.6;">
      Votre compte ${PLATFORM_NAME} n&rsquo;a pas &eacute;t&eacute; utilis&eacute; depuis plus de ${escapeHtml(years)} ans.
    </p>
    <p style="margin:0 0 18px;color:#1f1f1f;font-size:16px;line-height:1.6;">
      Si vous souhaitez le garder, il vous suffit de vous <strong>connecter dans les ${escapeHtml(graceDays)} jours</strong>.
      Sinon, l&rsquo;&eacute;quipe pourra supprimer votre compte et vos donn&eacute;es personnelles.
    </p>${household}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 28px;">
      <tr>
        <td align="center" style="border-radius:6px;background:linear-gradient(135deg,#e91e8c,#7c3aed);">
          <a href="${escapeHtml(loginUrl)}" target="_blank" style="display:inline-block;padding:14px 36px;color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;border-radius:6px;">
            Me connecter
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0;color:#6b7280;font-size:13px;line-height:1.5;">
      Si vous ne souhaitez plus utiliser ${PLATFORM_NAME}, vous n&rsquo;avez rien &agrave; faire.
    </p>`;
  return emailWrapper(`Votre compte est inactif - ${PLATFORM_NAME}`, body);
}
