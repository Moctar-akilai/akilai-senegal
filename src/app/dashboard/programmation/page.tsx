import { redirect } from "next/navigation";

// Ancienne « Programmation » par assistant : remplacée par les horaires
// d'ouverture de l'entreprise (migration 043).
export default function ProgrammationPage() {
  redirect("/dashboard/assistants/horaires");
}
