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
    PostgrestVersion: "14.18"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      admin_audit_logs: {
        Row: {
          action: string
          admin_id: string | null
          created_at: string
          id: string
          metadata: NonNullable<Json>
          summary: string
          target_id: string | null
          target_type: string
        }
        ComputedFields: never
        Insert: {
          action: string
          admin_id?: string | null
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          summary: string
          target_id?: string | null
          target_type: string
        }
        Update: {
          action?: string
          admin_id?: string | null
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          summary?: string
          target_id?: string | null
          target_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_audit_logs_admin_id_fkey"
            columns: ["admin_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      admin_penalties: {
        Row: {
          aml_alert_id: string | null
          amount: number
          created_at: string
          deducted_from_wallet: boolean
          group_id: string | null
          id: string
          issued_by: string | null
          penalty_type: string
          reason: string
          status: string
          transaction_id: string | null
          user_id: string
          waive_note: string | null
          waived_at: string | null
          waived_by: string | null
        }
        ComputedFields: never
        Insert: {
          aml_alert_id?: string | null
          amount: number
          created_at?: string
          deducted_from_wallet?: boolean
          group_id?: string | null
          id?: string
          issued_by?: string | null
          penalty_type: string
          reason: string
          status?: string
          transaction_id?: string | null
          user_id: string
          waive_note?: string | null
          waived_at?: string | null
          waived_by?: string | null
        }
        Update: {
          aml_alert_id?: string | null
          amount?: number
          created_at?: string
          deducted_from_wallet?: boolean
          group_id?: string | null
          id?: string
          issued_by?: string | null
          penalty_type?: string
          reason?: string
          status?: string
          transaction_id?: string | null
          user_id?: string
          waive_note?: string | null
          waived_at?: string | null
          waived_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "admin_penalties_aml_alert_id_fkey"
            columns: ["aml_alert_id"]
            isOneToOne: false
            referencedRelation: "aml_alerts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "admin_penalties_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "admin_penalties_issued_by_fkey"
            columns: ["issued_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "admin_penalties_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "admin_penalties_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "admin_penalties_waived_by_fkey"
            columns: ["waived_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_copy_usage: {
        Row: {
          created_at: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_copy_usage_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      aml_alerts: {
        Row: {
          alert_key: string | null
          alert_type: string
          amount: number | null
          created_at: string
          description: string
          evidence: NonNullable<Json>
          group_id: string | null
          id: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          risk_score: number
          severity: string
          status: string
          title: string
          transaction_id: string | null
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          alert_key?: string | null
          alert_type: string
          amount?: number | null
          created_at?: string
          description: string
          evidence?: NonNullable<Json>
          group_id?: string | null
          id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          risk_score?: number
          severity?: string
          status?: string
          title: string
          transaction_id?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          alert_key?: string | null
          alert_type?: string
          amount?: number | null
          created_at?: string
          description?: string
          evidence?: NonNullable<Json>
          group_id?: string | null
          id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          risk_score?: number
          severity?: string
          status?: string
          title?: string
          transaction_id?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "aml_alerts_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aml_alerts_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aml_alerts_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "aml_alerts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_lookup_quota: {
        Row: {
          attempts: number
          user_id: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          attempts: number
          user_id: string
          window_start: string
        }
        Update: {
          attempts?: number
          user_id?: string
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_lookup_quota_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bulk_transfer_batches: {
        Row: {
          authorized_at: string | null
          created_at: string
          dispatch_started_at: string | null
          expires_at: string
          fee: number
          id: string
          pricing_revision: string
          principal: number
          provider_batch_id: string | null
          recipient_count: number
          recipients: NonNullable<Json>
          reconcile_at: string | null
          reconcile_attempts: number
          reconcile_lease: string | null
          reconcile_lease_until: string | null
          title: string
          user_id: string
          vat: number
          vat_percent: number
        }
        ComputedFields: never
        Insert: {
          authorized_at?: string | null
          created_at?: string
          dispatch_started_at?: string | null
          expires_at?: string
          fee: number
          id?: string
          pricing_revision: string
          principal: number
          provider_batch_id?: string | null
          recipient_count: number
          recipients: NonNullable<Json>
          reconcile_at?: string | null
          reconcile_attempts?: number
          reconcile_lease?: string | null
          reconcile_lease_until?: string | null
          title: string
          user_id: string
          vat: number
          vat_percent: number
        }
        Update: {
          authorized_at?: string | null
          created_at?: string
          dispatch_started_at?: string | null
          expires_at?: string
          fee?: number
          id?: string
          pricing_revision?: string
          principal?: number
          provider_batch_id?: string | null
          recipient_count?: number
          recipients?: NonNullable<Json>
          reconcile_at?: string | null
          reconcile_attempts?: number
          reconcile_lease?: string | null
          reconcile_lease_until?: string | null
          title?: string
          user_id?: string
          vat?: number
          vat_percent?: number
        }
        Relationships: [
          {
            foreignKeyName: "bulk_transfer_batches_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bulk_transfer_settings: {
        Row: {
          daily_amount_limit: number
          enabled: boolean
          large_fee: number
          max_batch_amount: number
          max_recipients: number
          medium_fee: number
          revision: string
          singleton: boolean
          small_fee: number
          vat_percent: number
        }
        ComputedFields: never
        Insert: {
          daily_amount_limit?: number
          enabled?: boolean
          large_fee?: number
          max_batch_amount?: number
          max_recipients?: number
          medium_fee?: number
          revision?: string
          singleton?: boolean
          small_fee?: number
          vat_percent?: number
        }
        Update: {
          daily_amount_limit?: number
          enabled?: boolean
          large_fee?: number
          max_batch_amount?: number
          max_recipients?: number
          medium_fee?: number
          revision?: string
          singleton?: boolean
          small_fee?: number
          vat_percent?: number
        }
        Relationships: []
      }
      checkout_intents: {
        Row: {
          amount: number
          anonymous: boolean
          created_at: string
          group_id: string | null
          processed_at: string | null
          provider_reference: string | null
          reference: string
          transaction_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          anonymous?: boolean
          created_at?: string
          group_id?: string | null
          processed_at?: string | null
          provider_reference?: string | null
          reference: string
          transaction_id?: string | null
          user_id: string
        }
        Update: {
          amount?: number
          anonymous?: boolean
          created_at?: string
          group_id?: string | null
          processed_at?: string | null
          provider_reference?: string | null
          reference?: string
          transaction_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "checkout_intents_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkout_intents_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkout_intents_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      contribution_groups: {
        Row: {
          account_details: Json | null
          account_name: string | null
          account_number: string | null
          account_reference: string | null
          archived: boolean | null
          archived_at: string | null
          archived_by: string | null
          bank_name: string | null
          category: string
          contribution_amount: number | null
          cover_image_url: string | null
          created_at: string | null
          creator_id: string | null
          current_amount: number | null
          description: string | null
          enable_voting_rights: boolean | null
          end_date: string | null
          featured_priority: number
          frequency: string
          id: string
          is_pinned: boolean
          is_verified: boolean
          name: string
          privacy: string | null
          share_slug: string
          spotlight_label: string | null
          start_date: string | null
          status: string | null
          target_amount: number
          updated_at: string | null
          verification_note: string | null
          verified_at: string | null
          verified_by: string | null
          voting_threshold: number | null
        }
        ComputedFields: never
        Insert: {
          account_details?: Json | null
          account_name?: string | null
          account_number?: string | null
          account_reference?: string | null
          archived?: boolean | null
          archived_at?: string | null
          archived_by?: string | null
          bank_name?: string | null
          category: string
          contribution_amount?: number | null
          cover_image_url?: string | null
          created_at?: string | null
          creator_id?: string | null
          current_amount?: number | null
          description?: string | null
          enable_voting_rights?: boolean | null
          end_date?: string | null
          featured_priority?: number
          frequency: string
          id?: string
          is_pinned?: boolean
          is_verified?: boolean
          name: string
          privacy?: string | null
          share_slug?: string
          spotlight_label?: string | null
          start_date?: string | null
          status?: string | null
          target_amount: number
          updated_at?: string | null
          verification_note?: string | null
          verified_at?: string | null
          verified_by?: string | null
          voting_threshold?: number | null
        }
        Update: {
          account_details?: Json | null
          account_name?: string | null
          account_number?: string | null
          account_reference?: string | null
          archived?: boolean | null
          archived_at?: string | null
          archived_by?: string | null
          bank_name?: string | null
          category?: string
          contribution_amount?: number | null
          cover_image_url?: string | null
          created_at?: string | null
          creator_id?: string | null
          current_amount?: number | null
          description?: string | null
          enable_voting_rights?: boolean | null
          end_date?: string | null
          featured_priority?: number
          frequency?: string
          id?: string
          is_pinned?: boolean
          is_verified?: boolean
          name?: string
          privacy?: string | null
          share_slug?: string
          spotlight_label?: string | null
          start_date?: string | null
          status?: string | null
          target_amount?: number
          updated_at?: string | null
          verification_note?: string | null
          verified_at?: string | null
          verified_by?: string | null
          voting_threshold?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "contribution_groups_archived_by_fkey"
            columns: ["archived_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contribution_groups_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contribution_groups_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      contributors: {
        Row: {
          amount: number | null
          anonymous: boolean | null
          contribution_count: number
          created_at: string | null
          date: string | null
          group_id: string
          has_voting_rights: boolean | null
          id: string
          join_method: string | null
          joined_at: string | null
          last_contribution_at: string | null
          metadata: Json | null
          total_contributed: number
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          anonymous?: boolean | null
          contribution_count?: number
          created_at?: string | null
          date?: string | null
          group_id: string
          has_voting_rights?: boolean | null
          id?: string
          join_method?: string | null
          joined_at?: string | null
          last_contribution_at?: string | null
          metadata?: Json | null
          total_contributed?: number
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          amount?: number | null
          anonymous?: boolean | null
          contribution_count?: number
          created_at?: string | null
          date?: string | null
          group_id?: string
          has_voting_rights?: boolean | null
          id?: string
          join_method?: string | null
          joined_at?: string | null
          last_contribution_at?: string | null
          metadata?: Json | null
          total_contributed?: number
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contributors_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contributors_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      external_payment_tracks: {
        Row: {
          aml_flags: NonNullable<Json>
          aml_risk_level: string
          amount: number
          assigned_contributor_id: string | null
          contribution_assigned_at: string | null
          created_at: string
          currency: string
          destination_account: string | null
          group_id: string | null
          id: string
          narration: string | null
          raw_metadata: NonNullable<Json>
          reference_id: string | null
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          sender_account_masked: string | null
          sender_bank: string | null
          sender_email: string | null
          sender_name: string | null
          source_channel: string
          transaction_id: string | null
          user_id: string | null
          verification_status: string
        }
        ComputedFields: never
        Insert: {
          aml_flags?: NonNullable<Json>
          aml_risk_level?: string
          amount: number
          assigned_contributor_id?: string | null
          contribution_assigned_at?: string | null
          created_at?: string
          currency?: string
          destination_account?: string | null
          group_id?: string | null
          id?: string
          narration?: string | null
          raw_metadata?: NonNullable<Json>
          reference_id?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          sender_account_masked?: string | null
          sender_bank?: string | null
          sender_email?: string | null
          sender_name?: string | null
          source_channel: string
          transaction_id?: string | null
          user_id?: string | null
          verification_status?: string
        }
        Update: {
          aml_flags?: NonNullable<Json>
          aml_risk_level?: string
          amount?: number
          assigned_contributor_id?: string | null
          contribution_assigned_at?: string | null
          created_at?: string
          currency?: string
          destination_account?: string | null
          group_id?: string | null
          id?: string
          narration?: string | null
          raw_metadata?: NonNullable<Json>
          reference_id?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          sender_account_masked?: string | null
          sender_bank?: string | null
          sender_email?: string | null
          sender_name?: string | null
          source_channel?: string
          transaction_id?: string | null
          user_id?: string | null
          verification_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_payment_tracks_assigned_contributor_id_fkey"
            columns: ["assigned_contributor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_payment_tracks_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_payment_tracks_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_payment_tracks_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_payment_tracks_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      failed_transfer_reviews: {
        Row: {
          admin_note: string | null
          amount: number
          bulk_batch_id: string | null
          created_at: string
          failure_category: string
          failure_stage: string
          fee: number
          id: string
          metadata: NonNullable<Json>
          provider_balance_snapshot: number | null
          provider_reason: string
          provider_status: string | null
          provider_transfer_id: string | null
          recipient_account: string | null
          recipient_bank: string | null
          recipient_name: string | null
          reference_id: string
          refunded_amount: number
          review_status: string
          reviewed_at: string | null
          reviewed_by: string | null
          transaction_id: string | null
          updated_at: string
          user_id: string
          user_message: string | null
          wallet_action: string
        }
        ComputedFields: never
        Insert: {
          admin_note?: string | null
          amount?: number
          bulk_batch_id?: string | null
          created_at?: string
          failure_category: string
          failure_stage: string
          fee?: number
          id?: string
          metadata?: NonNullable<Json>
          provider_balance_snapshot?: number | null
          provider_reason: string
          provider_status?: string | null
          provider_transfer_id?: string | null
          recipient_account?: string | null
          recipient_bank?: string | null
          recipient_name?: string | null
          reference_id: string
          refunded_amount?: number
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          transaction_id?: string | null
          updated_at?: string
          user_id: string
          user_message?: string | null
          wallet_action: string
        }
        Update: {
          admin_note?: string | null
          amount?: number
          bulk_batch_id?: string | null
          created_at?: string
          failure_category?: string
          failure_stage?: string
          fee?: number
          id?: string
          metadata?: NonNullable<Json>
          provider_balance_snapshot?: number | null
          provider_reason?: string
          provider_status?: string | null
          provider_transfer_id?: string | null
          recipient_account?: string | null
          recipient_bank?: string | null
          recipient_name?: string | null
          reference_id?: string
          refunded_amount?: number
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          transaction_id?: string | null
          updated_at?: string
          user_id?: string
          user_message?: string | null
          wallet_action?: string
        }
        Relationships: [
          {
            foreignKeyName: "failed_transfer_reviews_bulk_batch_id_fkey"
            columns: ["bulk_batch_id"]
            isOneToOne: false
            referencedRelation: "bulk_transfer_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "failed_transfer_reviews_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "failed_transfer_reviews_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "failed_transfer_reviews_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fixed_savings: {
        Row: {
          amount: number
          approval_reference: string | null
          credited_at: string | null
          custodian_name: string | null
          days: number
          id: string
          locked_at: string | null
          matured_at: string | null
          maturity_at: string
          maturity_retry_at: string | null
          partner_code: string | null
          release_reference: string | null
          requested_at: string
          reserve_reference: string | null
          settlement_mode: string
          status: string
          terms_version: string
          user_id: string
          withdrawn_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          approval_reference?: string | null
          credited_at?: string | null
          custodian_name?: string | null
          days: number
          id: string
          locked_at?: string | null
          matured_at?: string | null
          maturity_at: string
          maturity_retry_at?: string | null
          partner_code?: string | null
          release_reference?: string | null
          requested_at?: string
          reserve_reference?: string | null
          settlement_mode: string
          status: string
          terms_version: string
          user_id: string
          withdrawn_at?: string | null
        }
        Update: {
          amount?: number
          approval_reference?: string | null
          credited_at?: string | null
          custodian_name?: string | null
          days?: number
          id?: string
          locked_at?: string | null
          matured_at?: string | null
          maturity_at?: string
          maturity_retry_at?: string | null
          partner_code?: string | null
          release_reference?: string | null
          requested_at?: string
          reserve_reference?: string | null
          settlement_mode?: string
          status?: string
          terms_version?: string
          user_id?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fixed_savings_terms_version_fkey"
            columns: ["terms_version"]
            isOneToOne: false
            referencedRelation: "fixed_savings_terms"
            referencedColumns: ["version"]
          },
          {
            foreignKeyName: "fixed_savings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fixed_savings_events: {
        Row: {
          created_at: string
          event: string
          savings_id: string
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event: string
          savings_id: string
          transaction_id?: string | null
        }
        Update: {
          created_at?: string
          event?: string
          savings_id?: string
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fixed_savings_events_savings_id_fkey"
            columns: ["savings_id"]
            isOneToOne: false
            referencedRelation: "fixed_savings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fixed_savings_events_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      fixed_savings_jobs: {
        Row: {
          attempts: number
          id: string
          lease_id: string | null
          lease_until: string | null
          next_attempt_at: string
          operation: string
          outcome: string | null
          partner_code: string
          provider_event_ref: string | null
          savings_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          id?: string
          lease_id?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          operation: string
          outcome?: string | null
          partner_code: string
          provider_event_ref?: string | null
          savings_id: string
        }
        Update: {
          attempts?: number
          id?: string
          lease_id?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          operation?: string
          outcome?: string | null
          partner_code?: string
          provider_event_ref?: string | null
          savings_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fixed_savings_jobs_savings_id_fkey"
            columns: ["savings_id"]
            isOneToOne: false
            referencedRelation: "fixed_savings"
            referencedColumns: ["id"]
          },
        ]
      }
      fixed_savings_notification_outbox: {
        Row: {
          attempts: number
          completed_at: string | null
          message: string
          next_attempt_at: string
          notification_type: string
          savings_id: string
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          completed_at?: string | null
          message: string
          next_attempt_at?: string
          notification_type: string
          savings_id: string
          title: string
          user_id: string
        }
        Update: {
          attempts?: number
          completed_at?: string | null
          message?: string
          next_attempt_at?: string
          notification_type?: string
          savings_id?: string
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fixed_savings_notification_outbox_savings_id_fkey"
            columns: ["savings_id"]
            isOneToOne: false
            referencedRelation: "fixed_savings"
            referencedColumns: ["id"]
          },
        ]
      }
      fixed_savings_program: {
        Row: {
          adapter_seen_at: string | null
          adapter_seen_partner: string | null
          allowed_days: number[]
          approval_reference: string | null
          custodian_name: string | null
          enabled: boolean
          max_active_locks: number
          max_amount: number
          max_wallet_locked: number
          min_amount: number
          partner_code: string | null
          revision: number
          scheduler_seen_at: string | null
          settlement_mode: string
          singleton: boolean
          terms_version: string | null
          fixed_savings_admin_settings: Json | null
          fixed_savings_program_ready: boolean | null
        }
        ComputedFields:
          | "fixed_savings_admin_settings"
          | "fixed_savings_program_ready"
        Insert: {
          adapter_seen_at?: string | null
          adapter_seen_partner?: string | null
          allowed_days?: number[]
          approval_reference?: string | null
          custodian_name?: string | null
          enabled?: boolean
          max_active_locks?: number
          max_amount?: number
          max_wallet_locked?: number
          min_amount?: number
          partner_code?: string | null
          revision?: number
          scheduler_seen_at?: string | null
          settlement_mode?: string
          singleton?: boolean
          terms_version?: string | null
        }
        Update: {
          adapter_seen_at?: string | null
          adapter_seen_partner?: string | null
          allowed_days?: number[]
          approval_reference?: string | null
          custodian_name?: string | null
          enabled?: boolean
          max_active_locks?: number
          max_amount?: number
          max_wallet_locked?: number
          min_amount?: number
          partner_code?: string | null
          revision?: number
          scheduler_seen_at?: string | null
          settlement_mode?: string
          singleton?: boolean
          terms_version?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fixed_savings_program_terms_version_fkey"
            columns: ["terms_version"]
            isOneToOne: false
            referencedRelation: "fixed_savings_terms"
            referencedColumns: ["version"]
          },
        ]
      }
      fixed_savings_quotes: {
        Row: {
          amount: number
          approval_reference: string | null
          custodian_name: string | null
          days: number
          expires_at: string
          id: string
          maturity_at: string
          partner_code: string | null
          program_revision: number
          settlement_mode: string
          terms_reviewed_at: string | null
          terms_version: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          approval_reference?: string | null
          custodian_name?: string | null
          days: number
          expires_at: string
          id?: string
          maturity_at: string
          partner_code?: string | null
          program_revision: number
          settlement_mode: string
          terms_reviewed_at?: string | null
          terms_version: string
          user_id: string
        }
        Update: {
          amount?: number
          approval_reference?: string | null
          custodian_name?: string | null
          days?: number
          expires_at?: string
          id?: string
          maturity_at?: string
          partner_code?: string | null
          program_revision?: number
          settlement_mode?: string
          terms_reviewed_at?: string | null
          terms_version?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fixed_savings_quotes_terms_version_fkey"
            columns: ["terms_version"]
            isOneToOne: false
            referencedRelation: "fixed_savings_terms"
            referencedColumns: ["version"]
          },
          {
            foreignKeyName: "fixed_savings_quotes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fixed_savings_settings_audit: {
        Row: {
          changed_at: string
          changed_by: string | null
          previous: NonNullable<Json>
          revision: number
          source: string
          updated: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          previous: NonNullable<Json>
          revision: number
          source?: string
          updated: NonNullable<Json>
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          previous?: NonNullable<Json>
          revision?: number
          source?: string
          updated?: NonNullable<Json>
        }
        Relationships: []
      }
      fixed_savings_terms: {
        Row: {
          document_url: string
          version: string
        }
        ComputedFields: never
        Insert: {
          document_url: string
          version: string
        }
        Update: {
          document_url?: string
          version?: string
        }
        Relationships: []
      }
      flutterwave_payment_aliases: {
        Row: {
          alias: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          alias: string
          transaction_id: string
        }
        Update: {
          alias?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "flutterwave_payment_aliases_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      governance_electorates: {
        Row: {
          kind: string
          request_id: string
          threshold: number
          voter_ids: string[]
        }
        ComputedFields: never
        Insert: {
          kind: string
          request_id: string
          threshold: number
          voter_ids: string[]
        }
        Update: {
          kind?: string
          request_id?: string
          threshold?: number
          voter_ids?: string[]
        }
        Relationships: []
      }
      group_bank_account_setups: {
        Row: {
          attempt_id: string
          group_id: string
          provider_account: Json | null
          requested_at: string
        }
        ComputedFields: never
        Insert: {
          attempt_id?: string
          group_id: string
          provider_account?: Json | null
          requested_at?: string
        }
        Update: {
          attempt_id?: string
          group_id?: string
          provider_account?: Json | null
          requested_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_bank_account_setups_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: true
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_creation_requests: {
        Row: {
          payload_hash: string
          request_id: string
          result: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          payload_hash: string
          request_id: string
          result: NonNullable<Json>
          user_id: string
        }
        Update: {
          payload_hash?: string
          request_id?: string
          result?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_creation_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_invitations: {
        Row: {
          accepted_at: string | null
          created_at: string | null
          expires_at: string
          group_id: string
          id: string
          invitee_email: string
          invitee_id: string | null
          inviter_id: string
          status: string
          token: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          created_at?: string | null
          expires_at: string
          group_id: string
          id?: string
          invitee_email: string
          invitee_id?: string | null
          inviter_id: string
          status?: string
          token: string
        }
        Update: {
          accepted_at?: string | null
          created_at?: string | null
          expires_at?: string
          group_id?: string
          id?: string
          invitee_email?: string
          invitee_id?: string | null
          inviter_id?: string
          status?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_invitations_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_invitations_invitee_id_fkey"
            columns: ["invitee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_invitations_inviter_id_fkey"
            columns: ["inviter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_refund_requests: {
        Row: {
          created_at: string | null
          executed_at: string | null
          execution_details: Json | null
          group_id: string | null
          id: string
          partial_percentage: number | null
          reason: string
          refund_type: string | null
          requester_id: string | null
          status: string | null
          total_eligible_voters: number | null
          total_votes_against: number | null
          total_votes_for: number | null
          updated_at: string | null
          verified_request: boolean
          votes: Json | null
          voting_deadline: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          executed_at?: string | null
          execution_details?: Json | null
          group_id?: string | null
          id?: string
          partial_percentage?: number | null
          reason: string
          refund_type?: string | null
          requester_id?: string | null
          status?: string | null
          total_eligible_voters?: number | null
          total_votes_against?: number | null
          total_votes_for?: number | null
          updated_at?: string | null
          verified_request?: boolean
          votes?: Json | null
          voting_deadline: string
        }
        Update: {
          created_at?: string | null
          executed_at?: string | null
          execution_details?: Json | null
          group_id?: string | null
          id?: string
          partial_percentage?: number | null
          reason?: string
          refund_type?: string | null
          requester_id?: string | null
          status?: string | null
          total_eligible_voters?: number | null
          total_votes_against?: number | null
          total_votes_for?: number | null
          updated_at?: string | null
          verified_request?: boolean
          votes?: Json | null
          voting_deadline?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_refund_requests_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_refund_requests_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_share_slug_reservations: {
        Row: {
          group_id: string
          slug: string
        }
        ComputedFields: never
        Insert: {
          group_id: string
          slug: string
        }
        Update: {
          group_id?: string
          slug?: string
        }
        Relationships: []
      }
      group_withdrawal_attempts: {
        Row: {
          amount: number
          attempt_id: string
          created_at: string
          expected_fee: number
          group_id: string
          instant: boolean
          purpose: string
          result: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          attempt_id: string
          created_at?: string
          expected_fee: number
          group_id: string
          instant: boolean
          purpose: string
          result: NonNullable<Json>
          user_id: string
        }
        Update: {
          amount?: number
          attempt_id?: string
          created_at?: string
          expected_fee?: number
          group_id?: string
          instant?: boolean
          purpose?: string
          result?: NonNullable<Json>
          user_id?: string
        }
        Relationships: []
      }
      group_withdrawal_fee_overrides: {
        Row: {
          enabled: boolean
          group_id: string
        }
        ComputedFields: never
        Insert: {
          enabled: boolean
          group_id: string
        }
        Update: {
          enabled?: boolean
          group_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_withdrawal_fee_overrides_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: true
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      inbound_payment_review: {
        Row: {
          amount: number
          attempts: number
          created_at: string
          next_attempt_at: string
          provider_id: string
          provider_reference: string
          reason: string
          resolved_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          attempts?: number
          created_at?: string
          next_attempt_at?: string
          provider_id: string
          provider_reference: string
          reason: string
          resolved_at?: string | null
        }
        Update: {
          amount?: number
          attempts?: number
          created_at?: string
          next_attempt_at?: string
          provider_id?: string
          provider_reference?: string
          reason?: string
          resolved_at?: string | null
        }
        Relationships: []
      }
      notifications: {
        Row: {
          created_at: string | null
          id: string
          is_read: boolean | null
          message: string
          related_id: string | null
          title: string
          type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          is_read?: boolean | null
          message: string
          related_id?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          is_read?: boolean | null
          message?: string
          related_id?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_alert_sounds: {
        Row: {
          kind: string
          object_path: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          kind: string
          object_path?: string | null
          updated_at?: string
        }
        Update: {
          kind?: string
          object_path?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      payout_reconciliation_health: {
        Row: {
          created_at: string
          last_alert_at: string | null
          last_finished_at: string | null
          lease: string | null
          lease_until: string | null
          result: NonNullable<Json>
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          last_alert_at?: string | null
          last_finished_at?: string | null
          lease?: string | null
          lease_until?: string | null
          result?: NonNullable<Json>
          singleton?: boolean
        }
        Update: {
          created_at?: string
          last_alert_at?: string | null
          last_finished_at?: string | null
          lease?: string | null
          lease_until?: string | null
          result?: NonNullable<Json>
          singleton?: boolean
        }
        Relationships: []
      }
      payout_recovery_reviews: {
        Row: {
          basis: string
          created_at: string
          credit_transaction_id: string | null
          evidence_note: string
          evidence_reference: string
          id: string
          provider_status: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          submitted_by: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          basis: string
          created_at?: string
          credit_transaction_id?: string | null
          evidence_note: string
          evidence_reference: string
          id?: string
          provider_status?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_by: string
          transaction_id: string
        }
        Update: {
          basis?: string
          created_at?: string
          credit_transaction_id?: string | null
          evidence_note?: string
          evidence_reference?: string
          id?: string
          provider_status?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_by?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payout_recovery_reviews_credit_transaction_id_fkey"
            columns: ["credit_transaction_id"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_recovery_reviews_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_recovery_reviews_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_recovery_reviews_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_ai_settings: {
        Row: {
          allow_cover_photo_analysis: boolean
          enabled: boolean
          gemini_api_key: string | null
          gemini_model: string
          hourly_limit_per_user: number
          id: string
          provider: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          allow_cover_photo_analysis?: boolean
          enabled?: boolean
          gemini_api_key?: string | null
          gemini_model?: string
          hourly_limit_per_user?: number
          id?: string
          provider?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          allow_cover_photo_analysis?: boolean
          enabled?: boolean
          gemini_api_key?: string | null
          gemini_model?: string
          hourly_limit_per_user?: number
          id?: string
          provider?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_ai_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_fee_ledger: {
        Row: {
          amount: number
          earned_at: string
          source: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          earned_at?: string
          source: string
          transaction_id: string
        }
        Update: {
          amount?: number
          earned_at?: string
          source?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_fee_ledger_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_payment_settings: {
        Row: {
          flutterwave_encryption_key: string | null
          flutterwave_mode: string
          flutterwave_public_key: string | null
          flutterwave_secret_key: string | null
          flutterwave_webhook_hash: string | null
          id: string
          provider: string
          static_ip_address: string | null
          static_ip_proxy_secret: string | null
          static_ip_proxy_url: string | null
          transfers_enabled: boolean
          updated_at: string
          updated_by: string | null
          webhook_url: string
        }
        ComputedFields: never
        Insert: {
          flutterwave_encryption_key?: string | null
          flutterwave_mode?: string
          flutterwave_public_key?: string | null
          flutterwave_secret_key?: string | null
          flutterwave_webhook_hash?: string | null
          id?: string
          provider?: string
          static_ip_address?: string | null
          static_ip_proxy_secret?: string | null
          static_ip_proxy_url?: string | null
          transfers_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
          webhook_url?: string
        }
        Update: {
          flutterwave_encryption_key?: string | null
          flutterwave_mode?: string
          flutterwave_public_key?: string | null
          flutterwave_secret_key?: string | null
          flutterwave_webhook_hash?: string | null
          id?: string
          provider?: string
          static_ip_address?: string | null
          static_ip_proxy_secret?: string | null
          static_ip_proxy_url?: string | null
          transfers_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
          webhook_url?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_payment_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_pricing: {
        Row: {
          bank_transfer_fees_enabled: boolean
          bank_transfer_large_fee: number
          bank_transfer_small_fee: number
          bank_transfer_threshold: number
          daily_free_transfers: number
          friday_free: boolean
          group_withdrawal_fees_enabled: boolean
          group_withdrawal_percent: number
          singleton: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          bank_transfer_fees_enabled?: boolean
          bank_transfer_large_fee?: number
          bank_transfer_small_fee?: number
          bank_transfer_threshold?: number
          daily_free_transfers?: number
          friday_free?: boolean
          group_withdrawal_fees_enabled?: boolean
          group_withdrawal_percent?: number
          singleton?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          bank_transfer_fees_enabled?: boolean
          bank_transfer_large_fee?: number
          bank_transfer_small_fee?: number
          bank_transfer_threshold?: number
          daily_free_transfers?: number
          friday_free?: boolean
          group_withdrawal_fees_enabled?: boolean
          group_withdrawal_percent?: number
          singleton?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_pricing_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          bvn: string | null
          created_at: string | null
          email: string | null
          groups_created_count: number | null
          groups_created_free_remaining: number | null
          id: string
          is_verified_organizer: boolean
          name: string | null
          organizer_badge_label: string | null
          phone: string | null
          preferences: Json | null
          role: string | null
          status: string | null
          updated_at: string | null
          wallet_balance: number | null
        }
        ComputedFields: never
        Insert: {
          bvn?: string | null
          created_at?: string | null
          email?: string | null
          groups_created_count?: number | null
          groups_created_free_remaining?: number | null
          id: string
          is_verified_organizer?: boolean
          name?: string | null
          organizer_badge_label?: string | null
          phone?: string | null
          preferences?: Json | null
          role?: string | null
          status?: string | null
          updated_at?: string | null
          wallet_balance?: number | null
        }
        Update: {
          bvn?: string | null
          created_at?: string | null
          email?: string | null
          groups_created_count?: number | null
          groups_created_free_remaining?: number | null
          id?: string
          is_verified_organizer?: boolean
          name?: string | null
          organizer_badge_label?: string | null
          phone?: string | null
          preferences?: Json | null
          role?: string | null
          status?: string | null
          updated_at?: string | null
          wallet_balance?: number | null
        }
        Relationships: []
      }
      push_delivery_queue: {
        Row: {
          attempts: number
          created_at: string
          device_id: string
          due_at: string
          notification_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          device_id: string
          due_at?: string
          notification_id: string
        }
        Update: {
          attempts?: number
          created_at?: string
          device_id?: string
          due_at?: string
          notification_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_delivery_queue_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "push_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_delivery_queue_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "notifications"
            referencedColumns: ["id"]
          },
        ]
      }
      push_devices: {
        Row: {
          auth_key: string
          endpoint: string
          id: string
          last_delivered_at: string | null
          last_error: string | null
          p256dh: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth_key: string
          endpoint: string
          id?: string
          last_delivered_at?: string | null
          last_error?: string | null
          p256dh: string
          updated_at?: string
          user_id: string
        }
        Update: {
          auth_key?: string
          endpoint?: string
          id?: string
          last_delivered_at?: string | null
          last_error?: string | null
          p256dh?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_devices_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      push_worker_wakeup: {
        Row: {
          last_called_at: string | null
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          last_called_at?: string | null
          singleton?: boolean
        }
        Update: {
          last_called_at?: string | null
          singleton?: boolean
        }
        Relationships: []
      }
      recurring_contributions: {
        Row: {
          amount: number
          created_at: string | null
          end_date: string | null
          frequency: string
          group_id: string | null
          id: string
          is_active: boolean | null
          last_contribution_at: string | null
          metadata: Json | null
          next_contribution_date: string
          start_date: string
          total_amount: number | null
          total_contributions: number | null
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string | null
          end_date?: string | null
          frequency: string
          group_id?: string | null
          id?: string
          is_active?: boolean | null
          last_contribution_at?: string | null
          metadata?: Json | null
          next_contribution_date: string
          start_date?: string
          total_amount?: number | null
          total_contributions?: number | null
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string | null
          end_date?: string | null
          frequency?: string
          group_id?: string | null
          id?: string
          is_active?: boolean | null
          last_contribution_at?: string | null
          metadata?: Json | null
          next_contribution_date?: string
          start_date?: string
          total_amount?: number | null
          total_contributions?: number | null
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recurring_contributions_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_contributions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      refund_transactions: {
        Row: {
          completed_at: string | null
          created_at: string | null
          failure_reason: string | null
          group_id: string | null
          id: string
          original_contribution: number
          refund_amount: number
          refund_percentage: number | null
          refund_request_id: string | null
          status: string | null
          transaction_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string | null
          failure_reason?: string | null
          group_id?: string | null
          id?: string
          original_contribution: number
          refund_amount: number
          refund_percentage?: number | null
          refund_request_id?: string | null
          status?: string | null
          transaction_id?: string | null
          user_id?: string | null
        }
        Update: {
          completed_at?: string | null
          created_at?: string | null
          failure_reason?: string | null
          group_id?: string | null
          id?: string
          original_contribution?: number
          refund_amount?: number
          refund_percentage?: number | null
          refund_request_id?: string | null
          status?: string | null
          transaction_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "refund_transactions_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_transactions_refund_request_id_fkey"
            columns: ["refund_request_id"]
            isOneToOne: false
            referencedRelation: "group_refund_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_transactions_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduled_contributions: {
        Row: {
          amount: number
          created_at: string | null
          executed_at: string | null
          failure_reason: string | null
          group_id: string | null
          id: string
          metadata: Json | null
          scheduled_date: string
          status: string | null
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string | null
          executed_at?: string | null
          failure_reason?: string | null
          group_id?: string | null
          id?: string
          metadata?: Json | null
          scheduled_date: string
          status?: string | null
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string | null
          executed_at?: string | null
          failure_reason?: string | null
          group_id?: string | null
          id?: string
          metadata?: Json | null
          scheduled_date?: string
          status?: string | null
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_contributions_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_contributions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      support_ticket_messages: {
        Row: {
          author_id: string | null
          body: string
          client_id: string
          created_at: string
          from_support: boolean
          id: number
          ticket_id: string
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          body: string
          client_id: string
          created_at?: string
          from_support: boolean
          id?: never
          ticket_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          client_id?: string
          created_at?: string
          from_support?: boolean
          id?: never
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_ticket_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_ticket_messages_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      support_ticket_status_events: {
        Row: {
          admin_id: string | null
          created_at: string
          id: number
          new_status: string
          previous_status: string
          ticket_id: string
        }
        ComputedFields: never
        Insert: {
          admin_id?: string | null
          created_at?: string
          id?: never
          new_status: string
          previous_status: string
          ticket_id: string
        }
        Update: {
          admin_id?: string | null
          created_at?: string
          id?: never
          new_status?: string
          previous_status?: string
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_ticket_status_events_admin_id_fkey"
            columns: ["admin_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_ticket_status_events_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      support_tickets: {
        Row: {
          category: string
          client_id: string
          created_at: string
          id: string
          reference: string | null
          revision: number
          status: string
          subject: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          client_id: string
          created_at?: string
          id?: string
          reference?: string | null
          revision?: number
          status?: string
          subject: string
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: string
          client_id?: string
          created_at?: string
          id?: string
          reference?: string | null
          revision?: number
          status?: string
          subject?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_tickets_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      transactions: {
        Row: {
          amount: number
          anonymous: boolean | null
          balance_after: number | null
          balance_before: number | null
          bulk_batch_id: string | null
          contribution_id: string | null
          created_at: string | null
          description: string | null
          id: string
          metadata: Json | null
          payment_method: string | null
          reference_id: string | null
          status: string | null
          type: string
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          anonymous?: boolean | null
          balance_after?: number | null
          balance_before?: number | null
          bulk_batch_id?: string | null
          contribution_id?: string | null
          created_at?: string | null
          description?: string | null
          id?: string
          metadata?: Json | null
          payment_method?: string | null
          reference_id?: string | null
          status?: string | null
          type: string
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          amount?: number
          anonymous?: boolean | null
          balance_after?: number | null
          balance_before?: number | null
          bulk_batch_id?: string | null
          contribution_id?: string | null
          created_at?: string | null
          description?: string | null
          id?: string
          metadata?: Json | null
          payment_method?: string | null
          reference_id?: string | null
          status?: string | null
          type?: string
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "transactions_bulk_batch_id_fkey"
            columns: ["bulk_batch_id"]
            isOneToOne: false
            referencedRelation: "bulk_transfer_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_contribution_id_fkey"
            columns: ["contribution_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_adjustment_requests: {
        Row: {
          amount: number
          case_reference: string
          created_at: string
          direction: string
          id: string
          reason: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          submitted_by: string
          target_user_id: string
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          case_reference: string
          created_at?: string
          direction: string
          id?: string
          reason: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_by: string
          target_user_id: string
          transaction_id?: string | null
        }
        Update: {
          amount?: number
          case_reference?: string
          created_at?: string
          direction?: string
          id?: string
          reason?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          submitted_by?: string
          target_user_id?: string
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wallet_adjustment_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_adjustment_requests_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_adjustment_requests_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_adjustment_requests_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_bank_account_requests: {
        Row: {
          started_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          started_at?: string
          user_id: string
        }
        Update: {
          started_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallet_bank_account_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_bank_bonus_claims: {
        Row: {
          amount: number
          claimed_at: string
          identity_key: string
          provider_account_key: string
          transaction_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          claimed_at?: string
          identity_key: string
          provider_account_key: string
          transaction_id: string
          user_id: string
        }
        Update: {
          amount?: number
          claimed_at?: string
          identity_key?: string
          provider_account_key?: string
          transaction_id?: string
          user_id?: string
        }
        Relationships: []
      }
      wallet_bank_bonus_settings: {
        Row: {
          amount: number
          claim_limit: number
          enabled: boolean
          identity_secret: string
          singleton: boolean
          verification_ready: boolean
        }
        ComputedFields: never
        Insert: {
          amount?: number
          claim_limit?: number
          enabled?: boolean
          identity_secret?: string
          singleton?: boolean
          verification_ready?: boolean
        }
        Update: {
          amount?: number
          claim_limit?: number
          enabled?: boolean
          identity_secret?: string
          singleton?: boolean
          verification_ready?: boolean
        }
        Relationships: []
      }
      wallet_bank_bonus_verifications: {
        Row: {
          confirmed_at: string | null
          id: string
          identity_key: string
          provider_reference: string | null
          started_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          confirmed_at?: string | null
          id: string
          identity_key: string
          provider_reference?: string | null
          started_at?: string
          user_id: string
        }
        Update: {
          confirmed_at?: string | null
          id?: string
          identity_key?: string
          provider_reference?: string | null
          started_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallet_bank_bonus_verifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_contribution_attempts: {
        Row: {
          amount: number
          anonymous: boolean
          attempt_id: string
          created_at: string
          group_id: string
          result: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          anonymous: boolean
          attempt_id: string
          created_at?: string
          group_id: string
          result: NonNullable<Json>
          user_id: string
        }
        Update: {
          amount?: number
          anonymous?: boolean
          attempt_id?: string
          created_at?: string
          group_id?: string
          result?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallet_contribution_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_pin_credentials: {
        Row: {
          failures: number
          locked_until: string | null
          pin_hash: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          failures?: number
          locked_until?: string | null
          pin_hash: string
          user_id: string
        }
        Update: {
          failures?: number
          locked_until?: string | null
          pin_hash?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallet_pin_credentials_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_pin_secret: {
        Row: {
          secret: string
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          secret?: string
          singleton?: boolean
        }
        Update: {
          secret?: string
          singleton?: boolean
        }
        Relationships: []
      }
      withdrawal_requests: {
        Row: {
          amount: number
          contribution_id: string
          created_at: string | null
          deadline: string
          fee_amount: number
          fee_percent: number
          id: string
          purpose: string
          requester_id: string
          status: string
          total_eligible_voters: number | null
          updated_at: string | null
          verified_approval: boolean
          votes: Json | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          contribution_id: string
          created_at?: string | null
          deadline: string
          fee_amount?: number
          fee_percent?: number
          id?: string
          purpose: string
          requester_id: string
          status?: string
          total_eligible_voters?: number | null
          updated_at?: string | null
          verified_approval?: boolean
          votes?: Json | null
        }
        Update: {
          amount?: number
          contribution_id?: string
          created_at?: string | null
          deadline?: string
          fee_amount?: number
          fee_percent?: number
          id?: string
          purpose?: string
          requester_id?: string
          status?: string
          total_eligible_voters?: number | null
          updated_at?: string | null
          verified_approval?: boolean
          votes?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "withdrawal_requests_contribution_id_fkey"
            columns: ["contribution_id"]
            isOneToOne: false
            referencedRelation: "contribution_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "withdrawal_requests_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _mask_secret: { Args: { p_val: string }; Returns: string }
      accept_group_invitation: { Args: { p_token: string }; Returns: Json }
      admin_adjust_user_wallet: {
        Args: {
          p_amount: number
          p_direction: string
          p_reason?: string
          p_target_user_id: string
        }
        Returns: Json
      }
      admin_create_aml_alert: {
        Args: {
          p_amount?: number
          p_description: string
          p_group_id?: string
          p_risk_score?: number
          p_severity?: string
          p_title: string
          p_user_id: string
        }
        Returns: Json
      }
      admin_decide_wallet_adjustment: {
        Args: { p_approve: boolean; p_pin: string; p_request_id: string }
        Returns: Json
      }
      admin_deposit_to_user: {
        Args: {
          p_amount: number
          p_description?: string
          p_target_user_id: string
        }
        Returns: Json
      }
      admin_failed_transfer_analytics: {
        Args: { p_days?: number }
        Returns: Json
      }
      admin_get_ai_settings: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_get_fixed_savings: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_get_payment_settings: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_get_payout_reconciliation_health: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_issue_penalty: {
        Args: {
          p_aml_alert_id?: string
          p_amount: number
          p_deduct_wallet?: boolean
          p_group_id?: string
          p_penalty_type: string
          p_reason: string
          p_user_id: string
        }
        Returns: Json
      }
      admin_list_governance_proposals: {
        Args: {
          p_before_created_at?: string
          p_before_id?: string
          p_before_kind?: string
          p_filter?: string
          p_kind?: string
          p_search?: string
        }
        Returns: Json
      }
      admin_list_payout_recoveries: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_list_pending_inbound_payments: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_operations_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_page_records: {
        Args: {
          p_before_at?: string
          p_before_id?: string
          p_filter?: string
          p_limit?: number
          p_search?: string
          p_status?: string
          p_user_id?: string
          p_view: string
        }
        Returns: {
          cursor_at: string
          id: string
          record: Json
        }[]
      }
      admin_platform_pricing_report: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_remove_user_bvn: {
        Args: { p_reason?: string; p_user_id: string }
        Returns: Json
      }
      admin_request_payout_recovery: {
        Args: {
          p_basis: string
          p_evidence_note: string
          p_evidence_reference: string
          p_pin: string
          p_reference: string
        }
        Returns: Json
      }
      admin_request_wallet_adjustment: {
        Args: {
          p_amount: number
          p_case_reference: string
          p_direction: string
          p_pin: string
          p_reason: string
          p_user_id: string
        }
        Returns: Json
      }
      admin_review_external_payment: {
        Args: { p_note?: string; p_status: string; p_track_id: string }
        Returns: Json
      }
      admin_review_failed_transfer: {
        Args: { p_note?: string; p_review_id: string; p_status: string }
        Returns: Json
      }
      admin_save_ai_settings: {
        Args: {
          p_allow_cover_photo?: boolean
          p_api_key?: string
          p_clear_api_key?: boolean
          p_enabled?: boolean
          p_hourly_limit?: number
          p_model?: string
        }
        Returns: Json
      }
      admin_save_fixed_savings: {
        Args: {
          p_allowed_days: number[]
          p_enabled: boolean
          p_max_active_locks: number
          p_max_amount: number
          p_max_wallet_locked: number
          p_min_amount: number
          p_revision: number
          p_terms_url: string
          p_terms_version: string
        }
        Returns: Json
      }
      admin_save_payment_settings: {
        Args: {
          p_encryption_key?: string
          p_mode?: string
          p_public_key?: string
          p_secret_key?: string
          p_static_ip_address?: string
          p_static_ip_proxy_secret?: string
          p_static_ip_proxy_url?: string
          p_transfers_enabled?: boolean
          p_webhook_hash?: string
          p_webhook_url?: string
        }
        Returns: Json
      }
      admin_save_transfer_pricing: { Args: { p_settings: Json }; Returns: Json }
      admin_scan_aml_alerts: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_search_transaction_entities: {
        Args: { p_scope: string; p_search: string }
        Returns: {
          description: string
          id: string
          name: string
        }[]
      }
      admin_set_group_withdrawal_fee: {
        Args: { p_enabled: boolean; p_group_id: string }
        Returns: undefined
      }
      admin_set_payment_alert_sound: {
        Args: { p_kind: string; p_object_path: string }
        Returns: string
      }
      admin_toggle_verified_organizer: {
        Args: {
          p_apply_to_groups?: boolean
          p_badge_label?: string
          p_is_verified: boolean
          p_user_id: string
        }
        Returns: Json
      }
      admin_transaction_analytics: {
        Args: {
          p_end: string
          p_entity_id?: string
          p_scope: string
          p_start: string
        }
        Returns: Json
      }
      admin_update_aml_alert: {
        Args: {
          p_alert_id: string
          p_resolution_note?: string
          p_status: string
        }
        Returns: Json
      }
      admin_update_bulk_transfer_settings: {
        Args: { p_settings: Json }
        Returns: Json
      }
      admin_update_group_spotlight: {
        Args: {
          p_featured_priority?: number
          p_group_id: string
          p_is_pinned?: boolean
          p_is_verified?: boolean
          p_note?: string
          p_spotlight_label?: string
        }
        Returns: Json
      }
      admin_update_group_status: {
        Args: {
          p_archived?: boolean
          p_group_id: string
          p_reason?: string
          p_status?: string
        }
        Returns: Json
      }
      admin_update_platform_pricing: {
        Args: {
          p_daily_free: number
          p_friday_free: boolean
          p_withdrawal_percent: number
        }
        Returns: Json
      }
      admin_update_support_tickets: {
        Args: { p_status: string; p_tickets: Json }
        Returns: number
      }
      admin_update_user_status: {
        Args: { p_reason?: string; p_status: string; p_user_id: string }
        Returns: Json
      }
      admin_update_wallet_bank_bonus: {
        Args: { p_amount: number; p_claim_limit: number; p_enabled: boolean }
        Returns: Json
      }
      admin_waive_penalty: {
        Args: {
          p_note?: string
          p_penalty_id: string
          p_refund_wallet?: boolean
        }
        Returns: Json
      }
      admin_wallet_bank_bonus_report: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      archive_group: {
        Args: { p_group_id: string; p_user_id: string }
        Returns: Json
      }
      assign_group_bank_transfer: {
        Args: { p_account: string; p_grant_vote: boolean; p_payment_id: string }
        Returns: undefined
      }
      bulk_transfer_batch_summary: {
        Args: { p_batch_id: string }
        Returns: Json
      }
      can_manage_group_roster: {
        Args: { p_group_id: string }
        Returns: boolean
      }
      can_view_group: { Args: { p_group_id: string }; Returns: boolean }
      cast_refund_vote: {
        Args: { p_refund_request_id: string; p_vote: string }
        Returns: Json
      }
      cast_withdrawal_vote: {
        Args: { p_vote: boolean; p_withdrawal_id: string }
        Returns: Json
      }
      check_group_creation_eligibility: {
        Args: { p_user_id: string }
        Returns: Json
      }
      check_wallet_pin: {
        Args: { p_pin: string; p_user_id: string }
        Returns: Json
      }
      check_withdrawal_voting: {
        Args: { p_withdrawal_id: string }
        Returns: Json
      }
      claim_push_delivery_batch: {
        Args: Record<PropertyKey, never>
        Returns: {
          attempts: number
          auth_key: string
          device_id: string
          endpoint: string
          group_id: string
          kind: string
          message: string
          notification_id: string
          notification_type: string
          p256dh: string
          title: string
          vibration_enabled: boolean
        }[]
      }
      classify_transfer_failure_category: {
        Args: { p_raw_reason: string; p_stage: string }
        Returns: string
      }
      confirm_reviewed_fixed_savings: {
        Args: {
          p_accepted: boolean
          p_pin: string
          p_quote_id: string
          p_terms_version: string
        }
        Returns: Json
      }
      contribute_from_wallet: {
        Args: {
          p_amount: number
          p_anonymous?: boolean
          p_group_id: string
          p_pin?: string
          p_user_id: string
        }
        Returns: Json
      }
      create_group_invitation: {
        Args: { p_email: string; p_group_id: string }
        Returns: Json
      }
      create_group_refund_request: {
        Args: {
          p_group_id: string
          p_percent: number
          p_pin: string
          p_reason: string
          p_refund_type: string
        }
        Returns: Json
      }
      create_group_with_fee_check: {
        Args: {
          p_category: string
          p_contribution_amount?: number
          p_cover_image_url?: string
          p_description: string
          p_enable_voting_rights?: boolean
          p_end_date?: string
          p_expected_fee?: number
          p_frequency: string
          p_name: string
          p_privacy?: string
          p_request_id?: string
          p_start_date?: string
          p_target_amount: number
          p_user_id: string
          p_voting_threshold?: number
        }
        Returns: Json
      }
      create_group_with_fee_internal: {
        Args: {
          p_category: string
          p_contribution_amount?: number
          p_cover_image_url?: string
          p_description: string
          p_enable_voting_rights?: boolean
          p_end_date?: string
          p_frequency: string
          p_name: string
          p_privacy?: string
          p_start_date?: string
          p_target_amount: number
          p_user_id: string
          p_voting_threshold?: number
        }
        Returns: Json
      }
      create_priced_withdrawal_request: {
        Args: {
          p_amount: number
          p_expected_fee: number
          p_group_id: string
          p_pin: string
          p_purpose: string
        }
        Returns: Json
      }
      create_support_ticket: {
        Args: {
          p_body: string
          p_category: string
          p_client_id: string
          p_reference: string
          p_subject: string
        }
        Returns: string
      }
      create_withdrawal_request_safe: {
        Args: {
          p_amount: number
          p_group_id: string
          p_pin?: string
          p_purpose: string
        }
        Returns: Json
      }
      credit_matured_wallet_savings: {
        Args: { p_savings: string; p_user: string; p_wallet: number }
        Returns: boolean
      }
      delete_empty_group: { Args: { p_group_id: string }; Returns: undefined }
      enqueue_collectipay_scheduled_worker: {
        Args: { p_body: Json; p_worker: string }
        Returns: number
      }
      expire_withdrawal_requests: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      fixed_savings_admin_settings: {
        Args: {
          p_program: Omit<
            Database["public"]["Tables"]["fixed_savings_program"]["Row"],
            Database["public"]["Tables"]["fixed_savings_program"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      fixed_savings_limit_error: {
        Args: {
          p_amount: number
          p_days: number
          p_program: Omit<
            Database["public"]["Tables"]["fixed_savings_program"]["Row"],
            Database["public"]["Tables"]["fixed_savings_program"]["ComputedFields"]
          >
          p_user: string
        }
        Returns: string
      }
      fixed_savings_program_ready: {
        Args: {
          p_program: Omit<
            Database["public"]["Tables"]["fixed_savings_program"]["Row"],
            Database["public"]["Tables"]["fixed_savings_program"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      fixed_savings_wallet_entry: {
        Args: {
          p_after: number
          p_amount: number
          p_before: number
          p_description: string
          p_event: string
          p_savings: string
          p_user: string
        }
        Returns: string
      }
      get_bulk_transfer_batch: {
        Args: { p_admin?: boolean; p_batch_id: string }
        Returns: Json
      }
      get_bulk_transfer_history: {
        Args: { p_admin?: boolean; p_before?: string }
        Returns: Json
      }
      get_bulk_transfer_settings: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_group_contribution_history: {
        Args: { p_contributor_id: string; p_group_id: string }
        Returns: {
          amount: number
          created_at: string
          description: string
          id: string
          payment_method: string
          reference_id: string
          status: string
          voting_rights_granted: boolean
        }[]
      }
      get_group_contributors_safe: {
        Args: { p_group_id: string }
        Returns: {
          amount: number
          anonymous: boolean
          contribution_count: number
          contributor_avatar: string
          contributor_name: string
          created_at: string
          group_id: string
          has_voting_rights: boolean
          id: string
          join_method: string
          joined_at: string
          last_contribution_at: string
          metadata: Json
          total_contributed: number
          user_id: string
        }[]
      }
      get_group_transfer_analytics: {
        Args: { p_end: string; p_group_id: string; p_start: string }
        Returns: Json
      }
      get_group_voters: {
        Args: { p_group_id: string }
        Returns: {
          user_id: string
        }[]
      }
      get_group_withdrawal_policy: {
        Args: { p_group_id: string }
        Returns: Json
      }
      get_invitation_by_token: { Args: { p_token: string }; Returns: Json }
      get_my_bulk_transfer_analytics: {
        Args: { p_month: string }
        Returns: Json
      }
      get_my_bulk_transfer_history: {
        Args: {
          p_before?: string
          p_before_id?: string
          p_month: string
          p_status?: string
        }
        Returns: Json
      }
      get_my_fixed_savings: {
        Args: { p_before?: string; p_before_id?: string }
        Returns: Json
      }
      get_my_push_device_status: { Args: { p_endpoint: string }; Returns: Json }
      get_platform_pricing: { Args: Record<PropertyKey, never>; Returns: Json }
      get_public_group_contributors: {
        Args: { p_group_id: string }
        Returns: {
          contribution_count: number
          contributor_name: string
          last_contribution_at: string
          total_contributed: number
        }[]
      }
      get_public_payment_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_support_ticket: {
        Args: {
          p_admin: boolean
          p_before_message?: number
          p_ticket_id: string
        }
        Returns: Json
      }
      get_wallet_bank_bonus_offer: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_wallet_transfer_allowance: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      group_creation_eligibility_internal: {
        Args: { p_user_id: string }
        Returns: Json
      }
      group_withdrawal_fee: {
        Args: { p_amount: number; p_group_id: string }
        Returns: Json
      }
      internal_admin_issue_penalty: {
        Args: {
          p_aml_alert_id?: string
          p_amount: number
          p_deduct_wallet?: boolean
          p_group_id?: string
          p_penalty_type: string
          p_reason: string
          p_user_id: string
        }
        Returns: Json
      }
      internal_admin_waive_penalty: {
        Args: {
          p_note?: string
          p_penalty_id: string
          p_refund_wallet?: boolean
        }
        Returns: Json
      }
      internal_apply_verified_wallet_credit: {
        Args: {
          p_amount: number
          p_anonymous?: boolean
          p_currency: string
          p_destination: string
          p_group_id: string
          p_metadata: Json
          p_method: string
          p_provider_id: string
          p_reference: string
          p_user_id: string
        }
        Returns: Json
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_collectipay_scheduler_request: {
        Args: { p_token: string }
        Returns: boolean
      }
      is_push_worker_request: { Args: { p_token: string }; Returns: boolean }
      list_group_bank_transfer_assignments: {
        Args: { p_group_id: string }
        Returns: {
          amount: number
          created_at: string
          id: string
          reference_id: string
          sender_bank: string
          sender_name: string
          verification_status: string
        }[]
      }
      list_support_tickets: {
        Args: {
          p_admin: boolean
          p_before: string
          p_before_id: string
          p_category?: string
          p_search: string
          p_status: string
        }
        Returns: Json
      }
      lookup_user_id_by_email: { Args: { p_email: string }; Returns: string }
      notification_allowed: {
        Args: { p_preferences: Json; p_type: string }
        Returns: boolean
      }
      notification_category: { Args: { p_type: string }; Returns: string }
      notify_fixed_savings: {
        Args: {
          p_message: string
          p_savings: string
          p_title: string
          p_type: string
          p_user: string
        }
        Returns: undefined
      }
      open_fixed_savings: {
        Args: {
          p_accepted: boolean
          p_pin: string
          p_quote_id: string
          p_terms_version: string
        }
        Returns: Json
      }
      prepare_statement_export: {
        Args: { p_month: string; p_pin: string; p_scope: string }
        Returns: Json
      }
      process_approved_withdrawal: {
        Args: { p_withdrawal_id: string }
        Returns: Json
      }
      process_group_refund: {
        Args: { p_refund_request_id: string }
        Returns: Json
      }
      process_instant_withdrawal: {
        Args: {
          p_admin_id: string
          p_amount: number
          p_group_id: string
          p_pin?: string
          p_purpose: string
        }
        Returns: undefined
      }
      process_priced_instant_withdrawal: {
        Args: {
          p_amount: number
          p_expected_fee: number
          p_group_id: string
          p_pin: string
          p_purpose: string
        }
        Returns: Json
      }
      quote_fixed_savings: {
        Args: { p_amount: number; p_days: number }
        Returns: Json
      }
      record_withdrawal_vote: {
        Args: { p_user_id: string; p_vote: boolean; p_withdrawal_id: string }
        Returns: undefined
      }
      remove_push_device: { Args: { p_endpoint: string }; Returns: undefined }
      reply_support_ticket: {
        Args: {
          p_admin: boolean
          p_body: string
          p_client_id: string
          p_ticket_id: string
        }
        Returns: boolean
      }
      require_signup_phone: { Args: { event: Json }; Returns: Json }
      resolve_admin_login_email: {
        Args: { p_identifier: string }
        Returns: string
      }
      retry_group_refund: {
        Args: { p_refund_request_id: string }
        Returns: Json
      }
      review_fixed_savings_terms: {
        Args: { p_quote_id: string; p_terms_version: string }
        Returns: boolean
      }
      revoke_group_invitation: {
        Args: { p_invitation_id: string }
        Returns: boolean
      }
      save_user_bvn: { Args: { p_bvn: string }; Returns: Json }
      send_my_push_test: { Args: { p_endpoint: string }; Returns: boolean }
      service_adjust_wallet_balance: {
        Args: { p_delta: number; p_user_id: string }
        Returns: Json
      }
      service_apply_checkout:
        | {
            Args: {
              p_amount: number
              p_currency: string
              p_expected_user?: string
              p_method: string
              p_provider_reference: string
              p_reference: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_amount: number
              p_currency: string
              p_expected_user?: string
              p_metadata?: Json
              p_method: string
              p_provider_reference: string
              p_reference: string
            }
            Returns: Json
          }
      service_apply_verified_group_bank_payment: {
        Args: {
          p_amount: number
          p_currency: string
          p_destination: string
          p_group_id: string
          p_metadata: Json
          p_provider_id: string
          p_reference: string
        }
        Returns: Json
      }
      service_apply_verified_inbound: {
        Args: {
          p_amount: number
          p_anonymous?: boolean
          p_currency: string
          p_destination: string
          p_group_id: string
          p_metadata: Json
          p_method: string
          p_provider_id: string
          p_reference: string
          p_user_id: string
        }
        Returns: Json
      }
      service_authorize_bank_transfer: {
        Args: {
          p_amount: number
          p_expected_fee: number
          p_metadata: Json
          p_pin: string
          p_reference: string
          p_user_id: string
        }
        Returns: Json
      }
      service_authorize_bulk_transfer: {
        Args: { p_batch_id: string; p_pin: string; p_user_id: string }
        Returns: Json
      }
      service_claim_ai_copy_quota: {
        Args: { p_limit?: number; p_user_id: string; p_window_minutes?: number }
        Returns: Json
      }
      service_claim_bank_lookup_quota: {
        Args: { p_count: number; p_user_id: string }
        Returns: boolean
      }
      service_claim_bulk_reconciliation: {
        Args: { p_batch_id?: string; p_limit?: number }
        Returns: {
          id: string
          lease: string
          provider_batch_id: string
        }[]
      }
      service_claim_bulk_transfer: {
        Args: { p_batch_id: string; p_user_id: string }
        Returns: Json
      }
      service_claim_fixed_savings_jobs: {
        Args: { p_partner_code: string }
        Returns: {
          amount: number
          currency: string
          job_id: string
          lease_id: string
          maturity_at: string
          operation: string
          reserve_reference: string
          savings_id: string
          user_id: string
        }[]
      }
      service_claim_group_bank_setup: {
        Args: { p_group_id: string; p_user_id: string }
        Returns: Json
      }
      service_claim_payout_reconciliation: {
        Args: { p_backup?: boolean }
        Returns: string
      }
      service_claim_transfer_dispatch: {
        Args: { p_reference: string; p_user_id: string }
        Returns: boolean
      }
      service_claim_wallet_account_setup: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      service_close_expired_refund_votes: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      service_complete_wallet_bank_account: {
        Args: {
          p_account: Json
          p_bvn: string
          p_live: boolean
          p_user_id: string
          p_verification_id?: string
        }
        Returns: Json
      }
      service_confirm_wallet_bonus_verification: {
        Args: {
          p_bvn: string
          p_id: string
          p_reference: string
          p_user_id: string
        }
        Returns: boolean
      }
      service_create_bulk_transfer_quote: {
        Args: { p_recipients: Json; p_title: string; p_user_id: string }
        Returns: string
      }
      service_decide_payout_recovery: {
        Args: {
          p_admin_id: string
          p_approve: boolean
          p_pin: string
          p_provider_status: string
          p_review_id: string
        }
        Returns: Json
      }
      service_deliver_fixed_savings_notifications: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      service_find_settled_inbound: {
        Args: {
          p_amount: number
          p_expected_user?: string
          p_provider_id: string
          p_reference: string
        }
        Returns: Json
      }
      service_finish_bulk_reconciliation: {
        Args: { p_batch_id: string; p_lease: string; p_progress: boolean }
        Returns: undefined
      }
      service_finish_payout_reconciliation: {
        Args: { p_lease: string; p_result: Json }
        Returns: boolean
      }
      service_flag_failed_transfer: {
        Args: {
          p_amount: number
          p_bulk_batch_id?: string
          p_failure_stage?: string
          p_fee?: number
          p_metadata?: Json
          p_provider_balance_snapshot?: number
          p_provider_reason?: string
          p_provider_status?: string
          p_provider_transfer_id?: string
          p_recipient_account?: string
          p_recipient_bank?: string
          p_recipient_name?: string
          p_reference: string
          p_transaction_id?: string
          p_user_id: string
          p_user_message?: string
          p_wallet_action?: string
        }
        Returns: string
      }
      service_flag_payout_recovery_conflict: {
        Args: { p_reference: string }
        Returns: undefined
      }
      service_record_outside_group_payment: {
        Args: {
          p_amount: number
          p_group_id: string
          p_metadata: Json
          p_reference: string
          p_sender_bank: string
          p_sender_name: string
        }
        Returns: Json
      }
      service_release_unsent_transfer: {
        Args: { p_reference: string; p_user_id: string }
        Returns: string
      }
      service_reserve_priced_transfer: {
        Args: {
          p_amount: number
          p_expected_fee: number
          p_metadata: Json
          p_reference: string
          p_user_id: string
        }
        Returns: Json
      }
      service_resolve_virtual_account_payment: {
        Args: { p_account: string; p_reference: string }
        Returns: Json
      }
      service_retry_approved_group_settlement: {
        Args: { p_id: string; p_kind: string }
        Returns: boolean
      }
      service_run_due_contribution: {
        Args: { p_expected_at: string; p_id: string; p_kind: string }
        Returns: string
      }
      service_save_group_bank_account: {
        Args: { p_account: Json; p_group_id: string; p_user_id: string }
        Returns: Json
      }
      service_schedule_fixed_savings: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      service_set_bulk_provider_id: {
        Args: { p_batch_id: string; p_provider_id: string }
        Returns: boolean
      }
      service_settle_fixed_savings_job: {
        Args: {
          p_amount: number
          p_currency: string
          p_job_id: string
          p_lease_id: string
          p_maturity_at?: string
          p_partner_code: string
          p_provider_reference: string
          p_reserve_reference?: string
          p_result: string
        }
        Returns: boolean
      }
      service_settle_priced_transfer: {
        Args: { p_details: Json; p_reference: string; p_status: string }
        Returns: Json
      }
      service_start_wallet_bonus_verification: {
        Args: { p_bvn: string; p_id: string; p_user_id: string }
        Returns: boolean
      }
      set_push_device: {
        Args: { p_auth: string; p_endpoint: string; p_key: string }
        Returns: undefined
      }
      set_user_transaction_pin: {
        Args: { p_current_pin?: string; p_new_pin: string }
        Returns: Json
      }
      submit_group_withdrawal: {
        Args: {
          p_amount: number
          p_attempt_id: string
          p_expected_fee: number
          p_group_id: string
          p_instant: boolean
          p_pin: string
          p_purpose: string
        }
        Returns: Json
      }
      submit_wallet_contribution: {
        Args: {
          p_amount: number
          p_anonymous: boolean
          p_attempt_id: string
          p_group_id: string
          p_pin: string
        }
        Returns: Json
      }
      support_actor: { Args: { p_admin: boolean }; Returns: string }
      unarchive_group: {
        Args: { p_group_id: string; p_user_id: string }
        Returns: Json
      }
      unassigned_group_bank_contributor: {
        Args: {
          p_amount: number
          p_created_at: string
          p_group_id: string
          p_reference: string
          p_sender_name: string
        }
        Returns: string
      }
      update_my_profile_settings: {
        Args: { p_patch: Json; p_user_id: string }
        Returns: {
          bvn: string | null
          created_at: string | null
          email: string | null
          groups_created_count: number | null
          groups_created_free_remaining: number | null
          id: string
          is_verified_organizer: boolean
          name: string | null
          organizer_badge_label: string | null
          phone: string | null
          preferences: Json | null
          role: string | null
          status: string | null
          updated_at: string | null
          wallet_balance: number | null
        }
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      user_safe_transfer_failure_message: {
        Args: { p_category: string }
        Returns: string
      }
      valid_governance_ballots: {
        Args: {
          p_deadline: string
          p_id: string
          p_kind: string
          p_votes: Json
        }
        Returns: {
          vote: string
          voter_id: string
        }[]
      }
      verify_user_transaction_pin: { Args: { p_pin: string }; Returns: Json }
      wake_collectipay_push_worker: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      wake_payout_reconciliation: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      wallet_has_personal_bank_account: {
        Args: { p_preferences: Json }
        Returns: boolean
      }
      wallet_pin_digest: {
        Args: { p_pin: string; p_user_id: string }
        Returns: string
      }
      wallet_transfer_allowance: {
        Args: { p_at?: string; p_user_id: string }
        Returns: Json
      }
      withdraw_fixed_savings: { Args: { p_savings_id: string }; Returns: Json }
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
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
