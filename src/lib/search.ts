import { or, sql, type SQL } from "drizzle-orm";
import { partners, products } from "@/db/schema";
import { escapeLike } from "@/lib/http";
import { removeVietnameseTones } from "@/lib/text";

/** Max length of a free-text search term (longer input is truncated, never errors). */
const MAX_TERM = 100;

function patterns(q: string): { raw: string; unaccent: string } {
  const term = q.trim().slice(0, MAX_TERM);
  return {
    raw: `%${escapeLike(term)}%`,
    unaccent: `%${escapeLike(removeVietnameseTones(term))}%`,
  };
}

/**
 * The expressions below are byte-for-byte the ones indexed by products_search_trgm_idx /
 * partners_search_trgm_idx (GIN pg_trgm), so ILIKE '%term%' is served by the index.
 */
const productSearchExpr = sql`(${products.sku} || ' ' || ${products.name} || ' ' || ${products.nameUnaccent})`;
const partnerSearchExpr = sql`(${partners.code} || ' ' || ${partners.name} || ' ' || ${partners.nameUnaccent} || ' ' || COALESCE(${partners.taxCode}, ''))`;

export function productSearchCondition(q: string, extra: SQL[] = []): SQL {
  const p = patterns(q);
  return or(
    sql`${productSearchExpr} ILIKE ${p.raw}`,
    sql`${productSearchExpr} ILIKE ${p.unaccent}`,
    ...extra.map((col) => sql`${col} ILIKE ${p.raw}`)
  )!;
}

export function partnerSearchCondition(q: string): SQL {
  const p = patterns(q);
  return or(sql`${partnerSearchExpr} ILIKE ${p.raw}`, sql`${partnerSearchExpr} ILIKE ${p.unaccent}`)!;
}
