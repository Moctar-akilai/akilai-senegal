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
      adresses_entreprise: {
        Row: {
          adresse: string
          contenus_localisation: NonNullable<Json>
          created_at: string
          gestionnaire_id: string
          id: string
          latitude: number | null
          lien_maps: string
          longitude: number | null
          nom: string
          position: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          adresse: string
          contenus_localisation?: NonNullable<Json>
          created_at?: string
          gestionnaire_id: string
          id?: string
          latitude?: number | null
          lien_maps: string
          longitude?: number | null
          nom: string
          position?: number
          updated_at?: string
        }
        Update: {
          adresse?: string
          contenus_localisation?: NonNullable<Json>
          created_at?: string
          gestionnaire_id?: string
          id?: string
          latitude?: number | null
          lien_maps?: string
          longitude?: number | null
          nom?: string
          position?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "adresses_entreprise_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      automatisations: {
        Row: {
          collaboration_active: boolean
          collaboration_description: string | null
          created_at: string
          delai_reprise_ia_minutes: number
          description: string | null
          gestionnaire_id: string
          id: string
          langue: string
          metier_applique_le: string | null
          metier_code: string | null
          metier_propose_le: string | null
          metier_version: number | null
          nom: string
          notifier_transfert_whatsapp: boolean
          numero_whatsapp: string | null
          outil_connaissances_actif: boolean
          outil_demandes_actif: boolean
          outil_faq_actif: boolean
          outil_infos_pratiques_actif: boolean
          outil_localisation_actif: boolean
          outil_photos_actif: boolean
          outil_prise_rdv_actif: boolean
          outil_transfert_humain_actif: boolean
          prompt: string
          questions_frequentes: NonNullable<Json>
          statut: string
          sujets_sensibles: string[]
          ton: string
          type: string
        }
        ComputedFields: never
        Insert: {
          collaboration_active?: boolean
          collaboration_description?: string | null
          created_at?: string
          delai_reprise_ia_minutes?: number
          description?: string | null
          gestionnaire_id: string
          id?: string
          langue?: string
          metier_applique_le?: string | null
          metier_code?: string | null
          metier_propose_le?: string | null
          metier_version?: number | null
          nom: string
          notifier_transfert_whatsapp?: boolean
          numero_whatsapp?: string | null
          outil_connaissances_actif?: boolean
          outil_demandes_actif?: boolean
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_localisation_actif?: boolean
          outil_photos_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          prompt?: string
          questions_frequentes?: NonNullable<Json>
          statut?: string
          sujets_sensibles?: string[]
          ton?: string
          type?: string
        }
        Update: {
          collaboration_active?: boolean
          collaboration_description?: string | null
          created_at?: string
          delai_reprise_ia_minutes?: number
          description?: string | null
          gestionnaire_id?: string
          id?: string
          langue?: string
          metier_applique_le?: string | null
          metier_code?: string | null
          metier_propose_le?: string | null
          metier_version?: number | null
          nom?: string
          notifier_transfert_whatsapp?: boolean
          numero_whatsapp?: string | null
          outil_connaissances_actif?: boolean
          outil_demandes_actif?: boolean
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_localisation_actif?: boolean
          outil_photos_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          prompt?: string
          questions_frequentes?: NonNullable<Json>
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
          annulee_le: string | null
          attente_limite_le: string | null
          categorie: string | null
          channel_account_id: string | null
          compteur_depuis: string | null
          confirmee_le: string | null
          cout_estime: number | null
          cout_reel: number | null
          created_at: string
          credits_estimes: number | null
          demarree_le: string | null
          dernier_lot_le: string | null
          devise: string | null
          etablissement_id: string | null
          fuseau_horaire: string
          gestionnaire_id: string
          id: string
          modele_id: string | null
          nb_cibles: number
          nb_desinscriptions: number
          nb_echecs: number
          nb_envoyes: number
          nb_exclus: number
          nb_livres: number
          nb_lus: number
          nb_reponses: number
          nom: string
          origine: string | null
          pause_detail: string | null
          pause_le: string | null
          pause_raison: string | null
          programmee_le: string | null
          qualite_depart: string | null
          segment_id: string | null
          statut: string
          terminee_le: string | null
          test_envoye_le: string | null
          test_numero: string | null
          updated_at: string
          variables: NonNullable<Json>
          verif_modele_le: string | null
          verif_qualite_le: string | null
        }
        ComputedFields: never
        Insert: {
          annulee_le?: string | null
          attente_limite_le?: string | null
          categorie?: string | null
          channel_account_id?: string | null
          compteur_depuis?: string | null
          confirmee_le?: string | null
          cout_estime?: number | null
          cout_reel?: number | null
          created_at?: string
          credits_estimes?: number | null
          demarree_le?: string | null
          dernier_lot_le?: string | null
          devise?: string | null
          etablissement_id?: string | null
          fuseau_horaire?: string
          gestionnaire_id: string
          id?: string
          modele_id?: string | null
          nb_cibles?: number
          nb_desinscriptions?: number
          nb_echecs?: number
          nb_envoyes?: number
          nb_exclus?: number
          nb_livres?: number
          nb_lus?: number
          nb_reponses?: number
          nom: string
          origine?: string | null
          pause_detail?: string | null
          pause_le?: string | null
          pause_raison?: string | null
          programmee_le?: string | null
          qualite_depart?: string | null
          segment_id?: string | null
          statut?: string
          terminee_le?: string | null
          test_envoye_le?: string | null
          test_numero?: string | null
          updated_at?: string
          variables?: NonNullable<Json>
          verif_modele_le?: string | null
          verif_qualite_le?: string | null
        }
        Update: {
          annulee_le?: string | null
          attente_limite_le?: string | null
          categorie?: string | null
          channel_account_id?: string | null
          compteur_depuis?: string | null
          confirmee_le?: string | null
          cout_estime?: number | null
          cout_reel?: number | null
          created_at?: string
          credits_estimes?: number | null
          demarree_le?: string | null
          dernier_lot_le?: string | null
          devise?: string | null
          etablissement_id?: string | null
          fuseau_horaire?: string
          gestionnaire_id?: string
          id?: string
          modele_id?: string | null
          nb_cibles?: number
          nb_desinscriptions?: number
          nb_echecs?: number
          nb_envoyes?: number
          nb_exclus?: number
          nb_livres?: number
          nb_lus?: number
          nb_reponses?: number
          nom?: string
          origine?: string | null
          pause_detail?: string | null
          pause_le?: string | null
          pause_raison?: string | null
          programmee_le?: string | null
          qualite_depart?: string | null
          segment_id?: string | null
          statut?: string
          terminee_le?: string | null
          test_envoye_le?: string | null
          test_numero?: string | null
          updated_at?: string
          variables?: NonNullable<Json>
          verif_modele_le?: string | null
          verif_qualite_le?: string | null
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
            foreignKeyName: "campagnes_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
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
          alerte_expiration_le: string | null
          alerte_surveillance: string | null
          alerte_surveillance_le: string | null
          automatisation_id: string | null
          autorisations: string[]
          avatar_chemin: string | null
          avatar_erreur: string | null
          avatar_maj_le: string | null
          avatar_url: string | null
          canal: string
          compte_externe_id: string | null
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
          infos_compte: NonNullable<Json>
          jeton_chiffre: string | null
          jeton_expire_le: string | null
          jeton_invalide_le: string | null
          limite_envoi: number | null
          limite_envoi_texte: string | null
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
          qualite_lue_le: string | null
          qualite_numero: string | null
          refresh_expire_le: string | null
          refresh_jeton_chiffre: string | null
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
          type_compte: string | null
          updated_at: string
          waba_id: string | null
        }
        ComputedFields: never
        Insert: {
          alerte_expiration_le?: string | null
          alerte_surveillance?: string | null
          alerte_surveillance_le?: string | null
          automatisation_id?: string | null
          autorisations?: string[]
          avatar_chemin?: string | null
          avatar_erreur?: string | null
          avatar_maj_le?: string | null
          avatar_url?: string | null
          canal: string
          compte_externe_id?: string | null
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
          infos_compte?: NonNullable<Json>
          jeton_chiffre?: string | null
          jeton_expire_le?: string | null
          jeton_invalide_le?: string | null
          limite_envoi?: number | null
          limite_envoi_texte?: string | null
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
          qualite_lue_le?: string | null
          qualite_numero?: string | null
          refresh_expire_le?: string | null
          refresh_jeton_chiffre?: string | null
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
          type_compte?: string | null
          updated_at?: string
          waba_id?: string | null
        }
        Update: {
          alerte_expiration_le?: string | null
          alerte_surveillance?: string | null
          alerte_surveillance_le?: string | null
          automatisation_id?: string | null
          autorisations?: string[]
          avatar_chemin?: string | null
          avatar_erreur?: string | null
          avatar_maj_le?: string | null
          avatar_url?: string | null
          canal?: string
          compte_externe_id?: string | null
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
          infos_compte?: NonNullable<Json>
          jeton_chiffre?: string | null
          jeton_expire_le?: string | null
          jeton_invalide_le?: string | null
          limite_envoi?: number | null
          limite_envoi_texte?: string | null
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
          qualite_lue_le?: string | null
          qualite_numero?: string | null
          refresh_expire_le?: string | null
          refresh_jeton_chiffre?: string | null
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
          type_compte?: string | null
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
      commandes_facturees: {
        Row: {
          commande_id: string
          created_at: string
          facture_id: string
        }
        ComputedFields: never
        Insert: {
          commande_id: string
          created_at?: string
          facture_id: string
        }
        Update: {
          commande_id?: string
          created_at?: string
          facture_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "commandes_facturees_commande_id_fkey"
            columns: ["commande_id"]
            isOneToOne: true
            referencedRelation: "restaurant_commandes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commandes_facturees_facture_id_fkey"
            columns: ["facture_id"]
            isOneToOne: false
            referencedRelation: "factures_abonnement"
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
      commerce_flows: {
        Row: {
          accueil: Json | null
          channel_account_id: string
          cle_privee_chiffree: string | null
          cle_publique: string | null
          created_at: string
          erreur: string | null
          erreur_code: number | null
          flow_brouillon_id: string | null
          flow_id: string | null
          flow_version: number | null
          gestionnaire_id: string
          id: string
          meta_diagnostic: Json | null
          publie_le: string | null
          statut: string
          updated_at: string
        }
        Insert: {
          accueil?: Json | null
          channel_account_id: string
          cle_privee_chiffree?: string | null
          cle_publique?: string | null
          created_at?: string
          erreur?: string | null
          erreur_code?: number | null
          flow_brouillon_id?: string | null
          flow_id?: string | null
          flow_version?: number | null
          gestionnaire_id: string
          id?: string
          meta_diagnostic?: Json | null
          publie_le?: string | null
          statut?: string
          updated_at?: string
        }
        Update: {
          accueil?: Json | null
          channel_account_id?: string
          cle_privee_chiffree?: string | null
          cle_publique?: string | null
          created_at?: string
          erreur?: string | null
          erreur_code?: number | null
          flow_brouillon_id?: string | null
          flow_id?: string | null
          flow_version?: number | null
          gestionnaire_id?: string
          id?: string
          meta_diagnostic?: Json | null
          publie_le?: string | null
          statut?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "commerce_flows_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: true
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_flows_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      commerce_mouvements_stock: {
        Row: {
          auteur_id: string | null
          created_at: string
          delta: number
          etablissement_id: string
          gestionnaire_id: string
          id: string
          libelle: string
          motif: string | null
          produit_id: string | null
          reference: string | null
          stock_apres: number
          type: string
          variante_id: string | null
        }
        ComputedFields: never
        Insert: {
          auteur_id?: string | null
          created_at?: string
          delta: number
          etablissement_id: string
          gestionnaire_id: string
          id?: string
          libelle: string
          motif?: string | null
          produit_id?: string | null
          reference?: string | null
          stock_apres: number
          type: string
          variante_id?: string | null
        }
        Update: {
          auteur_id?: string | null
          created_at?: string
          delta?: number
          etablissement_id?: string
          gestionnaire_id?: string
          id?: string
          libelle?: string
          motif?: string | null
          produit_id?: string | null
          reference?: string | null
          stock_apres?: number
          type?: string
          variante_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "commerce_mouvements_stock_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_mouvements_stock_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_mouvements_stock_produit_id_fkey"
            columns: ["produit_id"]
            isOneToOne: false
            referencedRelation: "commerce_produits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_mouvements_stock_variante_id_fkey"
            columns: ["variante_id"]
            isOneToOne: false
            referencedRelation: "commerce_variantes"
            referencedColumns: ["id"]
          },
        ]
      }
      commerce_produits: {
        Row: {
          axes: NonNullable<Json>
          created_at: string
          description: string | null
          etablissement_id: string
          gestionnaire_id: string
          guide_tailles: string | null
          id: string
          marque: string | null
          matiere: string | null
          nom: string
          photos: NonNullable<Json>
          position: number
          prix: number
          prix_barre: number | null
          promotion: Json | null
          rayon_id: string | null
          recherche: string
          seuil_stock_bas: number
          statut: string
          suivi_stock: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          axes?: NonNullable<Json>
          created_at?: string
          description?: string | null
          etablissement_id: string
          gestionnaire_id: string
          guide_tailles?: string | null
          id?: string
          marque?: string | null
          matiere?: string | null
          nom: string
          photos?: NonNullable<Json>
          position?: number
          prix: number
          prix_barre?: number | null
          promotion?: Json | null
          rayon_id?: string | null
          recherche?: string
          seuil_stock_bas?: number
          statut?: string
          suivi_stock?: boolean
          updated_at?: string
        }
        Update: {
          axes?: NonNullable<Json>
          created_at?: string
          description?: string | null
          etablissement_id?: string
          gestionnaire_id?: string
          guide_tailles?: string | null
          id?: string
          marque?: string | null
          matiere?: string | null
          nom?: string
          photos?: NonNullable<Json>
          position?: number
          prix?: number
          prix_barre?: number | null
          promotion?: Json | null
          rayon_id?: string | null
          recherche?: string
          seuil_stock_bas?: number
          statut?: string
          suivi_stock?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "commerce_produits_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_produits_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_produits_rayon_id_fkey"
            columns: ["rayon_id"]
            isOneToOne: false
            referencedRelation: "commerce_rayons"
            referencedColumns: ["id"]
          },
        ]
      }
      commerce_rayons: {
        Row: {
          created_at: string
          description: string | null
          etablissement_id: string
          gestionnaire_id: string
          id: string
          nom: string
          position: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          etablissement_id: string
          gestionnaire_id: string
          id?: string
          nom: string
          position?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          etablissement_id?: string
          gestionnaire_id?: string
          id?: string
          nom?: string
          position?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "commerce_rayons_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_rayons_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      commerce_reservations: {
        Row: {
          created_at: string
          expire_le: string | null
          gestionnaire_id: string
          id: string
          origine: string
          quantite: number
          reference: string
          statut: string
          suivi: boolean
          updated_at: string
          variante_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expire_le?: string | null
          gestionnaire_id: string
          id?: string
          origine: string
          quantite: number
          reference: string
          statut?: string
          suivi?: boolean
          updated_at?: string
          variante_id?: string | null
        }
        Update: {
          created_at?: string
          expire_le?: string | null
          gestionnaire_id?: string
          id?: string
          origine?: string
          quantite?: number
          reference?: string
          statut?: string
          suivi?: boolean
          updated_at?: string
          variante_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "commerce_reservations_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_reservations_variante_id_fkey"
            columns: ["variante_id"]
            isOneToOne: false
            referencedRelation: "commerce_variantes"
            referencedColumns: ["id"]
          },
        ]
      }
      commerce_variantes: {
        Row: {
          actif: boolean
          cle: string
          code_barres: string | null
          created_at: string
          etablissement_id: string
          gestionnaire_id: string
          id: string
          position: number
          prix: number | null
          produit_id: string
          reserve: number
          sku: string | null
          stock: number
          updated_at: string
          valeurs: string[]
        }
        ComputedFields: never
        Insert: {
          actif?: boolean
          cle?: string
          code_barres?: string | null
          created_at?: string
          etablissement_id: string
          gestionnaire_id: string
          id?: string
          position?: number
          prix?: number | null
          produit_id: string
          reserve?: number
          sku?: string | null
          stock?: number
          updated_at?: string
          valeurs?: string[]
        }
        Update: {
          actif?: boolean
          cle?: string
          code_barres?: string | null
          created_at?: string
          etablissement_id?: string
          gestionnaire_id?: string
          id?: string
          position?: number
          prix?: number | null
          produit_id?: string
          reserve?: number
          sku?: string | null
          stock?: number
          updated_at?: string
          valeurs?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "commerce_variantes_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_variantes_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commerce_variantes_produit_id_fkey"
            columns: ["produit_id"]
            isOneToOne: false
            referencedRelation: "commerce_produits"
            referencedColumns: ["id"]
          },
        ]
      }
      comptes_credits: {
        Row: {
          alerte_le: string | null
          gestionnaire_id: string
          seuil_alerte: number | null
          solde: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alerte_le?: string | null
          gestionnaire_id: string
          seuil_alerte?: number | null
          solde?: number
          updated_at?: string
        }
        Update: {
          alerte_le?: string | null
          gestionnaire_id?: string
          seuil_alerte?: number | null
          solde?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "comptes_credits_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: true
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      compteurs_factures: {
        Row: {
          annee: number
          dernier: number
        }
        ComputedFields: never
        Insert: {
          annee: number
          dernier?: number
        }
        Update: {
          annee?: number
          dernier?: number
        }
        Relationships: []
      }
      connaissances_morceaux: {
        Row: {
          contenu: string
          created_at: string
          embedding: string
          gestionnaire_id: string
          id: string
          position: number
          source_id: string
          url_page: string | null
        }
        ComputedFields: never
        Insert: {
          contenu: string
          created_at?: string
          embedding: string
          gestionnaire_id: string
          id?: string
          position: number
          source_id: string
          url_page?: string | null
        }
        Update: {
          contenu?: string
          created_at?: string
          embedding?: string
          gestionnaire_id?: string
          id?: string
          position?: number
          source_id?: string
          url_page?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "connaissances_morceaux_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "connaissances_morceaux_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "connaissances_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      connaissances_sources: {
        Row: {
          chemin: string | null
          created_at: string
          credits: number
          description: string | null
          erreur: string | null
          etiquettes: string[]
          gestionnaire_id: string
          hauteur: number | null
          id: string
          indexe_le: string | null
          largeur: number | null
          nb_caracteres: number
          nb_morceaux: number
          nom_fichier: string | null
          pages: NonNullable<Json>
          statut: string
          taille_octets: number | null
          titre: string
          type: string
          type_mime: string | null
          updated_at: string
          url_source: string | null
        }
        ComputedFields: never
        Insert: {
          chemin?: string | null
          created_at?: string
          credits?: number
          description?: string | null
          erreur?: string | null
          etiquettes?: string[]
          gestionnaire_id: string
          hauteur?: number | null
          id?: string
          indexe_le?: string | null
          largeur?: number | null
          nb_caracteres?: number
          nb_morceaux?: number
          nom_fichier?: string | null
          pages?: NonNullable<Json>
          statut?: string
          taille_octets?: number | null
          titre: string
          type: string
          type_mime?: string | null
          updated_at?: string
          url_source?: string | null
        }
        Update: {
          chemin?: string | null
          created_at?: string
          credits?: number
          description?: string | null
          erreur?: string | null
          etiquettes?: string[]
          gestionnaire_id?: string
          hauteur?: number | null
          id?: string
          indexe_le?: string | null
          largeur?: number | null
          nb_caracteres?: number
          nb_morceaux?: number
          nom_fichier?: string | null
          pages?: NonNullable<Json>
          statut?: string
          taille_octets?: number | null
          titre?: string
          type?: string
          type_mime?: string | null
          updated_at?: string
          url_source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "connaissances_sources_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      connexions_publication_en_attente: {
        Row: {
          created_at: string
          donnees_chiffrees: string
          expire_le: string
          gestionnaire_id: string
          id: string
          reseau: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          donnees_chiffrees: string
          expire_le?: string
          gestionnaire_id: string
          id?: string
          reseau: string
        }
        Update: {
          created_at?: string
          donnees_chiffrees?: string
          expire_le?: string
          gestionnaire_id?: string
          id?: string
          reseau?: string
        }
        Relationships: [
          {
            foreignKeyName: "connexions_publication_en_attente_gestionnaire_id_fkey"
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
          etiquettes: string[]
          gestionnaire_id: string
          id: string
          identifiant_externe: string | null
          importe: boolean
          memoire: NonNullable<Json>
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
          etiquettes?: string[]
          gestionnaire_id: string
          id?: string
          identifiant_externe?: string | null
          importe?: boolean
          memoire?: NonNullable<Json>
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
          etiquettes?: string[]
          gestionnaire_id?: string
          id?: string
          identifiant_externe?: string | null
          importe?: boolean
          memoire?: NonNullable<Json>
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
          resume_echecs: number
          resume_le: string | null
          statut: string
          transfert_relance_le: string | null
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
          resume_echecs?: number
          resume_le?: string | null
          statut?: string
          transfert_relance_le?: string | null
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
          resume_echecs?: number
          resume_le?: string | null
          statut?: string
          transfert_relance_le?: string | null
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
          pays: string | null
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
          pays?: string | null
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
          pays?: string | null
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
      credits_parametres: {
        Row: {
          id: boolean
          mode: string
          seuil_alerte_defaut: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          mode?: string
          seuil_alerte_defaut?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: boolean
          mode?: string
          seuil_alerte_defaut?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "credits_parametres_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      demandes: {
        Row: {
          automatisation_id: string | null
          canal: string | null
          contact_id: string | null
          conversation_id: string | null
          created_at: string
          gestionnaire_id: string
          id: string
          notes: string | null
          reference: string | null
          resume: string | null
          statut: string
          traitee_le: string | null
          updated_at: string
          valeurs: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          automatisation_id?: string | null
          canal?: string | null
          contact_id?: string | null
          conversation_id?: string | null
          created_at?: string
          gestionnaire_id: string
          id?: string
          notes?: string | null
          reference?: never
          resume?: string | null
          statut?: string
          traitee_le?: string | null
          updated_at?: string
          valeurs?: NonNullable<Json>
        }
        Update: {
          automatisation_id?: string | null
          canal?: string | null
          contact_id?: string | null
          conversation_id?: string | null
          created_at?: string
          gestionnaire_id?: string
          id?: string
          notes?: string | null
          reference?: never
          resume?: string | null
          statut?: string
          traitee_le?: string | null
          updated_at?: string
          valeurs?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "demandes_automatisation_id_fkey"
            columns: ["automatisation_id"]
            isOneToOne: false
            referencedRelation: "automatisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demandes_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demandes_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demandes_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      demandes_photos: {
        Row: {
          chemin: string
          created_at: string
          demande_id: string
          description_ia: string | null
          gestionnaire_id: string
          id: string
          message_id: string | null
          type_mime: string | null
        }
        ComputedFields: never
        Insert: {
          chemin: string
          created_at?: string
          demande_id: string
          description_ia?: string | null
          gestionnaire_id: string
          id?: string
          message_id?: string | null
          type_mime?: string | null
        }
        Update: {
          chemin?: string
          created_at?: string
          demande_id?: string
          description_ia?: string | null
          gestionnaire_id?: string
          id?: string
          message_id?: string | null
          type_mime?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "demandes_photos_demande_id_fkey"
            columns: ["demande_id"]
            isOneToOne: false
            referencedRelation: "demandes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demandes_photos_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demandes_photos_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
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
      demo_compteurs: {
        Row: {
          commandes: number
          jour: string
          limite_annoncee_le: string | null
          messages: number
          telephone: string
        }
        ComputedFields: never
        Insert: {
          commandes?: number
          jour: string
          limite_annoncee_le?: string | null
          messages?: number
          telephone: string
        }
        Update: {
          commandes?: number
          jour?: string
          limite_annoncee_le?: string | null
          messages?: number
          telephone?: string
        }
        Relationships: []
      }
      demo_purges: {
        Row: {
          a_blanc: boolean
          avant: string
          bilan: NonNullable<Json>
          created_at: string
          erreur: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          a_blanc: boolean
          avant: string
          bilan?: NonNullable<Json>
          created_at?: string
          erreur?: string | null
          id?: string
        }
        Update: {
          a_blanc?: boolean
          avant?: string
          bilan?: NonNullable<Json>
          created_at?: string
          erreur?: string | null
          id?: string
        }
        Relationships: []
      }
      demo_reglages: {
        Row: {
          alerte_100_le: string | null
          alerte_80_le: string | null
          commandes_par_jour: number
          commandes_par_numero: number
          conservation_jours: number
          id: boolean
          messages_par_jour: number
          messages_par_numero: number
          purge_active: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          alerte_100_le?: string | null
          alerte_80_le?: string | null
          commandes_par_jour?: number
          commandes_par_numero?: number
          conservation_jours?: number
          id?: boolean
          messages_par_jour?: number
          messages_par_numero?: number
          purge_active?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          alerte_100_le?: string | null
          alerte_80_le?: string | null
          commandes_par_jour?: number
          commandes_par_numero?: number
          conservation_jours?: number
          id?: boolean
          messages_par_jour?: number
          messages_par_numero?: number
          purge_active?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "demo_reglages_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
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
      emetteur_facturation: {
        Row: {
          adresse: string
          conditions_paiement: string
          email: string
          forme_juridique: string
          id: boolean
          identifiants: NonNullable<Json>
          mentions_pied: string
          pays: string
          raison_sociale: string
          telephone: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          adresse?: string
          conditions_paiement?: string
          email?: string
          forme_juridique?: string
          id?: boolean
          identifiants?: NonNullable<Json>
          mentions_pied?: string
          pays?: string
          raison_sociale?: string
          telephone?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          adresse?: string
          conditions_paiement?: string
          email?: string
          forme_juridique?: string
          id?: boolean
          identifiants?: NonNullable<Json>
          mentions_pied?: string
          pays?: string
          raison_sociale?: string
          telephone?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "emetteur_facturation_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      envois_automatiques: {
        Row: {
          contact_id: string | null
          created_at: string
          debut_reference: string
          envoye_le: string | null
          gestionnaire_id: string
          id: string
          identifiant_fournisseur: string | null
          message_automatique_id: string
          message_id: string | null
          motif: string | null
          prevu_le: string
          rendez_vous_id: string
          statut: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contact_id?: string | null
          created_at?: string
          debut_reference: string
          envoye_le?: string | null
          gestionnaire_id: string
          id?: string
          identifiant_fournisseur?: string | null
          message_automatique_id: string
          message_id?: string | null
          motif?: string | null
          prevu_le: string
          rendez_vous_id: string
          statut?: string
          updated_at?: string
        }
        Update: {
          contact_id?: string | null
          created_at?: string
          debut_reference?: string
          envoye_le?: string | null
          gestionnaire_id?: string
          id?: string
          identifiant_fournisseur?: string | null
          message_automatique_id?: string
          message_id?: string | null
          motif?: string | null
          prevu_le?: string
          rendez_vous_id?: string
          statut?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "envois_automatiques_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_automatiques_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_automatiques_message_automatique_id_fkey"
            columns: ["message_automatique_id"]
            isOneToOne: false
            referencedRelation: "messages_automatiques"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_automatiques_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_automatiques_rendez_vous_id_fkey"
            columns: ["rendez_vous_id"]
            isOneToOne: false
            referencedRelation: "rendez_vous"
            referencedColumns: ["id"]
          },
        ]
      }
      envois_campagne: {
        Row: {
          campagne_id: string
          code_erreur: string | null
          contact_id: string
          conversation_id: string | null
          created_at: string
          credits: number | null
          desinscrit_le: string | null
          envoye_le: string | null
          erreur: string | null
          exclu_a_l_envoi: boolean
          gestionnaire_id: string
          id: string
          identifiant_fournisseur: string | null
          livre_le: string | null
          lu_le: string | null
          message_id: string | null
          motif_exclusion: string | null
          prochain_essai_le: string | null
          repondu_le: string | null
          reserve_le: string | null
          statut: string
          telephone: string | null
          tentatives: number
          valeurs: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          campagne_id: string
          code_erreur?: string | null
          contact_id: string
          conversation_id?: string | null
          created_at?: string
          credits?: number | null
          desinscrit_le?: string | null
          envoye_le?: string | null
          erreur?: string | null
          exclu_a_l_envoi?: boolean
          gestionnaire_id: string
          id?: string
          identifiant_fournisseur?: string | null
          livre_le?: string | null
          lu_le?: string | null
          message_id?: string | null
          motif_exclusion?: string | null
          prochain_essai_le?: string | null
          repondu_le?: string | null
          reserve_le?: string | null
          statut?: string
          telephone?: string | null
          tentatives?: number
          valeurs?: NonNullable<Json>
        }
        Update: {
          campagne_id?: string
          code_erreur?: string | null
          contact_id?: string
          conversation_id?: string | null
          created_at?: string
          credits?: number | null
          desinscrit_le?: string | null
          envoye_le?: string | null
          erreur?: string | null
          exclu_a_l_envoi?: boolean
          gestionnaire_id?: string
          id?: string
          identifiant_fournisseur?: string | null
          livre_le?: string | null
          lu_le?: string | null
          message_id?: string | null
          motif_exclusion?: string | null
          prochain_essai_le?: string | null
          repondu_le?: string | null
          reserve_le?: string | null
          statut?: string
          telephone?: string | null
          tentatives?: number
          valeurs?: NonNullable<Json>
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
            foreignKeyName: "envois_campagne_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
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
      envois_media: {
        Row: {
          created_at: string
          erreur: string | null
          etat_chiffre: string | null
          gestionnaire_id: string
          id: string
          identifiant_externe: string | null
          media_id: string
          octets_envoyes: number
          passages: number
          reseau: string
          statut: string
          taille_octets: number
          updated_at: string
          version_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          erreur?: string | null
          etat_chiffre?: string | null
          gestionnaire_id: string
          id?: string
          identifiant_externe?: string | null
          media_id: string
          octets_envoyes?: number
          passages?: number
          reseau: string
          statut?: string
          taille_octets: number
          updated_at?: string
          version_id: string
        }
        Update: {
          created_at?: string
          erreur?: string | null
          etat_chiffre?: string | null
          gestionnaire_id?: string
          id?: string
          identifiant_externe?: string | null
          media_id?: string
          octets_envoyes?: number
          passages?: number
          reseau?: string
          statut?: string
          taille_octets?: number
          updated_at?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "envois_media_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_media_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "medias_publication"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "envois_media_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "publication_versions"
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
      factures_abonnement: {
        Row: {
          alerte_suspension_le: string | null
          avoir_id: string | null
          calcule_le: string
          client: Json | null
          created_at: string
          devise: string
          echeance_le: string | null
          emetteur: Json | null
          emise_le: string | null
          facture_origine_id: string | null
          gestionnaire_id: string
          id: string
          lignes: NonNullable<Json>
          montant_tva: number
          motif_avoir: string | null
          motifs_brouillon: string[]
          numero: string | null
          offre_code: string | null
          offres_codes: string[]
          payee_le: string | null
          pdf_chemin: string | null
          periode: string
          regle_tva: Json | null
          relances: NonNullable<Json>
          statut: string
          suspension_suspendue_le: string | null
          suspension_suspendue_par: string | null
          test: boolean
          total_ht: number
          total_ttc: number
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alerte_suspension_le?: string | null
          avoir_id?: string | null
          calcule_le?: string
          client?: Json | null
          created_at?: string
          devise: string
          echeance_le?: string | null
          emetteur?: Json | null
          emise_le?: string | null
          facture_origine_id?: string | null
          gestionnaire_id: string
          id?: string
          lignes?: NonNullable<Json>
          montant_tva?: number
          motif_avoir?: string | null
          motifs_brouillon?: string[]
          numero?: string | null
          offre_code?: string | null
          offres_codes?: string[]
          payee_le?: string | null
          pdf_chemin?: string | null
          periode: string
          regle_tva?: Json | null
          relances?: NonNullable<Json>
          statut?: string
          suspension_suspendue_le?: string | null
          suspension_suspendue_par?: string | null
          test?: boolean
          total_ht?: number
          total_ttc?: number
          type?: string
          updated_at?: string
        }
        Update: {
          alerte_suspension_le?: string | null
          avoir_id?: string | null
          calcule_le?: string
          client?: Json | null
          created_at?: string
          devise?: string
          echeance_le?: string | null
          emetteur?: Json | null
          emise_le?: string | null
          facture_origine_id?: string | null
          gestionnaire_id?: string
          id?: string
          lignes?: NonNullable<Json>
          montant_tva?: number
          motif_avoir?: string | null
          motifs_brouillon?: string[]
          numero?: string | null
          offre_code?: string | null
          offres_codes?: string[]
          payee_le?: string | null
          pdf_chemin?: string | null
          periode?: string
          regle_tva?: Json | null
          relances?: NonNullable<Json>
          statut?: string
          suspension_suspendue_le?: string | null
          suspension_suspendue_par?: string | null
          test?: boolean
          total_ht?: number
          total_ttc?: number
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "factures_abonnement_avoir_id_fkey"
            columns: ["avoir_id"]
            isOneToOne: false
            referencedRelation: "factures_abonnement"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "factures_abonnement_facture_origine_id_fkey"
            columns: ["facture_origine_id"]
            isOneToOne: false
            referencedRelation: "factures_abonnement"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "factures_abonnement_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "factures_abonnement_suspension_suspendue_par_fkey"
            columns: ["suspension_suspendue_par"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      fermetures_entreprise: {
        Row: {
          created_at: string
          date_debut: string
          date_fin: string
          gestionnaire_id: string
          id: string
          motif: string | null
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date_debut: string
          date_fin: string
          gestionnaire_id: string
          id?: string
          motif?: string | null
          type?: string
        }
        Update: {
          created_at?: string
          date_debut?: string
          date_fin?: string
          gestionnaire_id?: string
          id?: string
          motif?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "fermetures_entreprise_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      formulaires_demande: {
        Row: {
          champs: NonNullable<Json>
          created_at: string
          decrire_photos: boolean
          gestionnaire_id: string
          id: string
          message_confirmation: string | null
          metier_code: string | null
          nom: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          champs?: NonNullable<Json>
          created_at?: string
          decrire_photos?: boolean
          gestionnaire_id: string
          id?: string
          message_confirmation?: string | null
          metier_code?: string | null
          nom?: string
          updated_at?: string
        }
        Update: {
          champs?: NonNullable<Json>
          created_at?: string
          decrire_photos?: boolean
          gestionnaire_id?: string
          id?: string
          message_confirmation?: string | null
          metier_code?: string | null
          nom?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "formulaires_demande_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: true
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      formules_supplementaires: {
        Row: {
          ajoutee_le: string
          ajoutee_par: string | null
          famille: string
          gestionnaire_id: string
          offre_code: string
        }
        ComputedFields: never
        Insert: {
          ajoutee_le?: string
          ajoutee_par?: string | null
          famille: string
          gestionnaire_id: string
          offre_code: string
        }
        Update: {
          ajoutee_le?: string
          ajoutee_par?: string | null
          famille?: string
          gestionnaire_id?: string
          offre_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "formules_supplementaires_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "formules_supplementaires_offre_code_fkey"
            columns: ["offre_code"]
            isOneToOne: false
            referencedRelation: "offres_abonnement"
            referencedColumns: ["code"]
          },
        ]
      }
      historique_consentement: {
        Row: {
          ancien: string | null
          contact_id: string
          created_at: string
          gestionnaire_id: string
          id: string
          nouveau: string
          preuve: string | null
          source: string | null
        }
        ComputedFields: never
        Insert: {
          ancien?: string | null
          contact_id: string
          created_at?: string
          gestionnaire_id: string
          id?: string
          nouveau: string
          preuve?: string | null
          source?: string | null
        }
        Update: {
          ancien?: string | null
          contact_id?: string
          created_at?: string
          gestionnaire_id?: string
          id?: string
          nouveau?: string
          preuve?: string | null
          source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "historique_consentement_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historique_consentement_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      horaires_entreprise: {
        Row: {
          actif: boolean
          gestionnaire_id: string
          message_hors_horaires: string | null
          mode_hors_horaires: string
          plages: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actif?: boolean
          gestionnaire_id: string
          message_hors_horaires?: string | null
          mode_hors_horaires?: string
          plages?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          actif?: boolean
          gestionnaire_id?: string
          message_hors_horaires?: string | null
          mode_hors_horaires?: string
          plages?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "horaires_entreprise_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: true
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
      journal_activite: {
        Row: {
          action: string
          cible_id: string | null
          cible_type: string
          created_at: string
          gestionnaire_id: string
          id: string
          role: string
          utilisateur_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          cible_id?: string | null
          cible_type: string
          created_at?: string
          gestionnaire_id: string
          id?: string
          role: string
          utilisateur_id: string
        }
        Update: {
          action?: string
          cible_id?: string | null
          cible_type?: string
          created_at?: string
          gestionnaire_id?: string
          id?: string
          role?: string
          utilisateur_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "journal_activite_gestionnaire_id_fkey"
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
      medias_dossiers: {
        Row: {
          created_at: string
          gestionnaire_id: string
          id: string
          nom: string
          parent_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          gestionnaire_id: string
          id?: string
          nom: string
          parent_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          gestionnaire_id?: string
          id?: string
          nom?: string
          parent_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "medias_dossiers_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "medias_dossiers_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "medias_dossiers"
            referencedColumns: ["id"]
          },
        ]
      }
      medias_publication: {
        Row: {
          chemin: string
          created_at: string
          dossier_id: string | null
          duree_secondes: number | null
          erreur: string | null
          etiquettes: string[]
          formats: NonNullable<Json>
          gestionnaire_id: string
          hauteur: number | null
          id: string
          largeur: number | null
          nom_fichier: string | null
          origine: string
          statut: string
          taille_octets: number | null
          type: string
          type_mime: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          chemin: string
          created_at?: string
          dossier_id?: string | null
          duree_secondes?: number | null
          erreur?: string | null
          etiquettes?: string[]
          formats?: NonNullable<Json>
          gestionnaire_id: string
          hauteur?: number | null
          id?: string
          largeur?: number | null
          nom_fichier?: string | null
          origine?: string
          statut?: string
          taille_octets?: number | null
          type: string
          type_mime: string
          updated_at?: string
        }
        Update: {
          chemin?: string
          created_at?: string
          dossier_id?: string | null
          duree_secondes?: number | null
          erreur?: string | null
          etiquettes?: string[]
          formats?: NonNullable<Json>
          gestionnaire_id?: string
          hauteur?: number | null
          id?: string
          largeur?: number | null
          nom_fichier?: string | null
          origine?: string
          statut?: string
          taille_octets?: number | null
          type?: string
          type_mime?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "medias_publication_dossier_id_fkey"
            columns: ["dossier_id"]
            isOneToOne: false
            referencedRelation: "medias_dossiers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "medias_publication_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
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
      messages_automatiques: {
        Row: {
          actif: boolean
          channel_account_id: string | null
          condition: NonNullable<Json>
          created_at: string
          declencheur: string
          delai: NonNullable<Json>
          gestionnaire_id: string
          id: string
          modele_id: string | null
          type: string
          updated_at: string
          variables: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          actif?: boolean
          channel_account_id?: string | null
          condition?: NonNullable<Json>
          created_at?: string
          declencheur: string
          delai?: NonNullable<Json>
          gestionnaire_id: string
          id?: string
          modele_id?: string | null
          type: string
          updated_at?: string
          variables?: NonNullable<Json>
        }
        Update: {
          actif?: boolean
          channel_account_id?: string | null
          condition?: NonNullable<Json>
          created_at?: string
          declencheur?: string
          delai?: NonNullable<Json>
          gestionnaire_id?: string
          id?: string
          modele_id?: string | null
          type?: string
          updated_at?: string
          variables?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "messages_automatiques_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_automatiques_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_automatiques_modele_id_fkey"
            columns: ["modele_id"]
            isOneToOne: false
            referencedRelation: "modeles_whatsapp"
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
      mouvements_credits: {
        Row: {
          action: string | null
          auteur_id: string | null
          cout_message_id: string | null
          created_at: string
          gestionnaire_id: string
          id: string
          mode: string
          module: string
          montant: number
          motif: string
          mouvement_origine_id: string | null
          reference_id: string | null
          reference_type: string | null
          solde_apres: number
          type: string
        }
        ComputedFields: never
        Insert: {
          action?: string | null
          auteur_id?: string | null
          cout_message_id?: string | null
          created_at?: string
          gestionnaire_id: string
          id?: string
          mode: string
          module: string
          montant: number
          motif: string
          mouvement_origine_id?: string | null
          reference_id?: string | null
          reference_type?: string | null
          solde_apres: number
          type: string
        }
        Update: {
          action?: string | null
          auteur_id?: string | null
          cout_message_id?: string | null
          created_at?: string
          gestionnaire_id?: string
          id?: string
          mode?: string
          module?: string
          montant?: number
          motif?: string
          mouvement_origine_id?: string | null
          reference_id?: string | null
          reference_type?: string | null
          solde_apres?: number
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "mouvements_credits_auteur_id_fkey"
            columns: ["auteur_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mouvements_credits_cout_message_id_fkey"
            columns: ["cout_message_id"]
            isOneToOne: false
            referencedRelation: "couts_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mouvements_credits_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mouvements_credits_mouvement_origine_id_fkey"
            columns: ["mouvement_origine_id"]
            isOneToOne: false
            referencedRelation: "mouvements_credits"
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
      offres_abonnement: {
        Row: {
          actif: boolean
          code: string
          created_at: string
          description: string | null
          famille: string
          nom: string
          ordre: number
          prix_commande_eur: number
          prix_commande_xof: number
          prix_mensuel_eur: number | null
          prix_mensuel_xof: number | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          actif?: boolean
          code: string
          created_at?: string
          description?: string | null
          famille: string
          nom: string
          ordre?: number
          prix_commande_eur?: number
          prix_commande_xof?: number
          prix_mensuel_eur?: number | null
          prix_mensuel_xof?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          actif?: boolean
          code?: string
          created_at?: string
          description?: string | null
          famille?: string
          nom?: string
          ordre?: number
          prix_commande_eur?: number
          prix_commande_xof?: number
          prix_mensuel_eur?: number | null
          prix_mensuel_xof?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "offres_abonnement_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      parametres_abonnements: {
        Row: {
          delai_paiement_jours: number
          generation_auto: boolean
          id: boolean
          prorata_premier_mois: boolean
          relances_actives: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          delai_paiement_jours?: number
          generation_auto?: boolean
          id?: boolean
          prorata_premier_mois?: boolean
          relances_actives?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          delai_paiement_jours?: number
          generation_auto?: boolean
          id?: boolean
          prorata_premier_mois?: boolean
          relances_actives?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "parametres_abonnements_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      parametres_compte: {
        Row: {
          adresse_facturation: string | null
          assistant_nom: string
          assistant_prompt: string
          assistant_ton: string
          assistant_whatsapp_actif: boolean
          collaboration_assistants: boolean
          created_at: string
          crm_actif: string
          devise_facturation: string
          facturation_active: boolean
          facturation_active_le: string | null
          fuseau_confirme_le: string | null
          fuseau_horaire: string
          gestionnaire_id: string
          id: string
          langue: string
          limite_assistants: number
          modules_actifs: string[]
          numero_tva: string | null
          outil_faq_actif: boolean
          outil_infos_pratiques_actif: boolean
          outil_prise_rdv_actif: boolean
          outil_transfert_humain_actif: boolean
          plan: string
          publication_simulation: boolean
          restriction_abonnement: string
          type_client_facturation: string | null
          updated_at: string
          validation_publication: boolean
          whatsapp_mode_connexion: string
          whatsapp_phone_number_id: string | null
          whatsapp_waba_id: string | null
        }
        ComputedFields: never
        Insert: {
          adresse_facturation?: string | null
          assistant_nom?: string
          assistant_prompt?: string
          assistant_ton?: string
          assistant_whatsapp_actif?: boolean
          collaboration_assistants?: boolean
          created_at?: string
          crm_actif?: string
          devise_facturation?: string
          facturation_active?: boolean
          facturation_active_le?: string | null
          fuseau_confirme_le?: string | null
          fuseau_horaire?: string
          gestionnaire_id: string
          id?: string
          langue?: string
          limite_assistants?: number
          modules_actifs?: string[]
          numero_tva?: string | null
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          plan?: string
          publication_simulation?: boolean
          restriction_abonnement?: string
          type_client_facturation?: string | null
          updated_at?: string
          validation_publication?: boolean
          whatsapp_mode_connexion?: string
          whatsapp_phone_number_id?: string | null
          whatsapp_waba_id?: string | null
        }
        Update: {
          adresse_facturation?: string | null
          assistant_nom?: string
          assistant_prompt?: string
          assistant_ton?: string
          assistant_whatsapp_actif?: boolean
          collaboration_assistants?: boolean
          created_at?: string
          crm_actif?: string
          devise_facturation?: string
          facturation_active?: boolean
          facturation_active_le?: string | null
          fuseau_confirme_le?: string | null
          fuseau_horaire?: string
          gestionnaire_id?: string
          id?: string
          langue?: string
          limite_assistants?: number
          modules_actifs?: string[]
          numero_tva?: string | null
          outil_faq_actif?: boolean
          outil_infos_pratiques_actif?: boolean
          outil_prise_rdv_actif?: boolean
          outil_transfert_humain_actif?: boolean
          plan?: string
          publication_simulation?: boolean
          restriction_abonnement?: string
          type_client_facturation?: string | null
          updated_at?: string
          validation_publication?: boolean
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
          {
            foreignKeyName: "parametres_compte_plan_fkey"
            columns: ["plan"]
            isOneToOne: false
            referencedRelation: "offres_abonnement"
            referencedColumns: ["code"]
          },
        ]
      }
      profils: {
        Row: {
          compte_test: boolean
          created_at: string
          est_admin: boolean
          id: string
          nom: string
          notes: string | null
          telephone: string
        }
        ComputedFields: never
        Insert: {
          compte_test?: boolean
          created_at?: string
          est_admin?: boolean
          id: string
          nom: string
          notes?: string | null
          telephone: string
        }
        Update: {
          compte_test?: boolean
          created_at?: string
          est_admin?: boolean
          id?: string
          nom?: string
          notes?: string | null
          telephone?: string
        }
        Relationships: []
      }
      profils_entreprise: {
        Row: {
          created_at: string
          demarrage_masque_le: string | null
          demarrage_termine_vu_le: string | null
          gestionnaire_id: string
          langue_autre: string | null
          langues: string[]
          logo_chemin: string | null
          logo_maj_le: string | null
          metier_propose_le: string | null
          metiers_supplementaires: string[]
          nom_entreprise: string | null
          objectifs: string[]
          pays: string | null
          questionnaire_passe_le: string | null
          questionnaire_rempli_le: string | null
          secteur_code: string | null
          secteur_libelle: string | null
          site_web: string | null
          taille: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          demarrage_masque_le?: string | null
          demarrage_termine_vu_le?: string | null
          gestionnaire_id: string
          langue_autre?: string | null
          langues?: string[]
          logo_chemin?: string | null
          logo_maj_le?: string | null
          metier_propose_le?: string | null
          metiers_supplementaires?: string[]
          nom_entreprise?: string | null
          objectifs?: string[]
          pays?: string | null
          questionnaire_passe_le?: string | null
          questionnaire_rempli_le?: string | null
          secteur_code?: string | null
          secteur_libelle?: string | null
          site_web?: string | null
          taille?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          demarrage_masque_le?: string | null
          demarrage_termine_vu_le?: string | null
          gestionnaire_id?: string
          langue_autre?: string | null
          langues?: string[]
          logo_chemin?: string | null
          logo_maj_le?: string | null
          metier_propose_le?: string | null
          metiers_supplementaires?: string[]
          nom_entreprise?: string | null
          objectifs?: string[]
          pays?: string | null
          questionnaire_passe_le?: string | null
          questionnaire_rempli_le?: string | null
          secteur_code?: string | null
          secteur_libelle?: string | null
          site_web?: string | null
          taille?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profils_entreprise_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: true
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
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
      publication_statistiques: {
        Row: {
          commentaires: number | null
          gestionnaire_id: string
          id: string
          partages: number | null
          portee: number | null
          reactions: number | null
          releve_le: string
          simulation: boolean
          version_id: string
          vues: number | null
        }
        ComputedFields: never
        Insert: {
          commentaires?: number | null
          gestionnaire_id: string
          id?: string
          partages?: number | null
          portee?: number | null
          reactions?: number | null
          releve_le?: string
          simulation?: boolean
          version_id: string
          vues?: number | null
        }
        Update: {
          commentaires?: number | null
          gestionnaire_id?: string
          id?: string
          partages?: number | null
          portee?: number | null
          reactions?: number | null
          releve_le?: string
          simulation?: boolean
          version_id?: string
          vues?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "publication_statistiques_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_statistiques_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "publication_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      publication_validations: {
        Row: {
          action: string
          auteur_id: string | null
          commentaire: string | null
          created_at: string
          gestionnaire_id: string
          id: string
          publication_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          auteur_id?: string | null
          commentaire?: string | null
          created_at?: string
          gestionnaire_id: string
          id?: string
          publication_id: string
        }
        Update: {
          action?: string
          auteur_id?: string | null
          commentaire?: string | null
          created_at?: string
          gestionnaire_id?: string
          id?: string
          publication_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "publication_validations_auteur_id_fkey"
            columns: ["auteur_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_validations_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_validations_publication_id_fkey"
            columns: ["publication_id"]
            isOneToOne: false
            referencedRelation: "publications"
            referencedColumns: ["id"]
          },
        ]
      }
      publication_versions: {
        Row: {
          attente_confirmation_le: string | null
          channel_account_id: string | null
          code_erreur: string | null
          created_at: string
          erreur: string | null
          format: string
          gestionnaire_id: string
          hashtags: string[]
          id: string
          identifiant_externe: string | null
          lien_publie: string | null
          medias: NonNullable<Json>
          options: NonNullable<Json>
          prochain_essai_le: string | null
          publication_id: string
          publie_le: string | null
          reseau: string
          reserve_le: string | null
          simulation: boolean
          simulation_echec: boolean
          stats_relevees_le: string | null
          statut: string
          suivi_reseau: Json | null
          tentatives: number
          texte: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attente_confirmation_le?: string | null
          channel_account_id?: string | null
          code_erreur?: string | null
          created_at?: string
          erreur?: string | null
          format: string
          gestionnaire_id: string
          hashtags?: string[]
          id?: string
          identifiant_externe?: string | null
          lien_publie?: string | null
          medias?: NonNullable<Json>
          options?: NonNullable<Json>
          prochain_essai_le?: string | null
          publication_id: string
          publie_le?: string | null
          reseau: string
          reserve_le?: string | null
          simulation?: boolean
          simulation_echec?: boolean
          stats_relevees_le?: string | null
          statut?: string
          suivi_reseau?: Json | null
          tentatives?: number
          texte?: string
          updated_at?: string
        }
        Update: {
          attente_confirmation_le?: string | null
          channel_account_id?: string | null
          code_erreur?: string | null
          created_at?: string
          erreur?: string | null
          format?: string
          gestionnaire_id?: string
          hashtags?: string[]
          id?: string
          identifiant_externe?: string | null
          lien_publie?: string | null
          medias?: NonNullable<Json>
          options?: NonNullable<Json>
          prochain_essai_le?: string | null
          publication_id?: string
          publie_le?: string | null
          reseau?: string
          reserve_le?: string | null
          simulation?: boolean
          simulation_echec?: boolean
          stats_relevees_le?: string | null
          statut?: string
          suivi_reseau?: Json | null
          tentatives?: number
          texte?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "publication_versions_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_versions_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publication_versions_publication_id_fkey"
            columns: ["publication_id"]
            isOneToOne: false
            referencedRelation: "publications"
            referencedColumns: ["id"]
          },
        ]
      }
      publications: {
        Row: {
          annulee_le: string | null
          auteur_id: string | null
          created_at: string
          fuseau_horaire: string
          gestionnaire_id: string
          id: string
          prevue_le: string | null
          publiee_le: string | null
          refus_commentaire: string | null
          statut: string
          texte_commun: string
          theme: string | null
          titre: string | null
          updated_at: string
          validation_demandee_le: string | null
          validation_requise: boolean
          validee_le: string | null
          validee_par: string | null
        }
        ComputedFields: never
        Insert: {
          annulee_le?: string | null
          auteur_id?: string | null
          created_at?: string
          fuseau_horaire?: string
          gestionnaire_id: string
          id?: string
          prevue_le?: string | null
          publiee_le?: string | null
          refus_commentaire?: string | null
          statut?: string
          texte_commun?: string
          theme?: string | null
          titre?: string | null
          updated_at?: string
          validation_demandee_le?: string | null
          validation_requise?: boolean
          validee_le?: string | null
          validee_par?: string | null
        }
        Update: {
          annulee_le?: string | null
          auteur_id?: string | null
          created_at?: string
          fuseau_horaire?: string
          gestionnaire_id?: string
          id?: string
          prevue_le?: string | null
          publiee_le?: string | null
          refus_commentaire?: string | null
          statut?: string
          texte_commun?: string
          theme?: string | null
          titre?: string | null
          updated_at?: string
          validation_demandee_le?: string | null
          validation_requise?: boolean
          validee_le?: string | null
          validee_par?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "publications_auteur_id_fkey"
            columns: ["auteur_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publications_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "publications_validee_par_fkey"
            columns: ["validee_par"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      quotas_api: {
        Row: {
          compteur: string
          consomme: number
          fournisseur: string
          jour: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          compteur: string
          consomme?: number
          fournisseur: string
          jour: string
          updated_at?: string
        }
        Update: {
          compteur?: string
          consomme?: number
          fournisseur?: string
          jour?: string
          updated_at?: string
        }
        Relationships: []
      }
      recommandations_assistants: {
        Row: {
          assistant_cible_id: string | null
          assistant_source_id: string | null
          canal_cible: string
          compte_cible_id: string | null
          contact_id: string | null
          contact_ouvert_id: string | null
          conversation_id: string | null
          conversation_ouverte_id: string | null
          created_at: string
          demande: string | null
          gestionnaire_id: string
          id: string
          lien: string
          nom_cible: string
          nom_source: string
          ouverte_le: string | null
        }
        ComputedFields: never
        Insert: {
          assistant_cible_id?: string | null
          assistant_source_id?: string | null
          canal_cible: string
          compte_cible_id?: string | null
          contact_id?: string | null
          contact_ouvert_id?: string | null
          conversation_id?: string | null
          conversation_ouverte_id?: string | null
          created_at?: string
          demande?: string | null
          gestionnaire_id: string
          id?: string
          lien: string
          nom_cible: string
          nom_source: string
          ouverte_le?: string | null
        }
        Update: {
          assistant_cible_id?: string | null
          assistant_source_id?: string | null
          canal_cible?: string
          compte_cible_id?: string | null
          contact_id?: string | null
          contact_ouvert_id?: string | null
          conversation_id?: string | null
          conversation_ouverte_id?: string | null
          created_at?: string
          demande?: string | null
          gestionnaire_id?: string
          id?: string
          lien?: string
          nom_cible?: string
          nom_source?: string
          ouverte_le?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recommandations_assistants_assistant_cible_id_fkey"
            columns: ["assistant_cible_id"]
            isOneToOne: false
            referencedRelation: "automatisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recommandations_assistants_assistant_source_id_fkey"
            columns: ["assistant_source_id"]
            isOneToOne: false
            referencedRelation: "automatisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recommandations_assistants_compte_cible_id_fkey"
            columns: ["compte_cible_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recommandations_assistants_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recommandations_assistants_contact_ouvert_id_fkey"
            columns: ["contact_ouvert_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recommandations_assistants_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recommandations_assistants_conversation_ouverte_id_fkey"
            columns: ["conversation_ouverte_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recommandations_assistants_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      regles_tva: {
        Row: {
          actif: boolean
          autoliquidation: boolean
          created_at: string
          exige_numero_tva: boolean
          id: string
          libelle: string
          mention: string
          pays: string
          taux: number
          type_client: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          actif?: boolean
          autoliquidation?: boolean
          created_at?: string
          exige_numero_tva?: boolean
          id?: string
          libelle: string
          mention?: string
          pays: string
          taux: number
          type_client: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          actif?: boolean
          autoliquidation?: boolean
          created_at?: string
          exige_numero_tva?: boolean
          id?: string
          libelle?: string
          mention?: string
          pays?: string
          taux?: number
          type_client?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "regles_tva_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      rendez_vous: {
        Row: {
          annule_le: string | null
          contact_id: string | null
          created_at: string
          debut: string
          deplace_le: string | null
          etablissement_id: string | null
          evenement_id: string
          fin: string | null
          fournisseur: string
          gestionnaire_id: string
          id: string
          nb_deplacements: number
          source: string
          statut: string
          titre: string | null
          updated_at: string
          verifie_le: string | null
        }
        ComputedFields: never
        Insert: {
          annule_le?: string | null
          contact_id?: string | null
          created_at?: string
          debut: string
          deplace_le?: string | null
          etablissement_id?: string | null
          evenement_id: string
          fin?: string | null
          fournisseur?: string
          gestionnaire_id: string
          id?: string
          nb_deplacements?: number
          source: string
          statut?: string
          titre?: string | null
          updated_at?: string
          verifie_le?: string | null
        }
        Update: {
          annule_le?: string | null
          contact_id?: string | null
          created_at?: string
          debut?: string
          deplace_le?: string | null
          etablissement_id?: string | null
          evenement_id?: string
          fin?: string | null
          fournisseur?: string
          gestionnaire_id?: string
          id?: string
          nb_deplacements?: number
          source?: string
          statut?: string
          titre?: string | null
          updated_at?: string
          verifie_le?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "rendez_vous_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rendez_vous_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rendez_vous_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      reponses_rapides: {
        Row: {
          contenu: string
          created_at: string
          gestionnaire_id: string
          id: string
          raccourci: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contenu: string
          created_at?: string
          gestionnaire_id: string
          id?: string
          raccourci: string
          updated_at?: string
        }
        Update: {
          contenu?: string
          created_at?: string
          gestionnaire_id?: string
          id?: string
          raccourci?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reponses_rapides_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_avis: {
        Row: {
          clic_le: string | null
          commande_id: string
          contact_id: string | null
          conversation_id: string | null
          created_at: string
          envoye_le: string | null
          etablissement_id: string
          gestionnaire_id: string
          id: string
          jeton: string | null
          motif: string | null
          moyen: string | null
          nature: string
          nb_clics: number
          probleme_signale: boolean
          reponse_le: string | null
          statut: string
        }
        ComputedFields: never
        Insert: {
          clic_le?: string | null
          commande_id: string
          contact_id?: string | null
          conversation_id?: string | null
          created_at?: string
          envoye_le?: string | null
          etablissement_id: string
          gestionnaire_id: string
          id?: string
          jeton?: string | null
          motif?: string | null
          moyen?: string | null
          nature?: string
          nb_clics?: number
          probleme_signale?: boolean
          reponse_le?: string | null
          statut: string
        }
        Update: {
          clic_le?: string | null
          commande_id?: string
          contact_id?: string | null
          conversation_id?: string | null
          created_at?: string
          envoye_le?: string | null
          etablissement_id?: string
          gestionnaire_id?: string
          id?: string
          jeton?: string | null
          motif?: string | null
          moyen?: string | null
          nature?: string
          nb_clics?: number
          probleme_signale?: boolean
          reponse_le?: string | null
          statut?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_avis_commande_id_fkey"
            columns: ["commande_id"]
            isOneToOne: true
            referencedRelation: "restaurant_commandes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_avis_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_avis_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_avis_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_avis_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_categories: {
        Row: {
          created_at: string
          description: string | null
          etablissement_id: string
          gestionnaire_id: string
          hubrise_cle: string | null
          id: string
          nom: string
          position: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          etablissement_id: string
          gestionnaire_id: string
          hubrise_cle?: string | null
          id?: string
          nom: string
          position?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          etablissement_id?: string
          gestionnaire_id?: string
          hubrise_cle?: string | null
          id?: string
          nom?: string
          position?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_categories_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_categories_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_commandes: {
        Row: {
          acceptee_auto: boolean
          acceptee_le: string | null
          adresse: Json | null
          alerte_acceptation_le: string | null
          alerte_finale_le: string | null
          alertes_allergie: NonNullable<Json>
          allergie_signalee_le: string | null
          annulee_le: string | null
          articles: NonNullable<Json>
          caisse_modifications: Json | null
          campagne_id: string | null
          canal: string
          consommation: Json | null
          contact_id: string | null
          conversation_id: string | null
          course_commandee_le: string | null
          created_at: string
          creneau: string | null
          delai_annonce: string | null
          demonstration: boolean
          devise: string
          en_livraison_le: string | null
          en_preparation_le: string | null
          etablissement_id: string
          frais_livraison: number
          frais_service: number
          gestionnaire_id: string
          heure_confirmee_caisse: string | null
          hubrise_alerte_le: string | null
          hubrise_envoyee_le: string | null
          hubrise_erreur: string | null
          hubrise_order_id: string | null
          hubrise_prochain_essai_le: string | null
          hubrise_relais_erreur: string | null
          hubrise_statut: string | null
          hubrise_statut_caisse: string | null
          hubrise_tentatives: number
          id: string
          intervention_humaine: boolean | null
          lien_echec_le: string | null
          lien_erreur: string | null
          lien_essais: number
          lien_relance_fin: string | null
          lien_relance_le: string | null
          livraison_annulee_par_restaurant: boolean
          livraison_arrivee_eta: string | null
          livraison_bascule_de: string | null
          livraison_bascule_le: string | null
          livraison_creation_prevue_le: string | null
          livraison_creations: number
          livraison_devis_compares: Json | null
          livraison_devis_expire_le: string | null
          livraison_devis_id: string | null
          livraison_devise: string | null
          livraison_erreur: string | null
          livraison_frais: number | null
          livraison_frais_prevus: number | null
          livraison_id: string | null
          livraison_job_id: string | null
          livraison_livreur: Json | null
          livraison_maj_le: string | null
          livraison_mode_test: boolean | null
          livraison_prestataire: string | null
          livraison_prochain_essai_le: string | null
          livraison_prochaine_verif_le: string | null
          livraison_reference: string | null
          livraison_retrait_eta: string | null
          livraison_statut: string | null
          livraison_suivi_url: string | null
          livraison_tentatives: number
          livraison_transporteur: string | null
          livreur_nom: string | null
          livreur_telephone: string | null
          livreurs_prevenus_le: string | null
          metier: string
          mode: string
          motif_annulation: string | null
          motif_refus: string | null
          motif_refus_produit: string | null
          motif_refus_type: string | null
          nom_client: string | null
          numero: number
          paiement_fournisseur: string | null
          paiement_lien_tableau: string | null
          paiement_mode: string
          paiement_mode_test: boolean
          paiement_moyen: string | null
          paiement_reference: string | null
          paiement_statut: string
          payee_le: string | null
          pret_estime_le: string | null
          prete_le: string | null
          reclamation_geste: string | null
          reclamation_le: string | null
          reclamation_resume: string | null
          recue_le: string | null
          refus_automatique: boolean
          refusee_le: string | null
          remarque: string | null
          rembourse_le: string | null
          remboursement: Json | null
          remise: number
          remises: Json | null
          sous_total: number
          statut: string
          suivi_client: NonNullable<Json>
          table_nom: string | null
          telephone_client: string | null
          temps_estime_minutes: number | null
          terminee_le: string | null
          total: number
          updated_at: string
          vente_additionnelle: Json | null
        }
        ComputedFields: never
        Insert: {
          acceptee_auto?: boolean
          acceptee_le?: string | null
          adresse?: Json | null
          alerte_acceptation_le?: string | null
          alerte_finale_le?: string | null
          alertes_allergie?: NonNullable<Json>
          allergie_signalee_le?: string | null
          annulee_le?: string | null
          articles: NonNullable<Json>
          caisse_modifications?: Json | null
          campagne_id?: string | null
          canal: string
          consommation?: Json | null
          contact_id?: string | null
          conversation_id?: string | null
          course_commandee_le?: string | null
          created_at?: string
          creneau?: string | null
          delai_annonce?: string | null
          demonstration?: boolean
          devise: string
          en_livraison_le?: string | null
          en_preparation_le?: string | null
          etablissement_id: string
          frais_livraison?: number
          frais_service?: number
          gestionnaire_id: string
          heure_confirmee_caisse?: string | null
          hubrise_alerte_le?: string | null
          hubrise_envoyee_le?: string | null
          hubrise_erreur?: string | null
          hubrise_order_id?: string | null
          hubrise_prochain_essai_le?: string | null
          hubrise_relais_erreur?: string | null
          hubrise_statut?: string | null
          hubrise_statut_caisse?: string | null
          hubrise_tentatives?: number
          id?: string
          intervention_humaine?: boolean | null
          lien_echec_le?: string | null
          lien_erreur?: string | null
          lien_essais?: number
          lien_relance_fin?: string | null
          lien_relance_le?: string | null
          livraison_annulee_par_restaurant?: boolean
          livraison_arrivee_eta?: string | null
          livraison_bascule_de?: string | null
          livraison_bascule_le?: string | null
          livraison_creation_prevue_le?: string | null
          livraison_creations?: number
          livraison_devis_compares?: Json | null
          livraison_devis_expire_le?: string | null
          livraison_devis_id?: string | null
          livraison_devise?: string | null
          livraison_erreur?: string | null
          livraison_frais?: number | null
          livraison_frais_prevus?: number | null
          livraison_id?: string | null
          livraison_job_id?: string | null
          livraison_livreur?: Json | null
          livraison_maj_le?: string | null
          livraison_mode_test?: boolean | null
          livraison_prestataire?: string | null
          livraison_prochain_essai_le?: string | null
          livraison_prochaine_verif_le?: string | null
          livraison_reference?: string | null
          livraison_retrait_eta?: string | null
          livraison_statut?: string | null
          livraison_suivi_url?: string | null
          livraison_tentatives?: number
          livraison_transporteur?: string | null
          livreur_nom?: string | null
          livreur_telephone?: string | null
          livreurs_prevenus_le?: string | null
          metier?: string
          mode: string
          motif_annulation?: string | null
          motif_refus?: string | null
          motif_refus_produit?: string | null
          motif_refus_type?: string | null
          nom_client?: string | null
          numero: number
          paiement_fournisseur?: string | null
          paiement_lien_tableau?: string | null
          paiement_mode: string
          paiement_mode_test?: boolean
          paiement_moyen?: string | null
          paiement_reference?: string | null
          paiement_statut?: string
          payee_le?: string | null
          pret_estime_le?: string | null
          prete_le?: string | null
          reclamation_geste?: string | null
          reclamation_le?: string | null
          reclamation_resume?: string | null
          recue_le?: string | null
          refus_automatique?: boolean
          refusee_le?: string | null
          remarque?: string | null
          rembourse_le?: string | null
          remboursement?: Json | null
          remise?: number
          remises?: Json | null
          sous_total: number
          statut?: string
          suivi_client?: NonNullable<Json>
          table_nom?: string | null
          telephone_client?: string | null
          temps_estime_minutes?: number | null
          terminee_le?: string | null
          total: number
          updated_at?: string
          vente_additionnelle?: Json | null
        }
        Update: {
          acceptee_auto?: boolean
          acceptee_le?: string | null
          adresse?: Json | null
          alerte_acceptation_le?: string | null
          alerte_finale_le?: string | null
          alertes_allergie?: NonNullable<Json>
          allergie_signalee_le?: string | null
          annulee_le?: string | null
          articles?: NonNullable<Json>
          caisse_modifications?: Json | null
          campagne_id?: string | null
          canal?: string
          consommation?: Json | null
          contact_id?: string | null
          conversation_id?: string | null
          course_commandee_le?: string | null
          created_at?: string
          creneau?: string | null
          delai_annonce?: string | null
          demonstration?: boolean
          devise?: string
          en_livraison_le?: string | null
          en_preparation_le?: string | null
          etablissement_id?: string
          frais_livraison?: number
          frais_service?: number
          gestionnaire_id?: string
          heure_confirmee_caisse?: string | null
          hubrise_alerte_le?: string | null
          hubrise_envoyee_le?: string | null
          hubrise_erreur?: string | null
          hubrise_order_id?: string | null
          hubrise_prochain_essai_le?: string | null
          hubrise_relais_erreur?: string | null
          hubrise_statut?: string | null
          hubrise_statut_caisse?: string | null
          hubrise_tentatives?: number
          id?: string
          intervention_humaine?: boolean | null
          lien_echec_le?: string | null
          lien_erreur?: string | null
          lien_essais?: number
          lien_relance_fin?: string | null
          lien_relance_le?: string | null
          livraison_annulee_par_restaurant?: boolean
          livraison_arrivee_eta?: string | null
          livraison_bascule_de?: string | null
          livraison_bascule_le?: string | null
          livraison_creation_prevue_le?: string | null
          livraison_creations?: number
          livraison_devis_compares?: Json | null
          livraison_devis_expire_le?: string | null
          livraison_devis_id?: string | null
          livraison_devise?: string | null
          livraison_erreur?: string | null
          livraison_frais?: number | null
          livraison_frais_prevus?: number | null
          livraison_id?: string | null
          livraison_job_id?: string | null
          livraison_livreur?: Json | null
          livraison_maj_le?: string | null
          livraison_mode_test?: boolean | null
          livraison_prestataire?: string | null
          livraison_prochain_essai_le?: string | null
          livraison_prochaine_verif_le?: string | null
          livraison_reference?: string | null
          livraison_retrait_eta?: string | null
          livraison_statut?: string | null
          livraison_suivi_url?: string | null
          livraison_tentatives?: number
          livraison_transporteur?: string | null
          livreur_nom?: string | null
          livreur_telephone?: string | null
          livreurs_prevenus_le?: string | null
          metier?: string
          mode?: string
          motif_annulation?: string | null
          motif_refus?: string | null
          motif_refus_produit?: string | null
          motif_refus_type?: string | null
          nom_client?: string | null
          numero?: number
          paiement_fournisseur?: string | null
          paiement_lien_tableau?: string | null
          paiement_mode?: string
          paiement_mode_test?: boolean
          paiement_moyen?: string | null
          paiement_reference?: string | null
          paiement_statut?: string
          payee_le?: string | null
          pret_estime_le?: string | null
          prete_le?: string | null
          reclamation_geste?: string | null
          reclamation_le?: string | null
          reclamation_resume?: string | null
          recue_le?: string | null
          refus_automatique?: boolean
          refusee_le?: string | null
          remarque?: string | null
          rembourse_le?: string | null
          remboursement?: Json | null
          remise?: number
          remises?: Json | null
          sous_total?: number
          statut?: string
          suivi_client?: NonNullable<Json>
          table_nom?: string | null
          telephone_client?: string | null
          temps_estime_minutes?: number | null
          terminee_le?: string | null
          total?: number
          updated_at?: string
          vente_additionnelle?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_commandes_campagne_id_fkey"
            columns: ["campagne_id"]
            isOneToOne: false
            referencedRelation: "campagnes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_commandes_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_commandes_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_commandes_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_commandes_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_comptes_paiement: {
        Row: {
          cle_apercu: string | null
          cles_chiffrees: string
          compte_nom: string | null
          created_at: string
          derniere_erreur: string | null
          etablissement_id: string
          fournisseur: string
          gestionnaire_id: string
          id: string
          mode_test: boolean
          notification: string
          statut: string
          updated_at: string
          verifie_le: string | null
          webhook_id: string | null
        }
        ComputedFields: never
        Insert: {
          cle_apercu?: string | null
          cles_chiffrees: string
          compte_nom?: string | null
          created_at?: string
          derniere_erreur?: string | null
          etablissement_id: string
          fournisseur: string
          gestionnaire_id: string
          id?: string
          mode_test?: boolean
          notification?: string
          statut?: string
          updated_at?: string
          verifie_le?: string | null
          webhook_id?: string | null
        }
        Update: {
          cle_apercu?: string | null
          cles_chiffrees?: string
          compte_nom?: string | null
          created_at?: string
          derniere_erreur?: string | null
          etablissement_id?: string
          fournisseur?: string
          gestionnaire_id?: string
          id?: string
          mode_test?: boolean
          notification?: string
          statut?: string
          updated_at?: string
          verifie_le?: string | null
          webhook_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_comptes_paiement_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: true
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_comptes_paiement_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_contenus_interactifs: {
        Row: {
          compte_cle: string
          content_sid: string
          created_at: string
          empreinte: string
          gestionnaire_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          compte_cle: string
          content_sid: string
          created_at?: string
          empreinte: string
          gestionnaire_id: string
          id?: string
        }
        Update: {
          compte_cle?: string
          content_sid?: string
          created_at?: string
          empreinte?: string
          gestionnaire_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_contenus_interactifs_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_etablissements: {
        Row: {
          acceptation_auto_payees: boolean
          adresse_id: string | null
          cadence_max_par_creneau: number | null
          channel_account_id: string | null
          commandes_actives: boolean
          created_at: string
          debut_service_soir: string
          delai_acceptation_minutes: number
          demonstration: boolean
          dernier_numero_commande: number
          devise: string
          experience: NonNullable<Json>
          fidelisation: NonNullable<Json>
          fuseau_horaire: string
          gestionnaire_id: string
          horaires_commande: NonNullable<Json>
          horaires_mode: string
          id: string
          intervalle_retrait_minutes: number
          livraison: NonNullable<Json>
          menu_source: string
          metier: string
          modes: string[]
          nom: string
          paiement: NonNullable<Json>
          paiement_connecte: string | null
          pause_jusqu_au: string | null
          position: number
          preparation_minutes: number
          reglages_commerce: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          acceptation_auto_payees?: boolean
          adresse_id?: string | null
          cadence_max_par_creneau?: number | null
          channel_account_id?: string | null
          commandes_actives?: boolean
          created_at?: string
          debut_service_soir?: string
          delai_acceptation_minutes?: number
          demonstration?: boolean
          dernier_numero_commande?: number
          devise?: string
          experience?: NonNullable<Json>
          fidelisation?: NonNullable<Json>
          fuseau_horaire?: string
          gestionnaire_id: string
          horaires_commande?: NonNullable<Json>
          horaires_mode?: string
          id?: string
          intervalle_retrait_minutes?: number
          livraison?: NonNullable<Json>
          menu_source?: string
          metier?: string
          modes?: string[]
          nom: string
          paiement?: NonNullable<Json>
          paiement_connecte?: string | null
          pause_jusqu_au?: string | null
          position?: number
          preparation_minutes?: number
          reglages_commerce?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          acceptation_auto_payees?: boolean
          adresse_id?: string | null
          cadence_max_par_creneau?: number | null
          channel_account_id?: string | null
          commandes_actives?: boolean
          created_at?: string
          debut_service_soir?: string
          delai_acceptation_minutes?: number
          demonstration?: boolean
          dernier_numero_commande?: number
          devise?: string
          experience?: NonNullable<Json>
          fidelisation?: NonNullable<Json>
          fuseau_horaire?: string
          gestionnaire_id?: string
          horaires_commande?: NonNullable<Json>
          horaires_mode?: string
          id?: string
          intervalle_retrait_minutes?: number
          livraison?: NonNullable<Json>
          menu_source?: string
          metier?: string
          modes?: string[]
          nom?: string
          paiement?: NonNullable<Json>
          paiement_connecte?: string | null
          pause_jusqu_au?: string | null
          position?: number
          preparation_minutes?: number
          reglages_commerce?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_etablissements_adresse_id_fkey"
            columns: ["adresse_id"]
            isOneToOne: false
            referencedRelation: "adresses_entreprise"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_etablissements_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_etablissements_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_flow_sessions: {
        Row: {
          channel_account_id: string
          contact_id: string | null
          conversation_id: string
          created_at: string
          etablissement_id: string
          expire_le: string
          gestionnaire_id: string
          jeton: string
          termine_le: string | null
        }
        ComputedFields: never
        Insert: {
          channel_account_id: string
          contact_id?: string | null
          conversation_id: string
          created_at?: string
          etablissement_id: string
          expire_le: string
          gestionnaire_id: string
          jeton: string
          termine_le?: string | null
        }
        Update: {
          channel_account_id?: string
          contact_id?: string | null
          conversation_id?: string
          created_at?: string
          etablissement_id?: string
          expire_le?: string
          gestionnaire_id?: string
          jeton?: string
          termine_le?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_flow_sessions_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: false
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_flow_sessions_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_flow_sessions_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_flow_sessions_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_flow_sessions_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_flows: {
        Row: {
          accueil: Json | null
          channel_account_id: string
          cle_envoyee_le: string | null
          cle_privee_chiffree: string | null
          cle_publique: string | null
          created_at: string
          diagnostic_le: string | null
          erreur: string | null
          erreur_code: number | null
          flow_brouillon_id: string | null
          flow_id: string | null
          flow_version: number | null
          gestionnaire_id: string
          id: string
          meta_diagnostic: Json | null
          publie_le: string | null
          statut: string
          suggestions: NonNullable<Json>
          suggestions_appliquees_le: string | null
          suggestions_erreur: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accueil?: Json | null
          channel_account_id: string
          cle_envoyee_le?: string | null
          cle_privee_chiffree?: string | null
          cle_publique?: string | null
          created_at?: string
          diagnostic_le?: string | null
          erreur?: string | null
          erreur_code?: number | null
          flow_brouillon_id?: string | null
          flow_id?: string | null
          flow_version?: number | null
          gestionnaire_id: string
          id?: string
          meta_diagnostic?: Json | null
          publie_le?: string | null
          statut?: string
          suggestions?: NonNullable<Json>
          suggestions_appliquees_le?: string | null
          suggestions_erreur?: string | null
          updated_at?: string
        }
        Update: {
          accueil?: Json | null
          channel_account_id?: string
          cle_envoyee_le?: string | null
          cle_privee_chiffree?: string | null
          cle_publique?: string | null
          created_at?: string
          diagnostic_le?: string | null
          erreur?: string | null
          erreur_code?: number | null
          flow_brouillon_id?: string | null
          flow_id?: string | null
          flow_version?: number | null
          gestionnaire_id?: string
          id?: string
          meta_diagnostic?: Json | null
          publie_le?: string | null
          statut?: string
          suggestions?: NonNullable<Json>
          suggestions_appliquees_le?: string | null
          suggestions_erreur?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_flows_channel_account_id_fkey"
            columns: ["channel_account_id"]
            isOneToOne: true
            referencedRelation: "channel_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_flows_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_formules: {
        Row: {
          created_at: string
          description: string | null
          etablissement_id: string
          etapes: NonNullable<Json>
          gestionnaire_id: string
          id: string
          jours: number[]
          nom: string
          photo_chemin: string | null
          position: number
          prix: number
          ref_caisse: string | null
          service: string
          statut: string
          taux_tva: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          etablissement_id: string
          etapes?: NonNullable<Json>
          gestionnaire_id: string
          id?: string
          jours?: number[]
          nom: string
          photo_chemin?: string | null
          position?: number
          prix: number
          ref_caisse?: string | null
          service?: string
          statut?: string
          taux_tva?: number | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          etablissement_id?: string
          etapes?: NonNullable<Json>
          gestionnaire_id?: string
          id?: string
          jours?: number[]
          nom?: string
          photo_chemin?: string | null
          position?: number
          prix?: number
          ref_caisse?: string | null
          service?: string
          statut?: string
          taux_tva?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_formules_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_formules_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_groupes_options: {
        Row: {
          choix: string
          created_at: string
          etablissement_id: string | null
          gestionnaire_id: string
          hubrise_cle: string | null
          id: string
          maximum: number
          minimum: number
          nom: string
          obligatoire: boolean
          options: NonNullable<Json>
          position: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          choix?: string
          created_at?: string
          etablissement_id?: string | null
          gestionnaire_id: string
          hubrise_cle?: string | null
          id?: string
          maximum?: number
          minimum?: number
          nom: string
          obligatoire?: boolean
          options?: NonNullable<Json>
          position?: number
          updated_at?: string
        }
        Update: {
          choix?: string
          created_at?: string
          etablissement_id?: string | null
          gestionnaire_id?: string
          hubrise_cle?: string | null
          id?: string
          maximum?: number
          minimum?: number
          nom?: string
          obligatoire?: boolean
          options?: NonNullable<Json>
          position?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_groupes_options_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_groupes_options_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_hubrise: {
        Row: {
          account_id: string
          account_name: string | null
          callback_actif: boolean
          catalog_id: string | null
          catalog_name: string | null
          catalogue_empreinte: string | null
          charge_livraison_nom: string | null
          charge_livraison_ref: string | null
          charge_service_nom: string | null
          charge_service_ref: string | null
          clients_erreur: string | null
          created_at: string
          customer_list_id: string | null
          customer_list_name: string | null
          derniere_erreur: string | null
          derniere_synchro_le: string | null
          devise: string | null
          echec_le: string | null
          envoyer_commandes: boolean
          etablissement_id: string
          fuseau: string | null
          gestionnaire_id: string
          horaires_caisse: boolean
          id: string
          import_auto: boolean
          inventaire_empreinte: string | null
          jeton_chiffre: string
          limite_jusqu_au: string | null
          location_erreur: string | null
          location_id: string
          location_infos: Json | null
          location_lue_le: string | null
          location_name: string | null
          pause_par_caisse: boolean
          prochaine_synchro_le: string | null
          statut: string
          synchro_erreur: string | null
          synchro_resume: NonNullable<Json>
          synchro_statut: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          account_name?: string | null
          callback_actif?: boolean
          catalog_id?: string | null
          catalog_name?: string | null
          catalogue_empreinte?: string | null
          charge_livraison_nom?: string | null
          charge_livraison_ref?: string | null
          charge_service_nom?: string | null
          charge_service_ref?: string | null
          clients_erreur?: string | null
          created_at?: string
          customer_list_id?: string | null
          customer_list_name?: string | null
          derniere_erreur?: string | null
          derniere_synchro_le?: string | null
          devise?: string | null
          echec_le?: string | null
          envoyer_commandes?: boolean
          etablissement_id: string
          fuseau?: string | null
          gestionnaire_id: string
          horaires_caisse?: boolean
          id?: string
          import_auto?: boolean
          inventaire_empreinte?: string | null
          jeton_chiffre: string
          limite_jusqu_au?: string | null
          location_erreur?: string | null
          location_id: string
          location_infos?: Json | null
          location_lue_le?: string | null
          location_name?: string | null
          pause_par_caisse?: boolean
          prochaine_synchro_le?: string | null
          statut?: string
          synchro_erreur?: string | null
          synchro_resume?: NonNullable<Json>
          synchro_statut?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          account_name?: string | null
          callback_actif?: boolean
          catalog_id?: string | null
          catalog_name?: string | null
          catalogue_empreinte?: string | null
          charge_livraison_nom?: string | null
          charge_livraison_ref?: string | null
          charge_service_nom?: string | null
          charge_service_ref?: string | null
          clients_erreur?: string | null
          created_at?: string
          customer_list_id?: string | null
          customer_list_name?: string | null
          derniere_erreur?: string | null
          derniere_synchro_le?: string | null
          devise?: string | null
          echec_le?: string | null
          envoyer_commandes?: boolean
          etablissement_id?: string
          fuseau?: string | null
          gestionnaire_id?: string
          horaires_caisse?: boolean
          id?: string
          import_auto?: boolean
          inventaire_empreinte?: string | null
          jeton_chiffre?: string
          limite_jusqu_au?: string | null
          location_erreur?: string | null
          location_id?: string
          location_infos?: Json | null
          location_lue_le?: string | null
          location_name?: string | null
          pause_par_caisse?: boolean
          prochaine_synchro_le?: string | null
          statut?: string
          synchro_erreur?: string | null
          synchro_resume?: NonNullable<Json>
          synchro_statut?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_hubrise_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: true
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_hubrise_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_hubrise_clients: {
        Row: {
          anonymise_le: string | null
          contact_id: string
          created_at: string
          customer_id: string
          customer_list_id: string
          etablissement_id: string
          gestionnaire_id: string
          id: string
          maj_le: string
        }
        ComputedFields: never
        Insert: {
          anonymise_le?: string | null
          contact_id: string
          created_at?: string
          customer_id: string
          customer_list_id: string
          etablissement_id: string
          gestionnaire_id: string
          id?: string
          maj_le?: string
        }
        Update: {
          anonymise_le?: string | null
          contact_id?: string
          created_at?: string
          customer_id?: string
          customer_list_id?: string
          etablissement_id?: string
          gestionnaire_id?: string
          id?: string
          maj_le?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_hubrise_clients_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_hubrise_clients_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_hubrise_clients_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_imports: {
        Row: {
          brouillon: Json | null
          created_at: string
          erreur: string | null
          etablissement_id: string
          fichiers: NonNullable<Json>
          gestionnaire_id: string
          id: string
          nb_pages: number | null
          statut: string
          updated_at: string
          valide_le: string | null
        }
        ComputedFields: never
        Insert: {
          brouillon?: Json | null
          created_at?: string
          erreur?: string | null
          etablissement_id: string
          fichiers?: NonNullable<Json>
          gestionnaire_id: string
          id?: string
          nb_pages?: number | null
          statut?: string
          updated_at?: string
          valide_le?: string | null
        }
        Update: {
          brouillon?: Json | null
          created_at?: string
          erreur?: string | null
          etablissement_id?: string
          fichiers?: NonNullable<Json>
          gestionnaire_id?: string
          id?: string
          nb_pages?: number | null
          statut?: string
          updated_at?: string
          valide_le?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_imports_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_imports_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_paiements: {
        Row: {
          client_secret_chiffre: string | null
          code: string | null
          commande_id: string
          compte_id: string | null
          created_at: string
          derniere_verification_le: string | null
          devise: string
          etablissement_id: string
          expire_le: string
          fournisseur: string
          gestionnaire_id: string
          id: string
          interface: string
          lien_tableau: string | null
          mode_test: boolean
          montant: number
          moyen: string | null
          obligatoire: boolean
          payee_le: string | null
          rappel_envoye_le: string | null
          reference_externe: string
          reference_paiement: string | null
          statut: string
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          client_secret_chiffre?: string | null
          code?: string | null
          commande_id: string
          compte_id?: string | null
          created_at?: string
          derniere_verification_le?: string | null
          devise: string
          etablissement_id: string
          expire_le: string
          fournisseur: string
          gestionnaire_id: string
          id?: string
          interface?: string
          lien_tableau?: string | null
          mode_test?: boolean
          montant: number
          moyen?: string | null
          obligatoire?: boolean
          payee_le?: string | null
          rappel_envoye_le?: string | null
          reference_externe: string
          reference_paiement?: string | null
          statut?: string
          updated_at?: string
          url: string
        }
        Update: {
          client_secret_chiffre?: string | null
          code?: string | null
          commande_id?: string
          compte_id?: string | null
          created_at?: string
          derniere_verification_le?: string | null
          devise?: string
          etablissement_id?: string
          expire_le?: string
          fournisseur?: string
          gestionnaire_id?: string
          id?: string
          interface?: string
          lien_tableau?: string | null
          mode_test?: boolean
          montant?: number
          moyen?: string | null
          obligatoire?: boolean
          payee_le?: string | null
          rappel_envoye_le?: string | null
          reference_externe?: string
          reference_paiement?: string | null
          statut?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_paiements_commande_id_fkey"
            columns: ["commande_id"]
            isOneToOne: false
            referencedRelation: "restaurant_commandes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_paiements_compte_id_fkey"
            columns: ["compte_id"]
            isOneToOne: false
            referencedRelation: "restaurant_comptes_paiement"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_paiements_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_paiements_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_paniers: {
        Row: {
          adresse: Json | null
          adresse_habituelle_refusee: boolean
          articles: NonNullable<Json>
          code_promo: string | null
          commande_reprise_id: string | null
          contact_id: string | null
          conversation_id: string
          created_at: string
          creneau: string | null
          derniere_activite_le: string
          etablissement_choisi: boolean
          etablissement_id: string
          etape_attendue: string | null
          etape_posee_le: string | null
          gestionnaire_id: string
          id: string
          livraison_devis: Json | null
          metier: string
          mode: string | null
          nom_client: string | null
          nom_demande_le: string | null
          paiement: string | null
          produit_en_cours: Json | null
          rappel_envoye_le: string | null
          recap_empreinte: string | null
          recap_le: string | null
          remarque: string | null
          statut: string
          table_nom: string | null
          telephone_client: string | null
          updated_at: string
          validation_demandee: string | null
          vente_additionnelle: string | null
          vente_detail: Json | null
        }
        ComputedFields: never
        Insert: {
          adresse?: Json | null
          adresse_habituelle_refusee?: boolean
          articles?: NonNullable<Json>
          code_promo?: string | null
          commande_reprise_id?: string | null
          contact_id?: string | null
          conversation_id: string
          created_at?: string
          creneau?: string | null
          derniere_activite_le?: string
          etablissement_choisi?: boolean
          etablissement_id: string
          etape_attendue?: string | null
          etape_posee_le?: string | null
          gestionnaire_id: string
          id?: string
          livraison_devis?: Json | null
          metier?: string
          mode?: string | null
          nom_client?: string | null
          nom_demande_le?: string | null
          paiement?: string | null
          produit_en_cours?: Json | null
          rappel_envoye_le?: string | null
          recap_empreinte?: string | null
          recap_le?: string | null
          remarque?: string | null
          statut?: string
          table_nom?: string | null
          telephone_client?: string | null
          updated_at?: string
          validation_demandee?: string | null
          vente_additionnelle?: string | null
          vente_detail?: Json | null
        }
        Update: {
          adresse?: Json | null
          adresse_habituelle_refusee?: boolean
          articles?: NonNullable<Json>
          code_promo?: string | null
          commande_reprise_id?: string | null
          contact_id?: string | null
          conversation_id?: string
          created_at?: string
          creneau?: string | null
          derniere_activite_le?: string
          etablissement_choisi?: boolean
          etablissement_id?: string
          etape_attendue?: string | null
          etape_posee_le?: string | null
          gestionnaire_id?: string
          id?: string
          livraison_devis?: Json | null
          metier?: string
          mode?: string | null
          nom_client?: string | null
          nom_demande_le?: string | null
          paiement?: string | null
          produit_en_cours?: Json | null
          rappel_envoye_le?: string | null
          recap_empreinte?: string | null
          recap_le?: string | null
          remarque?: string | null
          statut?: string
          table_nom?: string | null
          telephone_client?: string | null
          updated_at?: string
          validation_demandee?: string | null
          vente_additionnelle?: string | null
          vente_detail?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_paniers_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_paniers_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_paniers_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_paniers_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_produits: {
        Row: {
          allergenes: string[]
          categorie_id: string
          created_at: string
          description: string | null
          etablissement_id: string
          geres_par_caisse: string[]
          gestionnaire_id: string
          groupes_options: string[]
          hubrise_cle: string | null
          hubrise_produit_nom: string | null
          hubrise_produit_ref: string | null
          hubrise_sku_nom: string | null
          hubrise_sku_ref: string | null
          id: string
          jours: number[]
          mentions: string[]
          nom: string
          photo_chemin: string | null
          position: number
          prix: number
          ref_caisse: string | null
          rupture_par_caisse: boolean
          service: string
          statut: string
          suggestions: string[]
          taux_tva: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allergenes?: string[]
          categorie_id: string
          created_at?: string
          description?: string | null
          etablissement_id: string
          geres_par_caisse?: string[]
          gestionnaire_id: string
          groupes_options?: string[]
          hubrise_cle?: string | null
          hubrise_produit_nom?: string | null
          hubrise_produit_ref?: string | null
          hubrise_sku_nom?: string | null
          hubrise_sku_ref?: string | null
          id?: string
          jours?: number[]
          mentions?: string[]
          nom: string
          photo_chemin?: string | null
          position?: number
          prix: number
          ref_caisse?: string | null
          rupture_par_caisse?: boolean
          service?: string
          statut?: string
          suggestions?: string[]
          taux_tva?: number | null
          updated_at?: string
        }
        Update: {
          allergenes?: string[]
          categorie_id?: string
          created_at?: string
          description?: string | null
          etablissement_id?: string
          geres_par_caisse?: string[]
          gestionnaire_id?: string
          groupes_options?: string[]
          hubrise_cle?: string | null
          hubrise_produit_nom?: string | null
          hubrise_produit_ref?: string | null
          hubrise_sku_nom?: string | null
          hubrise_sku_ref?: string | null
          id?: string
          jours?: number[]
          mentions?: string[]
          nom?: string
          photo_chemin?: string | null
          position?: number
          prix?: number
          ref_caisse?: string | null
          rupture_par_caisse?: boolean
          service?: string
          statut?: string
          suggestions?: string[]
          taux_tva?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_produits_categorie_id_fkey"
            columns: ["categorie_id"]
            isOneToOne: false
            referencedRelation: "restaurant_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_produits_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_produits_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_reclamations: {
        Row: {
          absent_signale: boolean
          absents: string[]
          articles: NonNullable<Json>
          client_prevenu: boolean | null
          commande_id: string
          contact_id: string | null
          conversation_id: string | null
          created_at: string
          description: string
          etablissement_id: string
          etape: string | null
          geste: Json | null
          geste_annule_le: string | null
          gestionnaire_id: string
          historique: NonNullable<Json>
          id: string
          maj_le: string
          mode: string
          motif_detail: string | null
          motif_transfert: string | null
          photos: string[]
          plats: string[]
          rappel_validation_le: string | null
          refuse_le: string | null
          relances: number
          remboursement_demande: boolean
          resume: string
          statut: string
          traitee_sans_equipe: boolean
          type: string | null
          valide_le: string | null
          verifie: boolean
        }
        ComputedFields: never
        Insert: {
          absent_signale?: boolean
          absents?: string[]
          articles?: NonNullable<Json>
          client_prevenu?: boolean | null
          commande_id: string
          contact_id?: string | null
          conversation_id?: string | null
          created_at?: string
          description?: string
          etablissement_id: string
          etape?: string | null
          geste?: Json | null
          geste_annule_le?: string | null
          gestionnaire_id: string
          historique?: NonNullable<Json>
          id?: string
          maj_le?: string
          mode: string
          motif_detail?: string | null
          motif_transfert?: string | null
          photos?: string[]
          plats?: string[]
          rappel_validation_le?: string | null
          refuse_le?: string | null
          relances?: number
          remboursement_demande?: boolean
          resume?: string
          statut?: string
          traitee_sans_equipe?: boolean
          type?: string | null
          valide_le?: string | null
          verifie?: boolean
        }
        Update: {
          absent_signale?: boolean
          absents?: string[]
          articles?: NonNullable<Json>
          client_prevenu?: boolean | null
          commande_id?: string
          contact_id?: string | null
          conversation_id?: string | null
          created_at?: string
          description?: string
          etablissement_id?: string
          etape?: string | null
          geste?: Json | null
          geste_annule_le?: string | null
          gestionnaire_id?: string
          historique?: NonNullable<Json>
          id?: string
          maj_le?: string
          mode?: string
          motif_detail?: string | null
          motif_transfert?: string | null
          photos?: string[]
          plats?: string[]
          rappel_validation_le?: string | null
          refuse_le?: string | null
          relances?: number
          remboursement_demande?: boolean
          resume?: string
          statut?: string
          traitee_sans_equipe?: boolean
          type?: string | null
          valide_le?: string | null
          verifie?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_reclamations_commande_id_fkey"
            columns: ["commande_id"]
            isOneToOne: true
            referencedRelation: "restaurant_commandes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_reclamations_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_reclamations_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_reclamations_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_reclamations_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_stuart: {
        Row: {
          client_id_apercu: string | null
          created_at: string
          dernier_webhook_le: string | null
          derniere_erreur: string | null
          etablissement_id: string
          gestionnaire_id: string
          id: string
          identifiants_chiffres: string
          jeton_chiffre: string | null
          jeton_demande_le: string | null
          jeton_expire_le: string | null
          mode_test: boolean
          statut: string
          telephone_retrait: string
          updated_at: string
          verifie_le: string | null
          webhook_cle_chiffree: string | null
          webhook_erreur: string | null
          webhook_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_id_apercu?: string | null
          created_at?: string
          dernier_webhook_le?: string | null
          derniere_erreur?: string | null
          etablissement_id: string
          gestionnaire_id: string
          id?: string
          identifiants_chiffres: string
          jeton_chiffre?: string | null
          jeton_demande_le?: string | null
          jeton_expire_le?: string | null
          mode_test?: boolean
          statut?: string
          telephone_retrait: string
          updated_at?: string
          verifie_le?: string | null
          webhook_cle_chiffree?: string | null
          webhook_erreur?: string | null
          webhook_id?: string | null
        }
        Update: {
          client_id_apercu?: string | null
          created_at?: string
          dernier_webhook_le?: string | null
          derniere_erreur?: string | null
          etablissement_id?: string
          gestionnaire_id?: string
          id?: string
          identifiants_chiffres?: string
          jeton_chiffre?: string | null
          jeton_demande_le?: string | null
          jeton_expire_le?: string | null
          mode_test?: boolean
          statut?: string
          telephone_retrait?: string
          updated_at?: string
          verifie_le?: string | null
          webhook_cle_chiffree?: string | null
          webhook_erreur?: string | null
          webhook_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_stuart_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: true
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_stuart_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_tables: {
        Row: {
          created_at: string
          etablissement_id: string
          gestionnaire_id: string
          id: string
          nom: string
          position: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          etablissement_id: string
          gestionnaire_id: string
          id?: string
          nom: string
          position?: number
        }
        Update: {
          created_at?: string
          etablissement_id?: string
          gestionnaire_id?: string
          id?: string
          nom?: string
          position?: number
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_tables_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: false
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_tables_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      restaurant_uber_direct: {
        Row: {
          client_id_apercu: string | null
          created_at: string
          customer_id: string
          dernier_webhook_le: string | null
          derniere_erreur: string | null
          etablissement_id: string
          gestionnaire_id: string
          id: string
          identifiants_chiffres: string
          jeton_chiffre: string | null
          jeton_demande_le: string | null
          jeton_expire_le: string | null
          mode_test: boolean
          signature_configuree: boolean
          statut: string
          telephone_retrait: string
          updated_at: string
          verifie_le: string | null
        }
        ComputedFields: never
        Insert: {
          client_id_apercu?: string | null
          created_at?: string
          customer_id: string
          dernier_webhook_le?: string | null
          derniere_erreur?: string | null
          etablissement_id: string
          gestionnaire_id: string
          id?: string
          identifiants_chiffres: string
          jeton_chiffre?: string | null
          jeton_demande_le?: string | null
          jeton_expire_le?: string | null
          mode_test?: boolean
          signature_configuree?: boolean
          statut?: string
          telephone_retrait: string
          updated_at?: string
          verifie_le?: string | null
        }
        Update: {
          client_id_apercu?: string | null
          created_at?: string
          customer_id?: string
          dernier_webhook_le?: string | null
          derniere_erreur?: string | null
          etablissement_id?: string
          gestionnaire_id?: string
          id?: string
          identifiants_chiffres?: string
          jeton_chiffre?: string | null
          jeton_demande_le?: string | null
          jeton_expire_le?: string | null
          mode_test?: boolean
          signature_configuree?: boolean
          statut?: string
          telephone_retrait?: string
          updated_at?: string
          verifie_le?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "restaurant_uber_direct_etablissement_id_fkey"
            columns: ["etablissement_id"]
            isOneToOne: true
            referencedRelation: "restaurant_etablissements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "restaurant_uber_direct_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      segments_contacts: {
        Row: {
          automatique: string | null
          calcule_le: string | null
          created_at: string
          description: string | null
          filtres: NonNullable<Json>
          gestionnaire_id: string
          id: string
          nb_contacts: number | null
          nom: string
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          automatique?: string | null
          calcule_le?: string | null
          created_at?: string
          description?: string | null
          filtres?: NonNullable<Json>
          gestionnaire_id: string
          id?: string
          nb_contacts?: number | null
          nom: string
          type?: string
          updated_at?: string
        }
        Update: {
          automatique?: string | null
          calcule_le?: string | null
          created_at?: string
          description?: string | null
          filtres?: NonNullable<Json>
          gestionnaire_id?: string
          id?: string
          nb_contacts?: number | null
          nom?: string
          type?: string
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
      segments_membres: {
        Row: {
          ajoute_le: string
          contact_id: string
          gestionnaire_id: string
          segment_id: string
        }
        ComputedFields: never
        Insert: {
          ajoute_le?: string
          contact_id: string
          gestionnaire_id: string
          segment_id: string
        }
        Update: {
          ajoute_le?: string
          contact_id?: string
          gestionnaire_id?: string
          segment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "segments_membres_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "segments_membres_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "segments_membres_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "segments_contacts"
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
          waba_id: string | null
        }
        ComputedFields: never
        Insert: {
          account_sid: string
          created_at?: string
          gestionnaire_id: string
          nom_convivial: string
          waba_id?: string | null
        }
        Update: {
          account_sid?: string
          created_at?: string
          gestionnaire_id?: string
          nom_convivial?: string
          waba_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sous_comptes_twilio_gestionnaire_id_fkey"
            columns: ["gestionnaire_id"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      tarifs_couts_reels: {
        Row: {
          id: boolean
          openai_usd_par_million: NonNullable<Json>
          reference_commande_eur: number
          reference_commande_xof: number
          taux_usd_eur: number
          twilio_entrant_usd: number
          twilio_sortant_usd: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          openai_usd_par_million?: NonNullable<Json>
          reference_commande_eur?: number
          reference_commande_xof?: number
          taux_usd_eur?: number
          twilio_entrant_usd?: number
          twilio_sortant_usd?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: boolean
          openai_usd_par_million?: NonNullable<Json>
          reference_commande_eur?: number
          reference_commande_xof?: number
          taux_usd_eur?: number
          twilio_entrant_usd?: number
          twilio_sortant_usd?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tarifs_couts_reels_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profils"
            referencedColumns: ["id"]
          },
        ]
      }
      tarifs_credits: {
        Row: {
          actif: boolean
          action: string
          categorie: string | null
          cout_fournisseur_estime: number | null
          credits: number
          devise: string
          id: string
          libelle: string | null
          pays: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          actif?: boolean
          action: string
          categorie?: string | null
          cout_fournisseur_estime?: number | null
          credits: number
          devise?: string
          id?: string
          libelle?: string | null
          pays?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          actif?: boolean
          action?: string
          categorie?: string | null
          cout_fournisseur_estime?: number | null
          credits?: number
          devise?: string
          id?: string
          libelle?: string | null
          pays?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tarifs_credits_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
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
      appliquer_mouvement_credits: {
        Args: {
          p_action?: string
          p_auteur?: string
          p_bloquer?: boolean
          p_cout_message_id?: string
          p_gestionnaire: string
          p_mode?: string
          p_module: string
          p_montant: number
          p_motif: string
          p_origine?: string
          p_reference_id?: string
          p_reference_type?: string
          p_type: string
        }
        Returns: {
          doublon: boolean
          mouvement_id: string
          refuse: boolean
          solde: number
        }[]
      }
      calculer_consommation_commande: {
        Args: { p_commande: string }
        Returns: Json
      }
      campagnes_a_traiter: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      changer_metier_assistant: {
        Args: {
          p_assistant: string
          p_code: string
          p_gestionnaire: string
          p_proposer_modele: boolean
        }
        Returns: boolean
      }
      changer_secteur_compte: {
        Args: { p_code: string; p_gestionnaire: string; p_libelle: string }
        Returns: undefined
      }
      commandes_facturables: {
        Args: {
          p_debut: string
          p_fin: string
          p_gestionnaire: string
          p_metier?: string
        }
        Returns: {
          commande_id: string
          compte_le: string
          etablissement_id: string
          metier: string
        }[]
      }
      commerce_a_traiter: { Args: Record<PropertyKey, never>; Returns: boolean }
      commerce_ajuster_stock: {
        Args: {
          p_auteur: string
          p_gestionnaire: string
          p_motif: string
          p_quantite: number
          p_type: string
          p_variante: string
        }
        Returns: {
          reserve: number
          stock: number
        }[]
      }
      commerce_cloturer_reservation: {
        Args: {
          p_gestionnaire: string
          p_origine: string
          p_reference: string
          p_statut: string
        }
        Returns: number
      }
      commerce_enregistrer_produits: {
        Args: {
          p_auteur: string
          p_etablissement: string
          p_gestionnaire: string
          p_produits: Json
          p_remplacer: boolean
          p_type: string
        }
        Returns: {
          cree: boolean
          produit_id: string
          stock_limite: boolean
        }[]
      }
      commerce_expirer_reservations: {
        Args: { p_limite?: number }
        Returns: {
          gestionnaire_id: string
          origine: string
          reference: string
        }[]
      }
      commerce_lister_produits: {
        Args: {
          p_decalage: number
          p_etablissement: string
          p_filtre: string
          p_gestionnaire: string
          p_limite: number
          p_mots: string[]
          p_rayon: string
          p_sans_rayon: boolean
        }
        Returns: {
          produit_id: string
          total: number
        }[]
      }
      commerce_produits_disponibles: {
        Args: {
          p_decalage: number
          p_etablissement: string
          p_gestionnaire: string
          p_limite: number
          p_mots: string[]
          p_rayon: string
          p_sans_rayon: boolean
        }
        Returns: {
          produit_id: string
          total: number
        }[]
      }
      commerce_rayons_disponibles: {
        Args: { p_etablissement: string; p_gestionnaire: string }
        Returns: {
          nom: string
          nombre: number
          rayon_id: string
        }[]
      }
      commerce_remplacer_reservation: {
        Args: { p_articles: Json; p_gestionnaire: string; p_reference: string }
        Returns: Json
      }
      commerce_reserver: {
        Args: {
          p_articles: Json
          p_expire_le: string
          p_gestionnaire: string
          p_origine: string
          p_reference: string
        }
        Returns: Json
      }
      commerce_supprimer_produit: {
        Args: { p_auteur: string; p_gestionnaire: string; p_produit: string }
        Returns: boolean
      }
      comptes_a_facturer: {
        Args: Record<PropertyKey, never>
        Returns: {
          gestionnaire_id: string
        }[]
      }
      consommer_quota_api: {
        Args: {
          p_compteur: string
          p_fournisseur: string
          p_jour: string
          p_limite: number
          p_quantite: number
        }
        Returns: boolean
      }
      conversations_a_resumer: { Args: { p_limite: number }; Returns: string[] }
      demo_compter_commande: {
        Args: { p_jour: string; p_telephone: string }
        Returns: number
      }
      demo_compter_message: {
        Args: { p_jour: string; p_telephone: string }
        Returns: {
          commandes: number
          commandes_jour: number
          limite_annoncee_le: string
          messages: number
          messages_jour: number
        }[]
      }
      destinataires_modeles_depuis: {
        Args: { p_depuis: string; p_gestionnaire: string }
        Returns: number
      }
      emettre_facture_abonnement: {
        Args: { p_delai_jours: number; p_facture: string }
        Returns: string
      }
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
      figer_commandes_facturees: {
        Args: {
          p_debut: string
          p_facture: string
          p_fin: string
          p_metier?: string
        }
        Returns: {
          etablissement_id: string
          metier: string
          nombre: number
        }[]
      }
      figer_consommation_commandes: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      migrer_conversations_whatsapp: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      modifier_metiers_compte: {
        Args: { p_gestionnaire: string; p_metiers: string[] }
        Returns: undefined
      }
      publications_a_traiter: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      rechercher_connaissances: {
        Args: {
          p_embedding: string
          p_gestionnaire: string
          p_nombre?: number
          p_seuil?: number
        }
        Returns: {
          contenu: string
          morceau_id: string
          similarite: number
          source_id: string
          titre: string
          url_page: string
        }[]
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
      restaurant_a_traiter: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      restaurant_demo_a_traiter: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      restaurant_numero_commande: {
        Args: { p_etablissement: string }
        Returns: number
      }
      statistiques_campagne: { Args: { p_campagne: string }; Returns: Json }
      statistiques_tableau: {
        Args: {
          p_debut: string
          p_fin: string
          p_fuseau?: string
          p_gestionnaire: string
        }
        Returns: Json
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
