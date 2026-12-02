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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          data: Json | null
          exchange: string | null
          id: string
          run_id: string
          stage: string
          timestamp: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          data?: Json | null
          exchange?: string | null
          id?: string
          run_id: string
          stage: string
          timestamp?: string
          user_id?: string
        }
        Update: {
          data?: Json | null
          exchange?: string | null
          id?: string
          run_id?: string
          stage?: string
          timestamp?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "exchange_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      exchange_sync_runs: {
        Row: {
          anomalies_count: number
          bybit_total_brl: number | null
          coinbase_total_brl: number | null
          completed_at: string | null
          connection_id: string | null
          created_at: string
          critical_stage: string | null
          difference_brl: number | null
          duration_ms: number | null
          expected_total_brl: number | null
          id: string
          integrated_total_brl: number | null
          provider: string | null
          started_at: string
          status: string
          summary: Json | null
          triggered_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          anomalies_count?: number
          bybit_total_brl?: number | null
          coinbase_total_brl?: number | null
          completed_at?: string | null
          connection_id?: string | null
          created_at?: string
          critical_stage?: string | null
          difference_brl?: number | null
          duration_ms?: number | null
          expected_total_brl?: number | null
          id?: string
          integrated_total_brl?: number | null
          provider?: string | null
          started_at?: string
          status?: string
          summary?: Json | null
          triggered_by?: string | null
          user_id?: string
        }
        Update: {
          anomalies_count?: number
          bybit_total_brl?: number | null
          coinbase_total_brl?: number | null
          completed_at?: string | null
          connection_id?: string | null
          created_at?: string
          critical_stage?: string | null
          difference_brl?: number | null
          duration_ms?: number | null
          expected_total_brl?: number | null
          id?: string
          integrated_total_brl?: number | null
          provider?: string | null
          started_at?: string
          status?: string
          summary?: Json | null
          triggered_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      investment_positions: {
        Row: {
          applied_amount: number
          applied_amount_brl: number | null
          average_price: number
          created_at: string
          currency: string
          current_price: number
          current_value: number
          current_value_brl: number | null
          fx_rate: number | null
          fx_rate_at: string | null
          id: string
          investment_id: string
          last_price_at: string | null
          name: string | null
          provider: string | null
          purchase_date: string | null
          quantity: number
          sort_order: number
          symbol: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          applied_amount?: number
          applied_amount_brl?: number | null
          average_price?: number
          created_at?: string
          currency?: string
          current_price?: number
          current_value?: number
          current_value_brl?: number | null
          fx_rate?: number | null
          fx_rate_at?: string | null
          id?: string
          investment_id: string
          last_price_at?: string | null
          name?: string | null
          provider?: string | null
          purchase_date?: string | null
          quantity?: number
          sort_order?: number
          symbol: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          applied_amount?: number
          applied_amount_brl?: number | null
          average_price?: number
          created_at?: string
          currency?: string
          current_price?: number
          current_value?: number
          current_value_brl?: number | null
          fx_rate?: number | null
          fx_rate_at?: string | null
          id?: string
          investment_id?: string
          last_price_at?: string | null
          name?: string | null
          provider?: string | null
          purchase_date?: string | null
          quantity?: number
          sort_order?: number
          symbol?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "investment_positions_investment_id_fkey"
            columns: ["investment_id"]
            isOneToOne: false
            referencedRelation: "investments"
            referencedColumns: ["id"]
          },
        ]
      }
      investments: {
        Row: {
          annual_rate: number | null
          annual_return: number | null
          applied: number | null
          average_price: number | null
          benchmark: string | null
          benchmark_return: number | null
          benchmark_return_percent: number | null
          connection_id: string | null
          created_at: string
          currency: string
          current_price: number | null
          id: string
          include_in_variable_positions: boolean
          income_type: string
          institution: string | null
          invested_amount: number | null
          last_price_at: string | null
          linked_provider: string | null
          linked_symbol: string | null
          mode: string
          name: string
          percentage: number
          period: string | null
          quantity: number | null
          rate_source: string | null
          rate_type: string | null
          realized_income: number | null
          realized_return: number | null
          realized_return_percent: number | null
          region: string
          snapshot_id: string
          sort_order: number
          total_return: number | null
          user_id: string
          value: number
          value_mode: string
          year_started: string | null
        }
        ComputedFields: never
        Insert: {
          annual_rate?: number | null
          annual_return?: number | null
          applied?: number | null
          average_price?: number | null
          benchmark?: string | null
          benchmark_return?: number | null
          benchmark_return_percent?: number | null
          connection_id?: string | null
          created_at?: string
          currency?: string
          current_price?: number | null
          id?: string
          include_in_variable_positions?: boolean
          income_type?: string
          institution?: string | null
          invested_amount?: number | null
          last_price_at?: string | null
          linked_provider?: string | null
          linked_symbol?: string | null
          mode?: string
          name: string
          percentage?: number
          period?: string | null
          quantity?: number | null
          rate_source?: string | null
          rate_type?: string | null
          realized_income?: number | null
          realized_return?: number | null
          realized_return_percent?: number | null
          region?: string
          snapshot_id: string
          sort_order?: number
          total_return?: number | null
          user_id?: string
          value?: number
          value_mode?: string
          year_started?: string | null
        }
        Update: {
          annual_rate?: number | null
          annual_return?: number | null
          applied?: number | null
          average_price?: number | null
          benchmark?: string | null
          benchmark_return?: number | null
          benchmark_return_percent?: number | null
          connection_id?: string | null
          created_at?: string
          currency?: string
          current_price?: number | null
          id?: string
          include_in_variable_positions?: boolean
          income_type?: string
          institution?: string | null
          invested_amount?: number | null
          last_price_at?: string | null
          linked_provider?: string | null
          linked_symbol?: string | null
          mode?: string
          name?: string
          percentage?: number
          period?: string | null
          quantity?: number | null
          rate_source?: string | null
          rate_type?: string | null
          realized_income?: number | null
          realized_return?: number | null
          realized_return_percent?: number | null
          region?: string
          snapshot_id?: string
          sort_order?: number
          total_return?: number | null
          user_id?: string
          value?: number
          value_mode?: string
          year_started?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "investments_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "va_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "investments_snapshot_id_fkey"
            columns: ["snapshot_id"]
            isOneToOne: false
            referencedRelation: "monthly_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      monthly_snapshots: {
        Row: {
          brazil: number | null
          change_percentage: number | null
          change_value: number | null
          created_at: string
          exterior: number | null
          fixed_income: number | null
          growth_2025: number | null
          id: string
          label: string
          month: string
          total: number
          updated_at: string
          user_id: string
          variable_income: number | null
        }
        ComputedFields: never
        Insert: {
          brazil?: number | null
          change_percentage?: number | null
          change_value?: number | null
          created_at?: string
          exterior?: number | null
          fixed_income?: number | null
          growth_2025?: number | null
          id?: string
          label: string
          month: string
          total?: number
          updated_at?: string
          user_id?: string
          variable_income?: number | null
        }
        Update: {
          brazil?: number | null
          change_percentage?: number | null
          change_value?: number | null
          created_at?: string
          exterior?: number | null
          fixed_income?: number | null
          growth_2025?: number | null
          id?: string
          label?: string
          month?: string
          total?: number
          updated_at?: string
          user_id?: string
          variable_income?: number | null
        }
        Relationships: []
      }
      normalized_assets: {
        Row: {
          asset: string
          brl_value: number | null
          created_at: string
          exchange: string
          id: string
          quantity: number | null
          raw: Json | null
          run_id: string
          source_field: string | null
          usd_to_brl: number | null
          usd_value: number | null
          user_id: string
          wallet_type: string | null
          wallets: Json | null
        }
        ComputedFields: never
        Insert: {
          asset: string
          brl_value?: number | null
          created_at?: string
          exchange: string
          id?: string
          quantity?: number | null
          raw?: Json | null
          run_id: string
          source_field?: string | null
          usd_to_brl?: number | null
          usd_value?: number | null
          user_id?: string
          wallet_type?: string | null
          wallets?: Json | null
        }
        Update: {
          asset?: string
          brl_value?: number | null
          created_at?: string
          exchange?: string
          id?: string
          quantity?: number | null
          raw?: Json | null
          run_id?: string
          source_field?: string | null
          usd_to_brl?: number | null
          usd_value?: number | null
          user_id?: string
          wallet_type?: string | null
          wallets?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "normalized_assets_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "exchange_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      system_incidents: {
        Row: {
          component_stack: string | null
          created_at: string
          error_message: string | null
          id: string
          proposed_fix_diff: string | null
          proposed_fix_summary: string | null
          resolved_at: string | null
          route: string | null
          severity: string
          stack_trace: string | null
          status: string
          title: string
          updated_at: string
          user_context: Json | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          component_stack?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          proposed_fix_diff?: string | null
          proposed_fix_summary?: string | null
          resolved_at?: string | null
          route?: string | null
          severity?: string
          stack_trace?: string | null
          status?: string
          title: string
          updated_at?: string
          user_context?: Json | null
          user_id?: string
        }
        Update: {
          component_stack?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          proposed_fix_diff?: string | null
          proposed_fix_summary?: string | null
          resolved_at?: string | null
          route?: string | null
          severity?: string
          stack_trace?: string | null
          status?: string
          title?: string
          updated_at?: string
          user_context?: Json | null
          user_id?: string
        }
        Relationships: []
      }
      va_connections: {
        Row: {
          created_at: string
          id: string
          label: string | null
          last_error: string | null
          last_sync: string | null
          provider: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          label?: string | null
          last_error?: string | null
          last_sync?: string | null
          provider: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          label?: string | null
          last_error?: string | null
          last_sync?: string | null
          provider?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      va_credentials: {
        Row: {
          api_key: string
          api_secret: string
          connection_id: string
          created_at: string
          passphrase: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          api_key: string
          api_secret: string
          connection_id: string
          created_at?: string
          passphrase?: string | null
          updated_at?: string
          user_id?: string
        }
        Update: {
          api_key?: string
          api_secret?: string
          connection_id?: string
          created_at?: string
          passphrase?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "va_credentials_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: true
            referencedRelation: "va_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      va_positions: {
        Row: {
          asset_type: string
          broker: string
          connection_id: string | null
          created_at: string
          current_value: number
          external_id: string | null
          id: string
          last_sync: string | null
          provider: string | null
          quantity: number
          source: string
          ticker: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          asset_type?: string
          broker: string
          connection_id?: string | null
          created_at?: string
          current_value?: number
          external_id?: string | null
          id?: string
          last_sync?: string | null
          provider?: string | null
          quantity?: number
          source: string
          ticker: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          asset_type?: string
          broker?: string
          connection_id?: string | null
          created_at?: string
          current_value?: number
          external_id?: string | null
          id?: string
          last_sync?: string | null
          provider?: string | null
          quantity?: number
          source?: string
          ticker?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "va_positions_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "va_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      wealth_budget_items: {
        Row: {
          category: string
          created_at: string
          description: string
          id: string
          month: string
          updated_at: string
          user_id: string
          value: number
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          description?: string
          id?: string
          month: string
          updated_at?: string
          user_id?: string
          value?: number
        }
        Update: {
          category?: string
          created_at?: string
          description?: string
          id?: string
          month?: string
          updated_at?: string
          user_id?: string
          value?: number
        }
        Relationships: []
      }
      wealth_goal_records: {
        Row: {
          actual_aporte: number | null
          actual_emergency_reserve: number | null
          actual_fixed_cost: number | null
          actual_leisure: number | null
          created_at: string
          id: string
          month: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actual_aporte?: number | null
          actual_emergency_reserve?: number | null
          actual_fixed_cost?: number | null
          actual_leisure?: number | null
          created_at?: string
          id?: string
          month: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          actual_aporte?: number | null
          actual_emergency_reserve?: number | null
          actual_fixed_cost?: number | null
          actual_leisure?: number | null
          created_at?: string
          id?: string
          month?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      wealth_goals: {
        Row: {
          created_at: string
          id: string
          monthly_income: number | null
          target_aporte: number | null
          target_emergency_reserve: number | null
          target_fixed_cost: number | null
          target_leisure: number | null
          target_wealth: number | null
          updated_at: string
          user_id: string
          years_horizon: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          monthly_income?: number | null
          target_aporte?: number | null
          target_emergency_reserve?: number | null
          target_fixed_cost?: number | null
          target_leisure?: number | null
          target_wealth?: number | null
          updated_at?: string
          user_id?: string
          years_horizon?: number | null
        }
        Update: {
          created_at?: string
          id?: string
          monthly_income?: number | null
          target_aporte?: number | null
          target_emergency_reserve?: number | null
          target_fixed_cost?: number | null
          target_leisure?: number | null
          target_wealth?: number | null
          updated_at?: string
          user_id?: string
          years_horizon?: number | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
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
