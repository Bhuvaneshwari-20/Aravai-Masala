// Roasting partner helpers for the New Batch popup (plain functions, no UI).
// pairs = [{ a: material_id | null, b: material_id | null }]

// Only materials that the recipe marks "Roasting with Partner" can be paired (Filtering Only materials are never roasted).
export const isPartnerItem = (i) => i.roast_type === 'ROAST_PARTNER' && i.process_type !== 'FILTER_ONLY';

export const cleanPairs = (pairs) => (pairs || []).filter((p) => p.a && p.b).map((p) => ({ lead_material_id: p.a, partner_material_id: p.b }));
export const pairError = (pairs) => ((pairs || []).some((p) => (p.a && !p.b) || (!p.a && p.b)) ? 'Select both materials of each roasting pair, or remove the pair' : '');

// Suggested pairs for a recipe: A -> B, C -> D ...
//  1) a partner saved in the recipe (roast_partner_material_id) wins, when both materials point at each other or the partner is free
//  2) the remaining "Roasting with Partner" materials are paired in recipe order (1st + 2nd, 3rd + 4th ...); an odd one stays unpaired and roasts alone
// It is only a suggestion: the operator can change every pair before saving, and the server validates again.
export function suggestPairs(ingredients) {
  const el = (ingredients || []).filter(isPartnerItem);
  const ids = new Set(el.map((i) => i.material_id));
  const used = new Set();
  const out = [];
  el.forEach((i) => {
    const p = Number(i.roast_partner_material_id);
    if (p && p !== i.material_id && ids.has(p) && !used.has(i.material_id) && !used.has(p)) {
      out.push({ a: i.material_id, b: p }); used.add(i.material_id); used.add(p);
    }
  });
  const rest = el.filter((i) => !used.has(i.material_id));
  for (let k = 0; k + 1 < rest.length; k += 2) out.push({ a: rest[k].material_id, b: rest[k + 1].material_id });
  return out;
}