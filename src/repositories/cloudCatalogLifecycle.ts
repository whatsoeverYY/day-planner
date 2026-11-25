import type { SupabaseClient } from '@supabase/supabase-js'
import type { CatalogAction, CatalogImpact, CatalogKind } from '../domain/catalog'

export function cloudCatalogLifecycle(client: SupabaseClient) {
  async function request(kind: CatalogKind, id: string, action: CatalogAction | 'impact', expected?: CatalogImpact) {
    const { data, error } = await client.rpc('planner_catalog_lifecycle', {
      p_kind: kind, p_id: id, p_action: action, p_expected: expected ?? null,
    })
    if (error) throw error
    return data
  }

  return {
    async impact(kind: CatalogKind, id: string): Promise<CatalogImpact> {
      return await request(kind, id, 'impact')
    },
    async changeState(kind: CatalogKind, id: string, action: CatalogAction, expected?: CatalogImpact): Promise<void> {
      await request(kind, id, action, expected)
    },
  }
}
