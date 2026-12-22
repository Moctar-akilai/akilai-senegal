import { redirect } from "next/navigation";

// Arrivée de la rubrique Restaurant : le menu.
export default function RestaurantPage() {
  redirect("/dashboard/restaurant/menu");
}
