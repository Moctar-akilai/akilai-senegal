"use client";

import { Bar, BarChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid, Cell, Legend } from "recharts";

const COULEUR_BARRE = "#4F9BD6"; // Bleu Akilai — accent
const COULEUR_GRILLE = "#DCE3EA"; // bordure
const COULEUR_AXE = "#555C67"; // texte secondaire

const PLAN_COULEURS: Record<string, string> = {
  Essentiel: "#C9D2DB", // bordure forte, neutre
  Croissance: "#4F9BD6", // Bleu Akilai
  Pro: "#0E1014", // Encre
};

export function MessagesBarChart({ data }: { data: { date: string; messages: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
        <CartesianGrid stroke={COULEUR_GRILLE} vertical={false} />
        <XAxis
          dataKey="date"
          tick={{ fill: COULEUR_AXE, fontSize: 11 }}
          axisLine={{ stroke: COULEUR_GRILLE }}
          tickLine={false}
          interval={4}
        />
        <YAxis
          allowDecimals={false}
          tick={{ fill: COULEUR_AXE, fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          width={28}
        />
        <Tooltip
          formatter={(valeur) => [`${valeur}`, "Messages"]}
          contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: COULEUR_GRILLE }}
        />
        <Bar dataKey="messages" fill={COULEUR_BARRE} radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function RepartitionPlansChart({ data }: { data: { plan: string; count: number }[] }) {
  if (data.length === 0) {
    return (
      <div className="flex h-[220px] items-center justify-center text-sm text-texte-secondaire">
        Aucun client pour l&apos;instant.
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={220}>
      <PieChart>
        <Pie
          data={data}
          dataKey="count"
          nameKey="plan"
          innerRadius={55}
          outerRadius={80}
          paddingAngle={data.length > 1 ? 3 : 0}
          stroke="#ffffff"
          strokeWidth={2}
        >
          {data.map((entree) => (
            <Cell key={entree.plan} fill={PLAN_COULEURS[entree.plan] ?? "#C9D2DB"} />
          ))}
        </Pie>
        <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: COULEUR_GRILLE }} />
        <Legend
          formatter={(valeur: string) => <span className="text-xs text-texte-secondaire">{valeur}</span>}
          iconType="circle"
          iconSize={8}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}
