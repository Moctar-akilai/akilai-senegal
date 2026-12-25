import { redirect } from "next/navigation";

// Les réponses rapides se gèrent désormais depuis la boîte de réception.
export default function AncienneAdresseReponsesRapides() {
  redirect("/dashboard/messages/reponses-rapides");
}
