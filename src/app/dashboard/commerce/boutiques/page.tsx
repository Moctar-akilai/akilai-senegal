import { redirect } from "next/navigation";

// Ancienne adresse : les boutiques sont le premier onglet des Réglages.
export default function BoutiquesPage() {
  redirect("/dashboard/commerce/reglages?vue=boutiques");
}
