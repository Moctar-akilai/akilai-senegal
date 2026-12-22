"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Graphiques de la page Statistiques : une seule série, couleur d'accent de
// la charte (bleu Akilai, validé à 3:1 sur blanc), grille et axes discrets,
// textes aux couleurs de texte (jamais la couleur de la série).
const BLEU = "#4F9BD6";
const GRILLE = "#DCE3EA";
const AXE = "#555C67";

function jourCourt(iso: string) {
  const [, m, j] = iso.split("-").map(Number);
  return `${j}/${String(m).padStart(2, "0")}`;
}

function jourLong(iso: string) {
  const [a, m, j] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j)).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

// Messages reçus par jour (barres), avec infobulle au survol.
export function GraphiqueParJour({ serie, libelle }: { serie: { jour: string; valeur: number }[]; libelle: string }) {
  const intervalle = serie.length > 16 ? Math.ceil(serie.length / 8) - 1 : 0;
  return (
    <div className="h-56 w-full" role="img" aria-label={`${libelle} par jour`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={serie} margin={{ top: 8, right: 4, left: -16, bottom: 0 }} barCategoryGap={serie.length > 20 ? 2 : 6}>
          <CartesianGrid vertical={false} stroke={GRILLE} />
          <XAxis dataKey="jour" tickFormatter={jourCourt} interval={intervalle} tick={{ fill: AXE, fontSize: 11 }} axisLine={{ stroke: GRILLE }} tickLine={false} />
          <YAxis allowDecimals={false} tick={{ fill: AXE, fontSize: 11 }} axisLine={false} tickLine={false} width={40} />
          <Tooltip
            cursor={{ fill: "rgba(79,155,214,0.08)" }}
            formatter={(v) => [new Intl.NumberFormat("fr-FR").format(Number(v)), libelle]}
            labelFormatter={(l) => jourLong(String(l))}
            contentStyle={{ borderRadius: 8, border: `1px solid ${GRILLE}`, fontSize: 12, color: "#0E1014" }}
          />
          <Bar dataKey="valeur" fill={BLEU} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// Répartition (barres horizontales en HTML) : libellé et valeur en texte,
// largeur proportionnelle au maximum. Le détail exact est aussi au survol.
export function Repartition({ elements, unite }: { elements: { libelle: string; valeur: number }[]; unite?: string }) {
  const max = Math.max(1, ...elements.map((e) => e.valeur));
  const total = elements.reduce((s, e) => s + e.valeur, 0);
  return (
    <ul className="space-y-3">
      {elements.map((e) => {
        const pct = total > 0 ? Math.round((e.valeur / total) * 100) : 0;
        return (
          <li key={e.libelle} title={`${e.libelle} : ${new Intl.NumberFormat("fr-FR").format(e.valeur)}${unite ? ` ${unite}` : ""} (${pct} %)`}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-encre">{e.libelle}</span>
              <span className="shrink-0 tabular-nums text-texte-secondaire">
                {new Intl.NumberFormat("fr-FR").format(e.valeur)}
                {unite ? ` ${unite}` : ""} · {pct} %
              </span>
            </div>
            <div className="h-2 rounded-full bg-brume">
              <div className="h-2 rounded-full bg-bleu" style={{ width: `${Math.max(2, (e.valeur / max) * 100)}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// Heures de pointe (commandes reçues par heure, dans le fuseau de l'entreprise).
export function GraphiqueHeures({ heures, libelle }: { heures: number[]; libelle: string }) {
  const serie = heures.map((valeur, h) => ({ heure: `${String(h).padStart(2, "0")} h`, valeur }));
  return (
    <div className="h-48 w-full" role="img" aria-label={`${libelle} par heure`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={serie} margin={{ top: 8, right: 4, left: -16, bottom: 0 }} barCategoryGap={2}>
          <CartesianGrid vertical={false} stroke={GRILLE} />
          <XAxis dataKey="heure" interval={2} tick={{ fill: AXE, fontSize: 11 }} axisLine={{ stroke: GRILLE }} tickLine={false} />
          <YAxis allowDecimals={false} tick={{ fill: AXE, fontSize: 11 }} axisLine={false} tickLine={false} width={40} />
          <Tooltip
            cursor={{ fill: "rgba(79,155,214,0.08)" }}
            formatter={(v) => [new Intl.NumberFormat("fr-FR").format(Number(v)), libelle]}
            contentStyle={{ borderRadius: 8, border: `1px solid ${GRILLE}`, fontSize: 12, color: "#0E1014" }}
          />
          <Bar dataKey="valeur" fill={BLEU} radius={[4, 4, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
