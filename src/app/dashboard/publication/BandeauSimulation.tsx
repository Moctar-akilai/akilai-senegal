import { FlaskConical } from "lucide-react";

// Bandeau toujours visible quand les connecteurs de publication sont en
// simulation (compte admin ou de test seulement) : rien ne part vraiment.
export function BandeauSimulation() {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-attention bg-attention-pastel p-3 text-sm text-attention-pastel-texte" role="status">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
      <p>
        <strong>Mode simulation.</strong> Les publications ne partent sur aucun réseau : elles sont marquées « publiées (simulation) » avec un faux
        lien. Réservé aux comptes admin et de test.
      </p>
    </div>
  );
}
