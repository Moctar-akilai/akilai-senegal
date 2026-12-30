import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { COOKIE_LANGUE, langueDe, traduire, type Langue, type Variables } from "./langue";

// Langue de la personne connectée (pages et composants serveur).
export async function langueActuelle(): Promise<Langue> {
  const cookie = (await cookies()).get(COOKIE_LANGUE)?.value ?? null;
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    return langueDe(data.user, cookie);
  } catch {
    return langueDe(null, cookie);
  }
}

export async function traducteurServeur() {
  const langue = await langueActuelle();
  return { langue, t: (texte: string, vars?: Variables) => traduire(langue, texte, vars) };
}
