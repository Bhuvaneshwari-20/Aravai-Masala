import api from './api';

// Sales packing requirements (one row per sales order line = product + packing size).
// The server owns every number; this file only reads them and derives the remaining quantities for display.
//   GET /sales/production-requirements -> { items: [{
//     id, invoice_no, sale_date, customer_name,
//     product_id, product_name, packing_rate_id, packing_size_label, weight_grams,
//     required_packs,      // sales quantity
//     available_stock,     // finished goods stock (packs) at the moment the shortage was worked out
//     shortage_packs,      // production required for this sales line
//     batched_packs,       // already put into production batches (sum of all batches of this line)
//     packed_packs,        // accepted packets already packed from those batches
//     batches: [{ batch_id, batch_no, planned_packs, packed_packs }]
//   }] }
const n = (v) => Number(v) || 0;

// accepts the API names and the raw table column names, so a different spelling can never hide a requirement
export const normalizeReq = (r) => ({
  ...r,
  required_packs: n(r.required_packs ?? r.required_qty ?? r.required_quantity),
  shortage_packs: n(r.shortage_packs ?? r.production_required),
  batched_packs: n(r.batched_packs),
  packed_packs: n(r.packed_packs),
  batches: r.batches || [],
});

export const fetchRequirements = async () => {
  const items = ((await api.get('/sales/production-requirements')).data.data.items || []).map(normalizeReq);
  // sufficient stock = no production requirement, so those lines never show
  return items.filter((r) => n(r.shortage_packs) > 0);
};

// packs that still have to go into a batch (partial production: the rest stays open)
export const toProduce = (r) => Math.max(n(r.shortage_packs) - n(r.batched_packs), 0);
// packs in production that are not packed yet
export const pendingPack = (r) => Math.max(n(r.batched_packs) - n(r.packed_packs), 0);
export const pct = (part, whole) => (n(whole) > 0 ? Math.min(Math.round((n(part) / n(whole)) * 100), 100) : 0);
export const packsKg = (r, packs) => Math.round(n(packs) * n(r.weight_grams)) / 1000;

// Raw material verification (r.check is attached by requirementMaterials.loadRequirementChecks).
// A requirement is READY only when every ingredient is available; until then it stays PENDING and no batch can be created.
export const materialsVerified = (r) => !!r && !!r.check && r.check.state === 'OK';
export const reqReady = (r) => toProduce(r) > 0 && materialsVerified(r);
export const reqPending = (r) => toProduce(r) > 0 && !materialsVerified(r);

// requirement lines grouped by the batch they were produced in (used by the Packing board)
export const linksByBatch = (reqs) => {
  const map = {};
  (reqs || []).forEach((r) => (r.batches || []).forEach((b) => {
    const planned = n(b.planned_packs);
    const packed = n(b.packed_packs);
    (map[b.batch_id] || (map[b.batch_id] = [])).push({
      requirement_id: r.id, packing_rate_id: r.packing_rate_id, product_name: r.product_name, packing_size_label: r.packing_size_label,
      weight_grams: r.weight_grams, planned, packed, pending: Math.max(planned - packed, 0),
    });
  }));
  return map;
};