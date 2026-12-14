import { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { AlertTriangle, Download, Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fmtDayNumeric, fmtTime, todayISO, MOIS_LONGS } from "@shared/dates";
import { AUTO_COMPLETE_HOURS } from "@shared/meeting-check";
import {
  MONTH_REGEX,
  formatHours,
  previousMonth,
  type PayrollReport,
} from "@shared/paie";

function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MOIS_LONGS[m - 1].toLowerCase()} ${y}`;
}

/**
 * Heures des jeunes (salariés) pour le gestionnaire de paie. Règles dans
 * shared/paie.ts : rencontres clôturées seulement, export manuel.
 */
export default function PaieTab() {
  const [month, setMonth] = useState(() => previousMonth(todayISO()));
  const monthValid = MONTH_REGEX.test(month);

  const { data: queried, isLoading, isError, isPlaceholderData } = useQuery<PayrollReport>({
    queryKey: ["/api/admin/payroll-hours", { month }],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/admin/payroll-hours?month=${month}`);
      return res.json();
    },
    enabled: monthValid,
    placeholderData: keepPreviousData,
  });
  // Never show or export another month's figures.
  const data = monthValid && queried?.month === month ? queried : undefined;
  const canExport = !!data && !isPlaceholderData && data.juniors.length > 0;
  const totalMinutes = data?.juniors.reduce((sum, j) => sum + j.totalMinutes, 0) ?? 0;

  // Une ligne par rencontre, puis une ligne de total par jeune.
  // Deux parties dans le même fichier (décision du 2026-12-14) :
  //  1. récapitulatif, une ligne par jeune : ce que saisit la paie ;
  //  2. détail des rencontres, justificatif. Le nom y est répété sur chaque
  //     ligne pour que le tri et le filtre d'Excel fonctionnent.
  function exportCSV() {
    if (!data) return;
    const meetingCount = data.juniors.reduce((sum, j) => sum + j.meetings.length, 0);
    const rows: string[][] = [
      [],
      ["Jeune", "Total des heures", "Nombre de rencontres"],
      ...data.juniors.map((j) => [j.juniorName, formatHours(j.totalMinutes), String(j.meetings.length)]),
      ["TOTAL", formatHours(totalMinutes), String(meetingCount)],
      [],
      ["Détail des rencontres"],
      ["Jeune", "Date", "Service", "Sénior", "Temps (h)"],
    ];
    for (const junior of data.juniors) {
      for (const m of junior.meetings) {
        rows.push([
          junior.juniorName,
          fmtDayNumeric(new Date(m.scheduledDate)),
          m.tasks.join(" / "),
          m.seniorName,
          formatHours(m.durationMinutes),
        ]);
      }
    }
    const title = `Heures des jeunes – ${monthLabel(data.month)}`;
    downloadCsv(`heures_jeunes_${data.month}.csv`, buildCsv([title], rows));
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 space-y-3">
          <p className="text-sm text-muted-foreground">
            Heures réalisées par chaque jeune, à envoyer au gestionnaire de paie à partir du{" "}
            <strong>1er du mois</strong> pour le mois précédent. Ne sont comptées que les rencontres clôturées. Une
            rencontre se clôture automatiquement {AUTO_COMPLETE_HOURS} h après sa fin : en début de mois, celles des
            derniers jours peuvent ne pas l'être encore. Elles sont alors listées ci-dessous, à traiter avant
            d'exporter.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="paie-mois">Mois</Label>
              <Input
                id="paie-mois"
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-48 min-h-11"
              />
            </div>
            <Button onClick={exportCSV} disabled={!canExport} className="min-h-11">
              <Download className="w-4 h-4 mr-1" />
              Télécharger le CSV
            </Button>
          </div>
        </CardContent>
      </Card>

      {!monthValid && <p className="text-sm text-destructive">Choisissez un mois.</p>}
      {isLoading && <Loader2 className="w-6 h-6 animate-spin mx-auto" aria-label="Chargement" />}
      {isError && <p className="text-sm text-destructive">Impossible de charger les heures.</p>}

      {data && data.notClosed.length > 0 && (
        <div role="alert" className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <div className="space-y-2">
            <p>
              {data.notClosed.length} rencontre{data.notClosed.length > 1 ? "s" : ""} de {monthLabel(data.month)}{" "}
              {data.notClosed.length > 1 ? "sont terminées mais pas encore clôturées" : "est terminée mais pas encore clôturée"}{" "}
              : non comptée{data.notClosed.length > 1 ? "s" : ""} dans l'export.
            </p>
            <ul className="list-disc pl-5 space-y-0.5" data-testid="list-paie-non-cloturees">
              {data.notClosed.map((m) => {
                const date = new Date(m.scheduledDate);
                return (
                  <li key={m.id}>
                    {fmtDayNumeric(date)} à {fmtTime(date)} · {m.juniorName} chez {m.seniorName} ·{" "}
                    {formatHours(m.durationMinutes)} h
                  </li>
                );
              })}
            </ul>
            <p>
              <strong>Avant d'exporter :</strong> dans l'onglet Rencontres, vérifiez avec le sénior, puis cliquez{" "}
              <strong>« Marquer réalisée »</strong> si elle a eu lieu, ou <strong>« Annuler »</strong> si le jeune
              n'est pas venu. Revenez ensuite ici pour télécharger le CSV.
            </p>
          </div>
        </div>
      )}

      {data && data.juniors.length === 0 && (
        <p className="text-sm text-muted-foreground">Aucune rencontre clôturée en {monthLabel(data.month)}.</p>
      )}

      {data && data.juniors.length > 0 && (
        <>
          <p className="text-sm">
            {monthLabel(data.month)} : {data.juniors.length} jeune{data.juniors.length > 1 ? "s" : ""},{" "}
            <strong>{formatHours(totalMinutes)} h</strong> au total.
          </p>
          {data.juniors.map((junior) => (
            <Card key={junior.juniorId}>
              <CardContent className="p-4">
                <div className="flex justify-between gap-2 font-medium">
                  <span>{junior.juniorName}</span>
                  <span>{formatHours(junior.totalMinutes)} h</span>
                </div>
                <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                  {junior.meetings.map((m) => (
                    <li key={m.id} className="flex flex-wrap gap-x-2">
                      <span>{fmtDayNumeric(new Date(m.scheduledDate))}</span>
                      <span>· {m.seniorName}</span>
                      <span>· {formatHours(m.durationMinutes)} h</span>
                      {m.tasks.length > 0 && <span className="w-full">{m.tasks.join(" / ")}</span>}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
