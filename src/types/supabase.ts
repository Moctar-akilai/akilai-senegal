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
          delai_reprise_ia_minutes: number
          description: string | null
          gestionnaire_id: string
          id: string
          langue: string
          nom: string
          notifier_transfert_whatsapp: boolean
          numero_whatsapp: string | null
          outil_faq_actif: boolean
          outil_infos_pratiques_actif: boolean
          outil_prise_rdv_actif: boolean
          outil_transfert_humain_actif: boolean
          prompt: string
          statut: string
          sujets_sensibles: string[]
          ton: string
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delai_reprise_ia_minutes?: number
          description?: string | null
          gestionnaire_id: string
          id?: string
          langue?: string
          nom: string
          notifier_transfert_whatsapp?: boolean
          numero_whatsapp?: string | null
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          prompt?: string
          statut?: string
          sujets_sensibles?: string[]
          ton?: string
          type?: string
        }
        Update: {
          created_at?: string
          delai_reprise_ia_minutes?: number
          description?: string | null
          gestionnaire_id?: string
          id?: string
          langue?: string
          nom?: string
          notifier_transfert_whatsapp?: boolean
          numero_whatsapp?: string | null
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          prompt?: string
          statut?: string
          sujets_sensibles?: string[]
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
      campagnes: {
        Row: {
          channel_account_id: string | null
          created_at: string
          demarree_le: string | null
          gestionnaire_id: string
          id: string
          modele_id: string | null
          nb_cibles: number
          nb_echecs: number
          nb_envoyes: number
          nb_exclus: number
          nb_livres: number
          nb_lus: number
          nb_reponses: number
          nom: string
          programmee_le: string | null
          segment_id: string | null
          statut: string
          terminee_le: string | null
          updated_at: string
          variables: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          channel_account_id?: string | null
          created_at?: string
          demarree_le?: string | null
          gestionnaire_id: string
          id?: string
          modele_id?: string | null
          nb_cibles?: number
          nb_echecs?: number
          nb_envoyes?: number
          nb_exclus?: number
          nb_livres?: number
          nb_lus?: number
          nb_reponses?: number
          nom: string
          programmee_le?: string | null
          segment_id?: string | null
          statut?: string
          terminee_le?: string | null
          updated_at?: string
          variables?: NonNullable<Json>
        }
        Update: {
          channel_account_id?: string | null
          created_at?: string
          demarree_le?: string | null
          gestionnaire_id?: string
          id?: string
          modele_id?: string | null
          nb_cibles?: number
          nb_echecs?: number
          nb_envoyes?: number
          nb_exclus?: number
          nb_livres?: number
          nb_lus?: number
          nb_reponses?: number
          nom?: string
          programmee_le?: string | null
          segment_id?: string | null
          statut?: string
          terminee_le?: string | null
          updated_at?: string
          variables?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "campagnes_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campagnes_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campagnes_modele_id_fkey"
            columns: ["modele_id"]
            isOneToOne: false
            referencedRelation: "modeles_whatsapp"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campagnes_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "segments_contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_accounts: {
        Row: {
          alerte_surveillance: string | null
          alerte_surveillance_le: string | null
          automatisation_id: string | null
          canal: string
          created_at: string
          dernier_echo_meta_le: string | null
          dernier_entrant_social_le: string | null
          dernier_entrant_twilio_le: string | null
          derniere_erreur: string | null
          derniere_verification_le: string | null
          en_ligne_le: string | null
          etape: string
          fournisseur: string
          gestionnaire_id: string
          historique_progression: number | null
          historique_statut: string | null
          id: string
          ig_user_id: string | null
          ig_username: string | null
          jeton_chiffre: string | null
          jeton_expire_le: string | null
          jeton_invalide_le: string | null
          meta_abonnement_erreur: string | null
          meta_abonnement_le: string | null
          meta_connecte_le: string | null
          meta_deconnecte_le: string | null
          meta_diagnostic: Json | null
          meta_synchro_limite_le: string | null
          meta_user_id: string | null
          mode: string | null
          nom: string | null
          numero_e164: string | null
          numero_interne: boolean
          page_id: string | null
          phone_number_id: string | null
          repondre_commentaires: boolean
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
          alerte_surveillance?: string | null
          alerte_surveillance_le?: string | null
          automatisation_id?: string | null
          canal: string
          created_at?: string
          dernier_echo_meta_le?: string | null
          dernier_entrant_social_le?: string | null
          dernier_entrant_twilio_le?: string | null
          derniere_erreur?: string | null
          derniere_verification_le?: string | null
          en_ligne_le?: string | null
          etape?: string
          fournisseur: string
          gestionnaire_id: string
          historique_progression?: number | null
          historique_statut?: string | null
          id?: string
          ig_user_id?: string | null
          ig_username?: string | null
          jeton_chiffre?: string | null
          jeton_expire_le?: string | null
          jeton_invalide_le?: string | null
          meta_abonnement_erreur?: string | null
          meta_abonnement_le?: string | null
          meta_connecte_le?: string | null
          meta_deconnecte_le?: string | null
          meta_diagnostic?: Json | null
          meta_synchro_limite_le?: string | null
          meta_user_id?: string | null
          mode?: string | null
          nom?: string | null
          numero_e164?: string | null
          numero_interne?: boolean
          page_id?: string | null
          phone_number_id?: string | null
          repondre_commentaires?: boolean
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
          alerte_surveillance?: string | null
          alerte_surveillance_le?: string | null
          automatisation_id?: string | null
          canal?: string
          created_at?: string
          dernier_echo_meta_le?: string | null
          dernier_entrant_social_le?: string | null
          dernier_entrant_twilio_le?: string | null
          derniere_erreur?: string | null
          derniere_verification_le?: string | null
          en_ligne_le?: string | null
          etape?: string
          fournisseur?: string
          gestionnaire_id?: string
          historique_progression?: number | null
          historique_statut?: string | null
          id?: string
          ig_user_id?: string | null
          ig_username?: string | null
          jeton_chiffre?: string | null
          jeton_expire_le?: string | null
          jeton_invalide_le?: string | null
          meta_abonnement_erreur?: string | null
          meta_abonnement_le?: string | null
          meta_connecte_le?: string | null
          meta_deconnecte_le?: string | null
          meta_diagnostic?: Json | null
          meta_synchro_limite_le?: string | null
          meta_user_id?: string | null
          mode?: string | null
          nom?: string | null
          numero_e164?: string | null
          numero_interne?: boolean
          page_id?: string | null
          phone_number_id?: string | null
          repondre_commentaires?: boolean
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
      comments: {
        Row: {
          canal: string
          channel_account_id: string
          commentaire_id: string
          commentaire_le: string
          contact_id: string
          conversation_id: string
          created_at: string
          gestionnaire_id: string
          id: string
          ignore_ia: boolean
          parent_id: string | null
          publication_id: string
          reponse_privee_id: string | null
          reponse_privee_le: string | null
          reponse_publique_id: string | null
          reponse_publique_le: string | null
          texte: string | null
        }
        ComputedFields: never
        Insert: {
          canal: string
          channel_account_id: string
          commentaire_id: string
          commentaire_le?: string
          contact_id: string
          conversation_id: string
          created_at?: string
          gestionnaire_id: string
          id?: string
          ignore_ia?: boolean
          parent_id?: string | null
          publication_id: string
          reponse_privee_id?: string | null
          reponse_privee_le?: string | null
          reponse_publique_id?: string | null
          reponse_publique_le?: string | null
          texte?: string | null
        }
        Update: {
          canal?: string
          channel_account_id?: string
          commentaire_id?: string
          commentaire_le?: string
          contact_id?: string
          conversation_id?: string
          created_at?: string
          gestionnaire_id?: string
          id?: string
          ignore_ia?: boolean
          parent_id?: string | null
          publication_id?: string
          reponse_privee_id?: string | null
          reponse_privee_le?: string | null
          reponse_publique_id?: string | null
          reponse_publique_le?: string | null
          texte?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "comments_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      contacts: {
        Row: {
          canal_origine: string
          consentement_le: string | null
          consentement_marketing: string
          consentement_preuve: string | null
          consentement_source: string | null
          derniere_interaction: string
          email: string | null
          gestionnaire_id: string
          id: string
          identifiant_externe: string | null
          importe: boolean
          nom: string | null
          nom_utilisateur: string | null
          notes: string | null
          photo_url: string | null
          premiere_interaction: string
          statut: string
          telephone: string | null
        }
        ComputedFields: never
        Insert: {
          canal_origine?: string
          consentement_le?: string | null
          consentement_marketing?: string
          consentement_preuve?: string | null
          consentement_source?: string | null
          derniere_interaction?: string
          email?: string | null
          gestionnaire_id: string
          id?: string
          identifiant_externe?: string | null
          importe?: boolean
          nom?: string | null
          nom_utilisateur?: string | null
          notes?: string | null
          photo_url?: string | null
          premiere_interaction?: string
          statut?: string
          telephone?: string | null
        }
        Update: {
          canal_origine?: string
          consentement_le?: string | null
          consentement_marketing?: string
          consentement_preuve?: string | null
          consentement_source?: string | null
          derniere_interaction?: string
          email?: string | null
          gestionnaire_id?: string
          id?: string
          identifiant_externe?: string | null
          importe?: boolean
          nom?: string | null
          nom_utilisateur?: string | null
          notes?: string | null
          photo_url?: string | null
          premiere_interaction?: string
          statut?: string
          telephone?: string | null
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
      conversations: {
        Row: {
          assigne_a: string | null
          canal: string
          channel_account_id: string | null
          contact_id: string
          created_at: string
          dernier_entrant_le: string | null
          dernier_message_apercu: string | null
          dernier_message_le: string | null
          etiquettes: string[]
          gestionnaire_id: string
          ia_active: boolean
          ia_pause_le: string | null
          ia_pause_raison: string | null
          ia_reprise_prevue_le: string | null
          id: string
          non_lus: number
          publication_apercu: string | null
          publication_id: string | null
          publication_lien: string | null
          statut: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigne_a?: string | null
          canal: string
          channel_account_id?: string | null
          contact_id: string
          created_at?: string
          dernier_entrant_le?: string | null
          dernier_message_apercu?: string | null
          dernier_message_le?: string | null
          etiquettes?: string[]
          gestionnaire_id: string
          ia_active?: boolean
          ia_pause_le?: string | null
          ia_pause_raison?: string | null
          ia_reprise_prevue_le?: string | null
          id?: string
          non_lus?: number
          publication_apercu?: string | null
          publication_id?: string | null
          publication_lien?: string | null
          statut?: string
          updated_at?: string
        }
        Update: {
          assigne_a?: string | null
          canal?: string
          channel_account_id?: string | null
          contact_id?: string
          created_at?: string
          dernier_entrant_le?: string | null
          dernier_message_apercu?: string | null
          dernier_message_le?: string | null
          etiquettes?: string[]
          gestionnaire_id?: string
          ia_active?: boolean
          ia_pause_le?: string | null
          ia_pause_raison?: string | null
          ia_reprise_prevue_le?: string | null
          id?: string
          non_lus?: number
          publication_apercu?: string | null
          publication_id?: string | null
          publication_lien?: string | null
          statut?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_assigne_a_fkey"
            columns: ["assigne_a"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_gestionnaire_id_fkey"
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
      couts_messages: {
        Row: {
          canal: string
          categorie: string | null
          compte_twilio: string
          created_at: string
          devise: string | null
          fournisseur: string
          gestionnaire_id: string
          id: string
          identifiant_fournisseur: string
          message_id: string | null
          modele_id: string | null
          montant: number | null
          montant_estime: number | null
          nature: string
          releve_le: string | null
          statut: string
          tentatives: number
        }
        ComputedFields: never
        Insert: {
          canal?: string
          categorie?: string | null
          compte_twilio: string
          created_at?: string
          devise?: string | null
          fournisseur?: string
          gestionnaire_id: string
          id?: string
          identifiant_fournisseur: string
          message_id?: string | null
          modele_id?: string | null
          montant?: number | null
          montant_estime?: number | null
          nature: string
          releve_le?: string | null
          statut?: string
          tentatives?: number
        }
        Update: {
          canal?: string
          categorie?: string | null
          compte_twilio?: string
          created_at?: string
          devise?: string | null
          fournisseur?: string
          gestionnaire_id?: string
          id?: string
          identifiant_fournisseur?: string
          message_id?: string | null
          modele_id?: string | null
          montant?: number | null
          montant_estime?: number | null
          nature?: string
          releve_le?: string | null
          statut?: string
          tentatives?: number
        }
        Relationships: [
          {
            foreignKeyName: "couts_messages_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "couts_messages_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "couts_messages_modele_id_fkey"
            columns: ["modele_id"]
            isOneToOne: false
            referencedRelation: "modeles_whatsapp"
            referencedColumns: ["id"]
          },
        ]
      }
      demandes_suppression_meta: {
        Row: {
          bilan: NonNullable<Json>
          code: string
          id: string
          meta_user_empreinte: string
          recue_le: string
          statut: string
          terminee_le: string | null
        }
        ComputedFields: never
        Insert: {
          bilan?: NonNullable<Json>
          code: string
          id?: string
          meta_user_empreinte: string
          recue_le?: string
          statut?: string
          terminee_le?: string | null
        }
        Update: {
          bilan?: NonNullable<Json>
          code?: string
          id?: string
          meta_user_empreinte?: string
          recue_le?: string
          statut?: string
          terminee_le?: string | null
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
      envois_campagne: {
        Row: {
          campagne_id: string
          contact_id: string
          created_at: string
          envoye_le: string | null
          erreur: string | null
          gestionnaire_id: string
          id: string
          identifiant_fournisseur: string | null
          message_id: string | null
          motif_exclusion: string | null
          statut: string
        }
        ComputedFields: never
        Insert: {
          campagne_id: string
          contact_id: string
          created_at?: string
          envoye_le?: string | null
          erreur?: string | null
          gestionnaire_id: string
          id?: string
          identifiant_fournisseur?: string | null
          message_id?: string | null
          motif_exclusion?: string | null
          statut?: string
        }
        Update: {
          campagne_id?: string
          contact_id?: string
          created_at?: string
          envoye_le?: string | null
          erreur?: string | null
          gestionnaire_id?: string
          id?: string
          identifiant_fournisseur?: string | null
          message_id?: string | null
          motif_exclusion?: string | null
          statut?: string
        }
        Relationships: [
          {
            foreignKeyName: "envois_campagne_campagne_id_fkey"
            columns: ["campagne_id"]
            isOneToOne: false
            referencedRelation: "campagnes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_campagne_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_campagne_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_campagne_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      exclusions_whatsapp: {
        Row: {
          contact_id: string | null
          created_at: string
          gestionnaire_id: string
          id: string
          raison: string
          telephone: string
        }
        ComputedFields: never
        Insert: {
          contact_id?: string | null
          created_at?: string
          gestionnaire_id: string
          id?: string
          raison?: string
          telephone: string
        }
        Update: {
          contact_id?: string | null
          created_at?: string
          gestionnaire_id?: string
          id?: string
          raison?: string
          telephone?: string
        }
        Relationships: [
          {
            foreignKeyName: "exclusions_whatsapp_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exclusions_whatsapp_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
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
      messages: {
        Row: {
          ancien_id: string | null
          auteur: string
          canal: string
          contact_id: string
          contenu: string | null
          conversation_id: string
          created_at: string
          direction: string
          enregistre_le: string
          erreur_livraison: string | null
          gestionnaire_id: string
          id: string
          identifiant_fournisseur: string | null
          importe: boolean
          media_type: string | null
          media_url: string | null
          metadonnees: NonNullable<Json>
          statut_livraison: string | null
          transcription: string | null
          type: string
        }
        ComputedFields: never
        Insert: {
          ancien_id?: string | null
          auteur: string
          canal: string
          contact_id: string
          contenu?: string | null
          conversation_id: string
          created_at?: string
          direction: string
          enregistre_le?: string
          erreur_livraison?: string | null
          gestionnaire_id: string
          id?: string
          identifiant_fournisseur?: string | null
          importe?: boolean
          media_type?: string | null
          media_url?: string | null
          metadonnees?: NonNullable<Json>
          statut_livraison?: string | null
          transcription?: string | null
          type?: string
        }
        Update: {
          ancien_id?: string | null
          auteur?: string
          canal?: string
          contact_id?: string
          contenu?: string | null
          conversation_id?: string
          created_at?: string
          direction?: string
          enregistre_le?: string
          erreur_livraison?: string | null
          gestionnaire_id?: string
          id?: string
          identifiant_fournisseur?: string | null
          importe?: boolean
          media_type?: string | null
          media_url?: string | null
          metadonnees?: NonNullable<Json>
          statut_livraison?: string | null
          transcription?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_connexions_en_attente: {
        Row: {
          created_at: string
          expire_le: string
          gestionnaire_id: string
          id: string
          meta_user_id: string
          pages_chiffrees: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expire_le?: string
          gestionnaire_id: string
          id?: string
          meta_user_id: string
          pages_chiffrees: string
        }
        Update: {
          created_at?: string
          expire_le?: string
          gestionnaire_id?: string
          id?: string
          meta_user_id?: string
          pages_chiffrees?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_connexions_en_attente_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      modeles_whatsapp: {
        Row: {
          approuve_le: string | null
          boutons: NonNullable<Json>
          categorie: string
          categorie_meta: string | null
          channel_account_id: string
          corps: string
          created_at: string
          derniere_verification_le: string | null
          entete: string | null
          erreur: string | null
          gestionnaire_id: string
          id: string
          langue: string
          motif_refus: string | null
          nom: string
          origine: string
          pied: string | null
          soumis_le: string | null
          statut: string
          statut_le: string | null
          twilio_content_sid: string | null
          updated_at: string
          variables: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          approuve_le?: string | null
          boutons?: NonNullable<Json>
          categorie: string
          categorie_meta?: string | null
          channel_account_id: string
          corps: string
          created_at?: string
          derniere_verification_le?: string | null
          entete?: string | null
          erreur?: string | null
          gestionnaire_id: string
          id?: string
          langue?: string
          motif_refus?: string | null
          nom: string
          origine?: string
          pied?: string | null
          soumis_le?: string | null
          statut?: string
          statut_le?: string | null
          twilio_content_sid?: string | null
          updated_at?: string
          variables?: NonNullable<Json>
        }
        Update: {
          approuve_le?: string | null
          boutons?: NonNullable<Json>
          categorie?: string
          categorie_meta?: string | null
          channel_account_id?: string
          corps?: string
          created_at?: string
          derniere_verification_le?: string | null
          entete?: string | null
          erreur?: string | null
          gestionnaire_id?: string
          id?: string
          langue?: string
          motif_refus?: string | null
          nom?: string
          origine?: string
          pied?: string | null
          soumis_le?: string | null
          statut?: string
          statut_le?: string | null
          twilio_content_sid?: string | null
          updated_at?: string
          variables?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "modeles_whatsapp_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "modeles_whatsapp_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      notes_conversation: {
        Row: {
          auteur_id: string | null
          contenu: string
          conversation_id: string
          created_at: string
          gestionnaire_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          auteur_id?: string | null
          contenu: string
          conversation_id: string
          created_at?: string
          gestionnaire_id: string
          id?: string
        }
        Update: {
          auteur_id?: string | null
          contenu?: string
          conversation_id?: string
          created_at?: string
          gestionnaire_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_conversation_auteur_id_fkey"
            columns: ["auteur_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_conversation_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_conversation_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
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
      numeros_equipe_notification: {
        Row: {
          actif: boolean
          automatisation_id: string
          consentement_le: string
          created_at: string
          dernier_envoi_le: string | null
          dernier_test_le: string | null
          derniere_erreur: string | null
          gestionnaire_id: string
          id: string
          nom: string | null
          telephone: string
        }
        ComputedFields: never
        Insert: {
          actif?: boolean
          automatisation_id: string
          consentement_le: string
          created_at?: string
          dernier_envoi_le?: string | null
          dernier_test_le?: string | null
          derniere_erreur?: string | null
          gestionnaire_id: string
          id?: string
          nom?: string | null
          telephone: string
        }
        Update: {
          actif?: boolean
          automatisation_id?: string
          consentement_le?: string
          created_at?: string
          dernier_envoi_le?: string | null
          dernier_test_le?: string | null
          derniere_erreur?: string | null
          gestionnaire_id?: string
          id?: string
          nom?: string | null
          telephone?: string
        }
        Relationships: [
          {
            foreignKeyName: "numeros_equipe_notification_automatisation_id_fkey"
            columns: ["automatisation_id"]
            isOneToOne: false
            referencedRelation: "automatisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "numeros_equipe_notification_gestionnaire_id_fkey"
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
      segments_contacts: {
        Row: {
          created_at: string
          filtres: NonNullable<Json>
          gestionnaire_id: string
          id: string
          nom: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          filtres?: NonNullable<Json>
          gestionnaire_id: string
          id?: string
          nom: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          filtres?: NonNullable<Json>
          gestionnaire_id?: string
          id?: string
          nom?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "segments_contacts_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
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
      enregistrer_activite_conversation: {
        Args: {
          p_apercu: string
          p_conversation: string
          p_date: string
          p_entrant: boolean
        }
        Returns: undefined
      }
      evenements_webhook_a_reprendre: {
        Args: { p_limite?: number; p_max_tentatives?: number }
        Returns: string[]
      }
      migrer_conversations_whatsapp: {
        Args: Record<PropertyKey, never>
        Returns: Json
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
