"use client";

import { useState } from "react";
import { initiales } from "./format";

// Photo de profil du contact (Messenger, Instagram : URL donnée par Meta,
// gardée dans contacts.photo_url), sinon ses initiales. L'URL de Meta
// expire : si l'image ne charge plus, les initiales reviennent.
export function AvatarContact({ nom, photo, classe }: { nom: string; photo: string | null | undefined; classe: string }) {
  const [echec, setEchec] = useState(false);
  const url = photo && photo.startsWith("https://") && !echec ? photo : null;
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-brume font-semibold text-encre ${classe}`}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- image hébergée par Meta, URL signée
        <img src={url} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" onError={() => setEchec(true)} />
      ) : (
        initiales(nom) || "?"
      )}
    </span>
  );
}
