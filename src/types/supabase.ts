// Types générés depuis le schéma réel de la prod (projet Supabase « Akilai »,
// ref yzcrpwbnpgkyadnspvuo) le 8 décembre 2026, après la migration 023. Ne pas modifier à la main :
// régénérer avec
//   npx supabase gen types typescript --project-id yzcrpwbnpgkyadnspvuo > src/types/supabase.ts
// (puis remettre ce commentaire en tête).

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      abonnements: {
        Row: {
          created_at: string
          date_prochain_paiement: string
          date_signature: string
          gestionnaire_id: string
          id: string
          montant_mensuel: number
          sante_paiement: string
          statut_paiement: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date_prochain_paiement: string
          date_signature?: string
          gestionnaire_id: string
          id?: string
          montant_mensuel: number
          sante_paiement?: string
          statut_paiement?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          date_prochain_paiement?: string
          date_signature?: string
          gestionnaire_id?: string
          id?: string
          montant_mensuel?: number
          sante_paiement?: string
          statut_paiement?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "abonnements_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: true
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      automatisations: {
        Row: {
          created_at: string
          description: string | null
          gestionnaire_id: string
          id: string
          langue: string
          nom: string
          numero_whatsapp: string | null
          outil_faq_actif: boolean
          outil_infos_pratiques_actif: boolean
          outil_prise_rdv_actif: boolean
          outil_transfert_humain_actif: boolean
          prompt: string
          statut: string
          ton: string
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          gestionnaire_id: string
          id?: string
          langue?: string
          nom: string
          numero_whatsapp?: string | null
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          prompt?: string
          statut?: string
          ton?: string
          type?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          gestionnaire_id?: string
          id?: string
          langue?: string
          nom?: string
          numero_whatsapp?: string | null
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          prompt?: string
          statut?: string
          ton?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "automatisations_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_accounts: {
        Row: {
          automatisation_id: string | null
          canal: string
          created_at: string
          derniere_erreur: string | null
          derniere_verification_le: string | null
          en_ligne_le: string | null
          etape: string
          fournisseur: string
          gestionnaire_id: string
          historique_progression: number | null
          historique_statut: string | null
          id: string
          jeton_chiffre: string | null
          jeton_expire_le: string | null
          meta_abonnement_erreur: string | null
          meta_abonnement_le: string | null
          meta_connecte_le: string | null
          meta_deconnecte_le: string | null
          meta_diagnostic: Json | null
          meta_synchro_limite_le: string | null
          mode: string | null
          numero_e164: string | null
          phone_number_id: string | null
          sender_a_reenregistrer: boolean
          statut: string
          statut_fournisseur: string | null
          synchro_contacts_erreur: string | null
          synchro_contacts_le: string | null
          synchro_contacts_requete: string | null
          synchro_historique_erreur: string | null
          synchro_historique_le: string | null
          synchro_historique_requete: string | null
          synchro_prise_en_charge_le: string | null
          tentatives: number
          twilio_sender_sid: string | null
          twilio_sous_compte_sid: string | null
          updated_at: string
          waba_id: string | null
        }
        ComputedFields: never
        Insert: {
          automatisation_id?: string | null
          canal: string
          created_at?: string
          derniere_erreur?: string | null
          derniere_verification_le?: string | null
          en_ligne_le?: string | null
          etape?: string
          fournisseur: string
          gestionnaire_id: string
          historique_progression?: number | null
          historique_statut?: string | null
          id?: string
          jeton_chiffre?: string | null
          jeton_expire_le?: string | null
          meta_abonnement_erreur?: string | null
          meta_abonnement_le?: string | null
          meta_connecte_le?: string | null
          meta_deconnecte_le?: string | null
          meta_diagnostic?: Json | null
          meta_synchro_limite_le?: string | null
          mode?: string | null
          numero_e164?: string | null
          phone_number_id?: string | null
          sender_a_reenregistrer?: boolean
          statut?: string
          statut_fournisseur?: string | null
          synchro_contacts_erreur?: string | null
          synchro_contacts_le?: string | null
          synchro_contacts_requete?: string | null
          synchro_historique_erreur?: string | null
          synchro_historique_le?: string | null
          synchro_historique_requete?: string | null
          synchro_prise_en_charge_le?: string | null
          tentatives?: number
          twilio_sender_sid?: string | null
          twilio_sous_compte_sid?: string | null
          updated_at?: string
          waba_id?: string | null
        }
        Update: {
          automatisation_id?: string | null
          canal?: string
          created_at?: string
          derniere_erreur?: string | null
          derniere_verification_le?: string | null
          en_ligne_le?: string | null
          etape?: string
          fournisseur?: string
          gestionnaire_id?: string
          historique_progression?: number | null
          historique_statut?: string | null
          id?: string
          jeton_chiffre?: string | null
          jeton_expire_le?: string | null
          meta_abonnement_erreur?: string | null
          meta_abonnement_le?: string | null
          meta_connecte_le?: string | null
          meta_deconnecte_le?: string | null
          meta_diagnostic?: Json | null
          meta_synchro_limite_le?: string | null
          mode?: string | null
          numero_e164?: string | null
          phone_number_id?: string | null
          sender_a_reenregistrer?: boolean
          statut?: string
          statut_fournisseur?: string | null
          synchro_contacts_erreur?: string | null
          synchro_contacts_le?: string | null
          synchro_contacts_requete?: string | null
          synchro_historique_erreur?: string | null
          synchro_historique_le?: string | null
          synchro_historique_requete?: string | null
          synchro_prise_en_charge_le?: string | null
          tentatives?: number
          twilio_sender_sid?: string | null
          twilio_sous_compte_sid?: string | null
          updated_at?: string
          waba_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "channel_accounts_automatisation_id_fkey"
            columns: ["automatisation_id"]
            isOneToOne: false
            referencedRelation: "automatisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "channel_accounts_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      contacts: {
        Row: {
          derniere_interaction: string
          email: string | null
          gestionnaire_id: string
          id: string
          importe: boolean
          nom: string | null
          notes: string | null
          premiere_interaction: string
          statut: string
          telephone: string
        }
        ComputedFields: never
        Insert: {
          derniere_interaction?: string
          email?: string | null
          gestionnaire_id: string
          id?: string
          importe?: boolean
          nom?: string | null
          notes?: string | null
          premiere_interaction?: string
          statut?: string
          telephone: string
        }
        Update: {
          derniere_interaction?: string
          email?: string | null
          gestionnaire_id?: string
          id?: string
          importe?: boolean
          nom?: string | null
          notes?: string | null
          premiere_interaction?: string
          statut?: string
          telephone?: string
        }
        Relationships: [
          {
            foreignKeyName: "contacts_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations_whatsapp: {
        Row: {
          audio_url: string | null
          auteur: string | null
          contact_id: string
          contenu: string | null
          created_at: string
          direction: string
          erreur_livraison: string | null
          gestionnaire_id: string
          id: string
          identifiant_fournisseur: string | null
          importe: boolean
          statut_livraison: string | null
          type_message: string
        }
        ComputedFields: never
        Insert: {
          audio_url?: string | null
          auteur?: string | null
          contact_id: string
          contenu?: string | null
          created_at?: string
          direction: string
          erreur_livraison?: string | null
          gestionnaire_id: string
          id?: string
          identifiant_fournisseur?: string | null
          importe?: boolean
          statut_livraison?: string | null
          type_message?: string
        }
        Update: {
          audio_url?: string | null
          auteur?: string | null
          contact_id?: string
          contenu?: string | null
          created_at?: string
          direction?: string
          erreur_livraison?: string | null
          gestionnaire_id?: string
          id?: string
          identifiant_fournisseur?: string | null
          importe?: boolean
          statut_livraison?: string | null
          type_message?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_whatsapp_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_whatsapp_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      couts_infrastructure: {
        Row: {
          created_at: string
          id: string
          mois: string
          montant: number
          poste: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          mois: string
          montant: number
          poste: string
        }
        Update: {
          created_at?: string
          id?: string
          mois?: string
          montant?: number
          poste?: string
        }
        Relationships: []
      }
      depenses_acquisition: {
        Row: {
          mois: string
          montant: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          mois: string
          montant?: number
          updated_at?: string
        }
        Update: {
          mois?: string
          montant?: number
          updated_at?: string
        }
        Relationships: []
      }
      factures: {
        Row: {
          created_at: string
          date_echeance: string
          date_emission: string
          gestionnaire_id: string
          id: string
          montant: number
          numero: string
          pdf_chemin: string | null
          statut: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date_echeance: string
          date_emission?: string
          gestionnaire_id: string
          id?: string
          montant: number
          numero: string
          pdf_chemin?: string | null
          statut?: string
        }
        Update: {
          created_at?: string
          date_echeance?: string
          date_emission?: string
          gestionnaire_id?: string
          id?: string
          montant?: number
          numero?: string
          pdf_chemin?: string | null
          statut?: string
        }
        Relationships: [
          {
            foreignKeyName: "factures_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      integrations: {
        Row: {
          cle_api_chiffree: string | null
          config: Json | null
          connecte_le: string | null
          created_at: string
          derniere_verification: string | null
          fournisseur: string
          gestionnaire_id: string
          id: string
          message_erreur: string | null
          statut: string
        }
        ComputedFields: never
        Insert: {
          cle_api_chiffree?: string | null
          config?: Json | null
          connecte_le?: string | null
          created_at?: string
          derniere_verification?: string | null
          fournisseur: string
          gestionnaire_id: string
          id?: string
          message_erreur?: string | null
          statut?: string
        }
        Update: {
          cle_api_chiffree?: string | null
          config?: Json | null
          connecte_le?: string | null
          created_at?: string
          derniere_verification?: string | null
          fournisseur?: string
          gestionnaire_id?: string
          id?: string
          message_erreur?: string | null
          statut?: string
        }
        Relationships: [
          {
            foreignKeyName: "integrations_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          created_at: string
          email: string | null
          entreprise: string | null
          gestionnaire_id_converti: string | null
          id: string
          nom: string
          notes: string | null
          plan_estime: string | null
          raison_perte: string | null
          source: string | null
          statut: string
          telephone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          entreprise?: string | null
          gestionnaire_id_converti?: string | null
          id?: string
          nom: string
          notes?: string | null
          plan_estime?: string | null
          raison_perte?: string | null
          source?: string | null
          statut?: string
          telephone?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string | null
          entreprise?: string | null
          gestionnaire_id_converti?: string | null
          id?: string
          nom?: string
          notes?: string | null
          plan_estime?: string | null
          raison_perte?: string | null
          source?: string | null
          statut?: string
          telephone?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_gestionnaire_id_converti_fkey"
            columns: ["gestionnaire_id_converti"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          gestionnaire_id: string
          id: string
          lien: string | null
          lu: boolean
          message: string | null
          titre: string
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          gestionnaire_id: string
          id?: string
          lien?: string | null
          lu?: boolean
          message?: string | null
          titre: string
          type: string
        }
        Update: {
          created_at?: string
          gestionnaire_id?: string
          id?: string
          lien?: string | null
          lu?: boolean
          message?: string | null
          titre?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      parametres_compte: {
        Row: {
          assistant_nom: string
          assistant_prompt: string
          assistant_ton: string
          assistant_whatsapp_actif: boolean
          created_at: string
          crm_actif: string
          gestionnaire_id: string
          id: string
          langue: string
          limite_assistants: number
          outil_faq_actif: boolean
          outil_infos_pratiques_actif: boolean
          outil_prise_rdv_actif: boolean
          outil_transfert_humain_actif: boolean
          plan: string
          updated_at: string
          whatsapp_mode_connexion: string
          whatsapp_phone_number_id: string | null
          whatsapp_waba_id: string | null
        }
        ComputedFields: never
        Insert: {
          assistant_nom?: string
          assistant_prompt?: string
          assistant_ton?: string
          assistant_whatsapp_actif?: boolean
          created_at?: string
          crm_actif?: string
          gestionnaire_id: string
          id?: string
          langue?: string
          limite_assistants?: number
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          plan?: string
          updated_at?: string
          whatsapp_mode_connexion?: string
          whatsapp_phone_number_id?: string | null
          whatsapp_waba_id?: string | null
        }
        Update: {
          assistant_nom?: string
          assistant_prompt?: string
          assistant_ton?: string
          assistant_whatsapp_actif?: boolean
          created_at?: string
          crm_actif?: string
          gestionnaire_id?: string
          id?: string
          langue?: string
          limite_assistants?: number
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          plan?: string
          updated_at?: string
          whatsapp_mode_connexion?: string
          whatsapp_phone_number_id?: string | null
          whatsapp_waba_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "parametres_compte_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: true
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      profils: {
        Row: {
          created_at: string
          est_admin: boolean
          id: string
          nom: string
          notes: string | null
          telephone: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          est_admin?: boolean
          id: string
          nom: string
          notes?: string | null
          telephone: string
        }
        Update: {
          created_at?: string
          est_admin?: boolean
          id?: string
          nom?: string
          notes?: string | null
          telephone?: string
        }
        Relationships: []
      }
      programmations: {
        Row: {
          actif: boolean
          automatisation_id: string
          heure_debut: string
          heure_fin: string
          id: string
          jours_actifs: number[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actif?: boolean
          automatisation_id: string
          heure_debut?: string
          heure_fin?: string
          id?: string
          jours_actifs?: number[]
          updated_at?: string
        }
        Update: {
          actif?: boolean
          automatisation_id?: string
          heure_debut?: string
          heure_fin?: string
          id?: string
          jours_actifs?: number[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "programmations_automatisation_id_fkey"
            columns: ["automatisation_id"]
            isOneToOne: false
            referencedRelation: "automatisations"
            referencedColumns: ["id"]
          },
        ]
      }
      sous_comptes_twilio: {
        Row: {
          account_sid: string
          created_at: string
          gestionnaire_id: string
          nom_convivial: string
        }
        ComputedFields: never
        Insert: {
          account_sid: string
          created_at?: string
          gestionnaire_id: string
          nom_convivial: string
        }
        Update: {
          account_sid?: string
          created_at?: string
          gestionnaire_id?: string
          nom_convivial?: string
        }
        Relationships: [
          {
            foreignKeyName: "sous_comptes_twilio_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: true
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      ticket_messages: {
        Row: {
          auteur: string
          contenu: string
          created_at: string
          id: string
          ticket_id: string
        }
        ComputedFields: never
        Insert: {
          auteur: string
          contenu: string
          created_at?: string
          id?: string
          ticket_id: string
        }
        Update: {
          auteur?: string
          contenu?: string
          created_at?: string
          id?: string
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ticket_messages_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      tickets: {
        Row: {
          automatisation_id: string | null
          created_at: string
          description: string | null
          gestionnaire_id: string
          id: string
          lu_par_gestionnaire: boolean
          priorite: string
          statut: string
          titre: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          automatisation_id?: string | null
          created_at?: string
          description?: string | null
          gestionnaire_id: string
          id?: string
          lu_par_gestionnaire?: boolean
          priorite?: string
          statut?: string
          titre: string
          updated_at?: string
        }
        Update: {
          automatisation_id?: string | null
          created_at?: string
          description?: string | null
          gestionnaire_id?: string
          id?: string
          lu_par_gestionnaire?: boolean
          priorite?: string
          statut?: string
          titre?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tickets_automatisation_id_fkey"
            columns: ["automatisation_id"]
            isOneToOne: false
            referencedRelation: "automatisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tickets_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_events: {
        Row: {
          charge_utile: NonNullable<Json>
          compte_fournisseur: string | null
          derniere_erreur: string | null
          fournisseur: string
          id: string
          identifiant_fournisseur: string
          mis_a_jour_le: string
          recu_le: string
          statut: string
          tentatives: number
          traite_le: string | null
          type_evenement: string
        }
        ComputedFields: never
        Insert: {
          charge_utile: NonNullable<Json>
          compte_fournisseur?: string | null
          derniere_erreur?: string | null
          fournisseur: string
          id?: string
          identifiant_fournisseur: string
          mis_a_jour_le?: string
          recu_le?: string
          statut?: string
          tentatives?: number
          traite_le?: string | null
          type_evenement: string
        }
        Update: {
          charge_utile?: NonNullable<Json>
          compte_fournisseur?: string | null
          derniere_erreur?: string | null
          fournisseur?: string
          id?: string
          identifiant_fournisseur?: string
          mis_a_jour_le?: string
          recu_le?: string
          statut?: string
          tentatives?: number
          traite_le?: string | null
          type_evenement?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      evenements_webhook_a_reprendre: {
        Args: { p_limite?: number; p_max_tentatives?: number }
        Returns: string[]
      }
      reserver_evenement_webhook: {
        Args: { p_id: string; p_max_tentatives?: number }
        Returns: {
          charge_utile: NonNullable<Json>
          compte_fournisseur: string | null
          derniere_erreur: string | null
          fournisseur: string
          id: string
          identifiant_fournisseur: string
          mis_a_jour_le: string
          recu_le: string
          statut: string
          tentatives: number
          traite_le: string | null
          type_evenement: string
        }[]
        SetofOptions: {
          from: "*"
          to: "webhook_events"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      travail_whatsapp_en_attente: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      verifier_secret_reprise_webhooks: {
        Args: { p_secret: string }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
