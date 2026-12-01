import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, ScrollView, Pressable, TextInput, StyleSheet } from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import api, { errMsg } from '../../api';
import usePagedList from '../../hooks/usePagedList';
import useDebounce from '../../hooks/useDebounce';
import useOptions from '../../hooks/useOptions';
import useLayout from '../../hooks/useLayout';
import ModalShell from '../../components/ModalShell';
import FormField from '../../components/FormField';
import Container from '../../components/Container';
import FadeIn from '../../components/FadeIn';
import ConfirmDialog from '../../components/ConfirmDialog';
import RecipeHistoryDrawer from '../../components/RecipeHistoryDrawer';
import { filterOf, roastOf, processOf, modeShort } from '../../components/RecipeTimeline';
import { COLORS, SHADOW } from '../../theme';

/* =====================================================================================================
 * Recipe Management (product-wise) - TABLE layout
 *   PRODUCT | INGREDIENTS (name + processing chips) | STATUS | Edit / History / Delete
 *   The product is CREATED here (just the name). Its size + MRP are added later in Product & MRP.
 *   PROCESSING of each material is chosen here: Filtering Required (checkbox) + Roasting (Only Roasting | Roasting with Partner)
 *   Every change is saved as a new recipe version (see Recipe history). No quantities here - they are weighed in Batching.
 * APIs: GET /products?include=recipe, GET /recipes, GET /recipes/:id, GET /recipes/product/:id/history,
 *       POST /products, POST /recipes, PUT /recipes/:id, GET /materials
 * ===================================================================================================== */
const TINTS = ['#FBE3E3', '#FFF0D6', '#E3F1EE', '#EAE6F8', '#E6F0FB', '#F6E6F1'];
const AV_TEXT = ['#B01E1E', '#B45309', '#0F766E', '#6D28D9', '#1D4ED8', '#BE185D'];
const tint = (id) => TINTS[Number(id) % TINTS.length];
const tintText = (id) => AV_TEXT[Number(id) % AV_TEXT.length];
const norm = (t) => String(t || '').trim().replace(/\s+/g, ' ');
const usable = (m) => m.unit === 'KG' || m.unit === 'GRAM'; // materials a recipe can use
const same = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();
const SHOW = 8; // ingredient chips shown per product row
// colours of the ingredient picker (blue = Filtering, amber = Only Roasting, teal = Roasting with Partner)
const PAL = { filter: '#2563EB', filterSoft: '#E8F0FE', roast: '#D97706', roastSoft: '#FEF3C7', partner: '#0D9488', partnerSoft: '#CCFBF1',
  line: '#E2E8F0', ink: '#0F172A', mute: '#64748B', bg: '#F8FAFC' };
const ROAST_UI = { ROAST_ONLY: { c: PAL.roast, soft: PAL.roastSoft, icon: 'fire' }, ROAST_PARTNER: { c: PAL.partner, soft: PAL.partnerSoft, icon: 'layers-outline' } };

export default function IngredientListScreen() {
  const { can } = useAuth();
  const { toast } = useUi();
  const { pad, contentWidth, width: winW, height: winH } = useLayout();
  const navigation = useNavigation();
  const canCreate = can('recipe', 'create');
  const canEdit = can('recipe', 'edit');
  const canDelete = can('product', 'delete') && can('recipe', 'delete'); // deleting removes the product AND its recipe
  const canNewProduct = can('product', 'create');

  /* ---------- product list ---------- */
  const [q, setQ] = useState('');
  const dq = useDebounce(q, 350);
  const list = usePagedList('/products', { search: dq || undefined, active: 'true', include: 'recipe' });
  const first = useRef(true);
  useFocusEffect(useCallback(() => { if (first.current) { first.current = false; return; } list.silentReload(); }, [list.silentReload])); // eslint-disable-line

  /* ---------- recipe history drawer ---------- */
  const [hist, setHist] = useState(null);
  const [rev, setRev] = useState(0);

  /* ---------- delete product (with its whole recipe) ---------- */
  const [del, setDel] = useState(null);
  const [delBusy, setDelBusy] = useState(false);
  const removeProduct = async () => {
    setDelBusy(true);
    try { await api.delete(`/products/${del.id}`, { params: { with_recipe: 'true' } }); toast('Product deleted'); list.silentReload(); }
    catch (e) { toast(errMsg(e)); }
    setDel(null); setDelBusy(false);
  };

  /* ---------- popup ---------- */
  const [modal, setModal] = useState(false);
  const [presetProduct, setPresetProduct] = useState(null);
  const [pname, setPname] = useState('');
  const [rec, setRec] = useState(null);
  const [loadingRec, setLoadingRec] = useState(false);
  const [items, setItems] = useState([]);          // [{ material_id, name, filter, roast, roast0, rtouched }]
  const [txt, setTxt] = useState('');
  const [materials, setMaterials] = useState([]);
  const [matsLoaded, setMatsLoaded] = useState(false);
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);

  const products = useOptions('/products', { active: 'true' }, (p) => ({ value: p.id, label: p.product_name }), modal);
  const matched = presetProduct ? products.find((p) => p.value === presetProduct) : products.find((p) => same(p.label, pname));
  const productId = matched ? matched.value : null;   // null = a new product (created on save)
  const productName = matched ? matched.label : norm(pname);

  const open = (p) => {
    setPresetProduct(p ? p.id : null); setPname(p ? p.product_name : '');
    setRec(null); setItems([]); setTxt(''); setErrs({}); setBusy(false);
    setModal(true);
  };
  const close = () => { if (!busy) setModal(false); };

  useEffect(() => {
    if (!modal) return undefined;
    let live = true;
    setMatsLoaded(false);
    (async () => {
      try {
        const d = (await api.get('/materials', { params: { active: 'true', limit: 100 } })).data.data;
        if (live) setMaterials((d.items || d).map((m) => ({ id: m.id, name: m.material_name, unit: m.unit, stock: Number(m.current_stock) || 0 })));
      } catch (e) { /* suggestions are optional */ }
      if (live) setMatsLoaded(true);
    })();
    return () => { live = false; };
  }, [modal]);

  useEffect(() => {
    setRec(null); setItems([]); setTxt(''); setLoadingRec(false);
    if (!modal || !productId) return undefined;
    let live = true;
    setLoadingRec(true);
    (async () => {
      try {
        const l = (await api.get('/recipes', { params: { product_id: productId, limit: 20 } })).data.data.items || [];
        if (l.length) {
          const full = (await api.get(`/recipes/${l[0].id}`)).data.data;
          if (live) { setRec(full); setItems(full.ingredients.map((i) => ({ material_id: i.material_id, name: i.material_name, filter: filterOf(i), roast: roastOf(i), roast0: i.roast_type || null, rtouched: false }))); }
        }
      } catch (e) { if (live) setErrs({ top: errMsg(e) }); }
      if (live) setLoadingRec(false);
    })();
    return () => { live = false; };
  }, [productId, modal]); // eslint-disable-line

  const pick = (m) => {
    if (!usable(m)) { setErrs((e) => ({ ...e, list: `${m.name} is in ${m.unit}. Only GRAM or KG materials can be used in a recipe.` })); return; }
    if (items.some((i) => i.material_id === m.id)) return;
    setItems((l) => [...l, { material_id: m.id, name: m.name, filter: false, roast: 'ROAST_ONLY', roast0: null, rtouched: true }]);
    setErrs((e) => ({ ...e, list: '' }));
  };
  const toggleFilter = (k) => setItems((l) => l.map((x, j) => (j === k ? { ...x, filter: !x.filter } : x)));
  const setRoast = (k, r) => setItems((l) => l.map((x, j) => (j === k ? { ...x, roast: r, rtouched: true } : x)));
  const drop = (i) => { setItems((l) => l.filter((_, k) => k !== i)); setErrs((e) => ({ ...e, list: '' })); };

  const available = useMemo(() => {
    const k = norm(txt).toLowerCase();
    return materials
      .filter((m) => m.stock > 0 && !items.some((i) => i.material_id === m.id) && (!k || m.name.toLowerCase().includes(k)))
      .sort((a, b) => (usable(a) ? 0 : 1) - (usable(b) ? 0 : 1));
  }, [materials, items, txt]);
  const total = materials.filter((m) => m.stock > 0).length;
  const goStock = () => { setModal(false); navigation.navigate('StockList'); };

  const save = async () => {
    const e = {};
    if (!norm(pname) && !productId) e.product = 'Enter the product name';
    else if (!items.length) e.list = 'Add at least one ingredient';
    else if (items.some((x) => !x.roast)) e.list = `Select a Roasting option for ${items.find((x) => !x.roast).name}`;
    else if (!productId && !canNewProduct) e.product = 'This product does not exist and you cannot add new products. Ask an admin.';
    setErrs(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      let pid = productId;
      if (!pid) {
        const name = norm(pname);
        const found = (await api.get('/products', { params: { search: name, limit: 100 } })).data.data.items || [];
        const hit = found.find((x) => same(x.product_name, name));
        pid = hit ? hit.id : (await api.post('/products', { product_name: name, packs: [] })).data.data.id;
      }
      const next = items;
      const body = { ingredients: next.map((x) => ({ material_id: x.material_id, process_type: processOf(x.filter, x.roast), needs_filtering: x.filter,
        roast_type: x.filter && !x.roast ? null : (x.rtouched ? x.roast : x.roast0) })) };
      if (rec) await api.put(`/recipes/${rec.id}`, body);
      else await api.post('/recipes', { product_id: pid, ...body });
      toast(productId ? 'Ingredients saved' : 'Recipe saved');
      setModal(false); list.silentReload(); setRev((x) => x + 1);
    } catch (x) {
      const m = x.response ? errMsg(x) : x.message;
      if (x.response && x.response.status === 409 && /no changes/i.test(m)) { toast('No changes to save'); setModal(false); }
      else setErrs({ top: m });
    }
    setBusy(false);
  };

  /* ---------- layout ---------- */
  const wide = contentWidth >= 900;       // header on one line
  const tableWide = contentWidth >= 760;  // real table columns; below this each row stacks
  const xl = winW >= 1200;
  const popW = xl ? 1400 : winW >= 900 ? 860 : 560;
  const listH = Math.max(330, Math.round(winH * (xl ? 0.5 : 0.42)));
  const table = winW >= 900;
  const COL_PROD = 240;
  const COL_STATUS = 130;
  const COL_ACT = 160;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: COLORS.bg }} contentContainerStyle={{ paddingHorizontal: pad, paddingTop: 18, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <Container>
        {/* ---------- page header ---------- */}
        <View style={[s.pageHead, !wide && { flexDirection: 'column', alignItems: 'flex-start' }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
            <View style={s.pageIcon}><MCI name="book-open-variant" size={24} color={COLORS.primary} /></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.pageTitle}>Recipe Management</Text>
              <Text style={s.pageSub}>Ingredients of each product, how each is processed, and kg needed per 1 kg</Text>
            </View>
          </View>
          <View style={[s.headTools, !wide && { marginTop: 14, width: '100%' }]}>
            <View style={[s.searchBox, !wide && { flex: 1, width: undefined }]}>
              <MCI name="magnify" size={19} color={COLORS.grey} />
              <TextInput value={q} onChangeText={setQ} placeholder="Search products" placeholderTextColor="#B2A69C" style={s.searchInput} />
              {!!q && <Pressable onPress={() => setQ('')} hitSlop={10}><MCI name="close-circle" size={17} color={COLORS.grey} /></Pressable>}
            </View>
            {(canCreate || canEdit) && (
              <Pressable onPress={() => open(null)} accessibilityRole="button" style={({ hovered }) => [s.addBtn, hovered && { backgroundColor: COLORS.primaryDark }]}>
                <MCI name="plus" size={18} color="#fff" /><Text style={s.addText}>Add Recipe</Text>
              </Pressable>
            )}
          </View>
        </View>

        {!!list.error && <Text style={s.error}>{list.error}</Text>}
        {list.loading && <View style={{ padding: 40 }}><ActivityIndicator color={COLORS.primary} /></View>}
        {!list.loading && !list.items.length && !list.error && (
          <View style={s.emptyBox}>
            <MCI name="package-variant" size={42} color="#D8CCC0" />
            <Text style={s.emptyTitle}>{q ? 'No match' : 'No recipes yet'}</Text>
            <Text style={s.emptySub}>{q ? 'Try another name.' : 'Press "Add Recipe" to add the first product and its ingredients.'}</Text>
          </View>
        )}

        {/* ---------- recipe table ---------- */}
        {!list.loading && list.items.length > 0 && (
          <View style={s.tbl}>
            {tableWide && (
              <View style={s.tHead}>
                <Text style={[s.tH, { width: COL_PROD }]}>PRODUCT</Text>
                <Text style={[s.tH, { flex: 1 }]}>INGREDIENTS</Text>
                <Text style={[s.tH, { width: COL_STATUS }]}>STATUS</Text>
                <View style={{ width: COL_ACT }} />
              </View>
            )}
            {list.items.map((p, i) => {
              const r = p.current_recipe;
              const ing = r ? r.ingredients : [];
              const allowed = r ? canEdit : canCreate;
              return (
                <FadeIn key={p.id} delay={Math.min(i, 10) * 30} from={8}
                  style={[s.tRow, i > 0 && s.tRowLine, !tableWide && { flexDirection: 'column', alignItems: 'flex-start' }]}>
                  {/* product */}
                  <View style={[s.tProd, tableWide ? { width: COL_PROD } : { width: '100%' }]}>
                    <View style={[s.tAvatar, { backgroundColor: tint(p.id) }]}><Text style={[s.avatarText, { color: tintText(p.id) }]}>{String(p.product_name).trim().charAt(0).toUpperCase()}</Text></View>
                    <View style={{ flex: 1, minWidth: 0, marginLeft: 12 }}>
                      <Text style={s.name} numberOfLines={1}>{p.product_name}</Text>
                      <Text style={s.code}>{p.product_code}</Text>
                    </View>
                  </View>

                  {/* ingredients */}
                  <View style={[s.tIng, tableWide ? { flex: 1, paddingRight: 12 } : { width: '100%', marginTop: 10 }]}>
                    {r ? (
                      <>
                        {ing.slice(0, SHOW).map((m, k) => (
                          <View key={m.id || k} style={s.chip}>
                            <Text style={s.chipText} numberOfLines={1}>{m.material_name}</Text>
                            <Text style={s.chipProc} numberOfLines={1}>{modeShort(m)}</Text>
                          </View>
                        ))}
                        {ing.length > SHOW && <View style={[s.chip, s.chipMore]}><Text style={[s.chipText, { color: COLORS.primary }]}>{`+${ing.length - SHOW} more`}</Text></View>}
                      </>
                    ) : (
                      <Text style={s.none}>No ingredients added yet</Text>
                    )}
                  </View>

                  {/* status */}
                  <View style={[tableWide ? { width: COL_STATUS } : { marginTop: 10 }, { alignItems: 'flex-start' }]}>
                    <Text style={[s.pill, r ? s.pillOk : s.pillWarn]}>{r ? `● ${ing.length} added` : '● Pending'}</Text>
                  </View>

                  {/* actions */}
                  <View style={[s.tAct, tableWide ? { width: COL_ACT } : { marginTop: 10 }]}>
                    {allowed && (
                      <Pressable onPress={() => open(p)} accessibilityRole="button" accessibilityLabel={`${r ? 'Edit' : 'Add'} ingredients of ${p.product_name}`}
                        style={({ hovered }) => [s.editBtn, hovered && { backgroundColor: '#F3D5D5' }]}>
                        <MCI name={r ? 'pencil-outline' : 'plus'} size={14} color={COLORS.primary} />
                        <Text style={s.editText}>{r ? 'Edit' : 'Add'}</Text>
                      </Pressable>
                    )}
                    {!!r && (
                      <Pressable onPress={() => setHist(p)} accessibilityRole="button" accessibilityLabel={`Recipe history of ${p.product_name}`}
                        style={({ hovered }) => [s.sqBtn, hovered && { backgroundColor: '#F1ECE6' }]}>
                        <MCI name="history" size={16} color={COLORS.text} />
                      </Pressable>
                    )}
                    {canDelete && (
                      <Pressable onPress={() => setDel(p)} accessibilityRole="button" accessibilityLabel={`Delete ${p.product_name}`}
                        style={({ hovered }) => [s.sqBtn, s.sqDanger, hovered && { backgroundColor: '#F9D3CE' }]}>
                        <MCI name="trash-can-outline" size={16} color={COLORS.danger} />
                      </Pressable>
                    )}
                  </View>
                </FadeIn>
              );
            })}
          </View>
        )}

        {list.items.length < list.total && (
          <Pressable onPress={list.loadMore} style={s.more}>
            {list.loadingMore ? <ActivityIndicator size={16} color={COLORS.primary} /> : <Text style={s.moreText}>{`Load more (${list.items.length} of ${list.total})`}</Text>}
          </Pressable>
        )}
      </Container>

      {/* ---------- Add / Edit ingredients popup ---------- */}
      <ModalShell visible={modal} onDismiss={close} busy={busy} icon="shaker-outline" maxWidth={popW}
        title={rec ? 'Edit Ingredients' : 'New Recipe'}
        subtitle={productName ? `Ingredients of ${productName}` : 'Product name and its ingredients'}
        footer={(
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={s.count}>{(productId || productName) ? `${items.length} ingredient${items.length === 1 ? '' : 's'}` : ''}</Text>
            <View style={{ flex: 1 }} />
            <Pressable onPress={close} disabled={busy} style={s.cancel}><Text style={s.cancelText}>Cancel</Text></Pressable>
            {!!productName && (rec ? canEdit : canCreate) && (
              <Pressable onPress={save} disabled={busy || loadingRec} style={({ hovered }) => [s.save, hovered && { backgroundColor: COLORS.primaryDark }, (busy || loadingRec) && { opacity: 0.6 }]}>
                {busy ? <ActivityIndicator size={16} color="#fff" /> : <MCI name="check" size={18} color="#fff" />}
                <Text style={s.saveText}>Save</Text>
              </Pressable>
            )}
          </View>
        )}>
        <View>
          {matsLoaded && total === 0 && (
            <View style={s.noStock}>
              <MCI name="alert-circle-outline" size={22} color={COLORS.warn} />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={s.noStockTitle}>Add material stock first</Text>
                <Text style={s.noStockSub}>Only materials that have stock can be added to a recipe. Add stock in Material Stock and Tracking, then come back here.</Text>
                <Pressable onPress={goStock} accessibilityRole="button" style={({ hovered }) => [s.noStockBtn, hovered && { backgroundColor: COLORS.primaryDark }]}>
                  <MCI name="package-variant-closed" size={16} color="#fff" />
                  <Text style={s.noStockBtnText}>Go to Material Stock</Text>
                </Pressable>
              </View>
            </View>
          )}
          <FormField label="Product name *" value={pname} onChangeText={(t) => { setPname(t); setErrs((e) => ({ ...e, product: '', top: '' })); }}
            error={errs.product} disabled={!!presetProduct} maxLength={120} autoFocus={!presetProduct}
            hint={!presetProduct && norm(pname) ? (productId ? 'Product exists. Its ingredients are shown below.' : 'New product - it will be created when you save.') : undefined} />

          {!!productName && (
            <View style={{ marginTop: 6 }}>
              {loadingRec && <View style={{ padding: 20 }}><ActivityIndicator color={COLORS.primary} /></View>}

              {!loadingRec && (
                <>
                  <Text style={s.label}>INGREDIENTS OF THIS PRODUCT</Text>
                  {items.length === 0 ? (
                    <Text style={s.empty}>No ingredients yet. Tap the materials below to add them.</Text>
                  ) : (
                    <View style={{ marginTop: 10 }}>
                      <View style={s.legend}>
                        {[['Filtering', items.filter((x) => x.filter).length, PAL.filter], ['Only Roasting', items.filter((x) => x.roast === 'ROAST_ONLY').length, PAL.roast], ['With Partner', items.filter((x) => x.roast === 'ROAST_PARTNER').length, PAL.partner]].map(([l, n, col]) => (
                          <View key={l} style={s.lg}><View style={[s.lgDot, { backgroundColor: col }]} /><Text style={s.lgText}>{`${n} ${l}`}</Text></View>
                        ))}
                      </View>
                      {table && (
                        <View style={s.thead}>
                          <Text style={[s.th, { width: 30 }]}>#</Text>
                          <Text style={[s.th, { flex: 1 }]}>MATERIAL</Text>
                          <Text style={[s.th, { width: 130 }]}>FILTERING</Text>
                          <Text style={[s.th, { width: 440 }]}>ROASTING</Text>
                          <View style={{ width: 34 }} />
                        </View>
                      )}
                      <ScrollView style={items.length > 8 ? { maxHeight: listH } : undefined} nestedScrollEnabled showsVerticalScrollIndicator={items.length > 8}>
                        {items.map((it, k) => {
                          const rc = it.roast ? ROAST_UI[it.roast] : null;
                          const filterCell = (
                            <Pressable onPress={() => toggleFilter(k)} accessibilityRole="checkbox" accessibilityState={{ checked: it.filter }} accessibilityLabel={`Filtering Required for ${it.name}`}
                              style={[s.tFilt, table ? { width: 130 } : { marginRight: 10 }, it.filter && { backgroundColor: PAL.filterSoft, borderColor: PAL.filter }]}>
                              <MCI name={it.filter ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={it.filter ? PAL.filter : PAL.mute} />
                              <Text style={[s.tFiltText, it.filter && { color: PAL.filter }]}>Filtering</Text>
                            </Pressable>
                          );
                          const roastCell = (
                            <View style={[s.segT, table ? { width: 440 } : { flex: 1 }]}>
                              {[{ key: 'ROAST_ONLY', label: 'Only Roasting', icon: 'fire', c: PAL.roast, w: 1.2 },
                                { key: 'ROAST_PARTNER', label: table ? 'Roasting with Partner' : 'With Partner', icon: 'layers-outline', c: PAL.partner, w: 1.4 }].map((o) => {
                                const on = (it.roast || null) === o.key;
                                return (
                                  <Pressable key={String(o.key)} onPress={() => setRoast(k, o.key)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                                    accessibilityLabel={`${o.label} for ${it.name}`} style={[s.segTBtn, { flex: o.w }, on && s.segTOn]}>
                                    <MCI name={o.icon} size={15} color={on ? o.c : '#94A3B8'} />
                                    <Text style={[s.segTText, on && { color: o.c }]} numberOfLines={1}>{o.label}</Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          );
                          const remove = <Pressable onPress={() => drop(k)} hitSlop={8} accessibilityLabel={`Remove ${it.name}`} style={s.nx}><MCI name="trash-can-outline" size={16} color={COLORS.danger} /></Pressable>;
                          const nameCell = (
                            <View style={s.tName}>
                              <View style={[s.nav, { backgroundColor: rc ? rc.soft : it.filter ? PAL.filterSoft : PAL.bg }]}><Text style={[s.navText, { color: rc ? rc.c : it.filter ? PAL.filter : PAL.mute }]}>{String(it.name).trim().charAt(0).toUpperCase()}</Text></View>
                              <Text style={s.nname} numberOfLines={1}>{it.name}</Text>
                            </View>
                          );
                          const warn = !it.roast;
                          return table ? (
                            <View key={it.material_id} style={[s.tr, k % 2 === 1 && { backgroundColor: '#FAFBFD' }, warn && s.trWarn]}>
                              <Text style={[s.tIdx, { width: 30 }]}>{k + 1}</Text>
                              {nameCell}{filterCell}{roastCell}
                              <View style={{ width: 34, alignItems: 'flex-end' }}>{remove}</View>
                            </View>
                          ) : (
                            <View key={it.material_id} style={[s.trCard, warn && s.trWarn]}>
                              <View style={{ flexDirection: 'row', alignItems: 'center' }}>{nameCell}{remove}</View>
                              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>{filterCell}{roastCell}</View>
                            </View>
                          );
                        })}
                      </ScrollView>
                      <Text style={s.hint}>Tick Filtering if the material is filtered, and choose how it is roasted. With Roasting with Partner the partner materials are selected when Roasting is started. It is applied automatically when a batch is created from this recipe. Every change is saved as a new recipe version.</Text>
                    </View>
                  )}
                  {!!errs.list && <Text style={s.error}>{errs.list}</Text>}

                  <View style={s.addBox}>
                    <Text style={s.label}>{`SELECT FROM MATERIALS (${total})`}</Text>
                    {total > 12 && (
                      <View style={s.find}>
                        <MCI name="magnify" size={18} color={COLORS.grey} />
                        <TextInput value={txt} onChangeText={setTxt} placeholder="Search materials..." placeholderTextColor="#B2A69C" style={s.findInput} />
                        {!!txt && <Pressable onPress={() => setTxt('')} hitSlop={10}><MCI name="close-circle" size={16} color={COLORS.grey} /></Pressable>}
                      </View>
                    )}
                    {available.length > 0 ? (
                      <View style={s.pickWrap}>
                        {available.map((m) => (
                          <Pressable key={m.id} onPress={() => pick(m)} style={({ hovered }) => [s.chip, usable(m) ? s.chipPick : s.chipOff, hovered && usable(m) && { backgroundColor: '#DBE7FF' }]}>
                            {!usable(m) && <MCI name="block-helper" size={11} color={COLORS.grey} />}
                            <Text style={[s.chipText, { color: usable(m) ? PAL.filter : COLORS.grey, marginLeft: usable(m) ? 0 : 4 }]} numberOfLines={1}>{usable(m) ? m.name : `${m.name} · ${m.unit}`}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : (
                      <Text style={s.hint}>{!total ? 'No material has stock yet. Add material stock first.' : txt.trim() ? 'No matching material.' : 'All materials are added.'}</Text>
                    )}
                  </View>
                </>
              )}
            </View>
          )}
          {!!errs.top && <Text style={[s.error, { marginTop: 10 }]}>{errs.top}</Text>}
        </View>
      </ModalShell>

      <RecipeHistoryDrawer product={hist} visible={!!hist} onClose={() => setHist(null)} rev={rev} />

      <ConfirmDialog visible={!!del} busy={delBusy} title="Delete product?" confirmText="Delete"
        message={`${del?.product_name || 'This product'} and all its ingredients will be deleted completely. This cannot be undone. A product that is already used in a batch cannot be deleted.`}
        onConfirm={removeProduct} onCancel={() => { if (!delBusy) setDel(null); }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  /* page header */
  pageHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  pageIcon: { width: 46, height: 46, borderRadius: 14, backgroundColor: COLORS.primarySoft, borderWidth: 1, borderColor: COLORS.primary100, alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  pageTitle: { fontSize: 26, fontWeight: '800', color: COLORS.text, letterSpacing: -0.5 },
  pageSub: { fontSize: 13.5, fontWeight: '500', color: COLORS.grey, marginTop: 1 },
  headTools: { flexDirection: 'row', alignItems: 'center' },
  searchBox: { width: 300, flexDirection: 'row', alignItems: 'center', height: 46, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1.5, borderColor: COLORS.border, paddingHorizontal: 14 },
  searchInput: { flex: 1, marginLeft: 10, fontSize: 14.5, fontWeight: '600', color: COLORS.text, height: 42 },
  addBtn: { height: 46, borderRadius: 14, paddingHorizontal: 20, marginLeft: 12, flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.primary, ...SHADOW.sm },
  addText: { marginLeft: 8, fontSize: 15, fontWeight: '800', color: '#fff' },

  /* recipe table */
  tbl: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: COLORS.border, overflow: 'hidden' },
  tHead: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FAF7F3', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  tH: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.8, color: COLORS.textSoft },
  tRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12 },
  tRowLine: { borderTopWidth: 1, borderTopColor: COLORS.line },
  tProd: { flexDirection: 'row', alignItems: 'center' },
  tAvatar: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 15, fontWeight: '900' },
  name: { fontSize: 14.5, fontWeight: '800', color: COLORS.text },
  code: { fontSize: 12, fontWeight: '500', color: COLORS.grey, marginTop: 1 },
  tIng: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  none: { fontSize: 13.5, fontWeight: '500', color: COLORS.grey },
  tAct: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  editBtn: { flexDirection: 'row', alignItems: 'center', height: 32, paddingHorizontal: 12, borderRadius: 8, backgroundColor: COLORS.primarySoft },
  editText: { marginLeft: 6, fontSize: 13, fontWeight: '800', color: COLORS.primary },
  sqBtn: { width: 32, height: 32, borderRadius: 8, marginLeft: 8, borderWidth: 1, borderColor: COLORS.border, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  sqDanger: { backgroundColor: COLORS.dangerBg, borderColor: '#F3C9C4' },
  pill: { fontSize: 11.5, fontWeight: '800', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' },
  pillOk: { color: COLORS.ok, backgroundColor: COLORS.okBg },
  pillWarn: { color: COLORS.warn, backgroundColor: COLORS.warnBg },

  /* ingredient chips (table + picker) */
  chip: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 8, borderWidth: 1, borderColor: COLORS.border, paddingHorizontal: 10, paddingVertical: 4, marginRight: 8, marginVertical: 3, maxWidth: '100%' },
  chipMore: { backgroundColor: COLORS.primarySoft, borderColor: COLORS.primarySoft },
  chipOff: { backgroundColor: '#F1ECE6', borderColor: '#F1ECE6' },
  chipPick: { backgroundColor: '#EEF4FF', borderColor: '#D6E4FF' },
  chipText: { fontSize: 13, fontWeight: '800', color: COLORS.text },
  chipProc: { fontSize: 12, fontWeight: '500', color: COLORS.grey, marginLeft: 6 },
  pickWrap: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 14 },

  more: { alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 24, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1.5, borderColor: COLORS.border, marginTop: 14 },
  moreText: { fontSize: 14, fontWeight: '800', color: COLORS.primary },
  emptyBox: { alignItems: 'center', padding: 36 },
  emptyTitle: { fontSize: 16, fontWeight: '900', color: COLORS.text, marginTop: 10 },
  emptySub: { fontSize: 13, fontWeight: '600', color: COLORS.grey, marginTop: 3, textAlign: 'center' },
  error: { color: COLORS.danger, fontSize: 13, fontWeight: '700', marginTop: 8 },

  /* popup */
  thead: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F1F5F9', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, marginBottom: 6 },
  th: { fontSize: 11, fontWeight: '900', letterSpacing: 0.8, color: PAL.mute },
  tr: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: PAL.line, paddingVertical: 8, paddingHorizontal: 12 },
  trCard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: PAL.line, padding: 10, marginBottom: 8 },
  trWarn: { backgroundColor: '#FFF7ED' },
  tIdx: { fontSize: 12.5, fontWeight: '800', color: '#94A3B8' },
  tName: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', marginRight: 8 },
  nav: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  navText: { fontSize: 14, fontWeight: '900' },
  nname: { flex: 1, fontSize: 14.5, fontWeight: '900', color: PAL.ink },
  tFilt: { flexDirection: 'row', alignItems: 'center', height: 38, borderRadius: 10, borderWidth: 1.5, borderColor: PAL.line, backgroundColor: '#fff', paddingHorizontal: 10 },
  tFiltText: { marginLeft: 6, fontSize: 12.5, fontWeight: '800', color: PAL.mute },
  segT: { flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: 12, padding: 3 },
  segTBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 32, borderRadius: 9, paddingHorizontal: 6 },
  segTOn: { backgroundColor: '#fff', ...SHADOW.sm },
  segTText: { marginLeft: 6, fontSize: 12.5, fontWeight: '800', color: '#94A3B8' },
  nx: { width: 30, height: 30, borderRadius: 10, backgroundColor: COLORS.dangerBg, alignItems: 'center', justifyContent: 'center' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 },
  lg: { flexDirection: 'row', alignItems: 'center', backgroundColor: PAL.bg, borderRadius: 20, borderWidth: 1, borderColor: PAL.line, paddingHorizontal: 10, paddingVertical: 4, marginRight: 8, marginBottom: 4 },
  lgDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  lgText: { fontSize: 11.5, fontWeight: '800', color: PAL.mute },
  noStock: { flexDirection: 'row', backgroundColor: COLORS.warnBg, borderRadius: 14, padding: 12, marginBottom: 12, borderWidth: 1, borderColor: '#F5D9B8' },
  noStockTitle: { fontSize: 14.5, fontWeight: '900', color: COLORS.warn },
  noStockSub: { fontSize: 12.5, fontWeight: '600', color: COLORS.textSoft, marginTop: 3, lineHeight: 18 },
  noStockBtn: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', height: 36, paddingHorizontal: 14, borderRadius: 10, backgroundColor: COLORS.primary, marginTop: 10 },
  noStockBtnText: { marginLeft: 7, fontSize: 13, fontWeight: '800', color: '#fff' },
  label: { fontSize: 11.5, fontWeight: '900', letterSpacing: 0.8, color: COLORS.grey, marginTop: 8 },
  empty: { fontSize: 13.5, fontWeight: '600', color: COLORS.grey, paddingVertical: 14 },
  addBox: { backgroundColor: '#FBF8F4', borderRadius: 16, padding: 12, borderWidth: 1, borderColor: COLORS.border, marginTop: 12 },
  hint: { fontSize: 12.5, fontWeight: '700', color: COLORS.grey, marginTop: 12 },
  find: { flexDirection: 'row', alignItems: 'center', height: 44, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1.5, borderColor: '#E6DBD0', paddingHorizontal: 12, marginTop: 8 },
  findInput: { flex: 1, marginLeft: 8, fontSize: 14, fontWeight: '600', color: COLORS.text, height: 40 },
  count: { fontSize: 14, fontWeight: '900', color: COLORS.ok },
  cancel: { height: 48, paddingHorizontal: 20, borderRadius: 14, borderWidth: 1.5, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  cancelText: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  save: { height: 48, paddingHorizontal: 22, borderRadius: 14, backgroundColor: COLORS.primary, flexDirection: 'row', alignItems: 'center' },
  saveText: { marginLeft: 8, fontSize: 15, fontWeight: '800', color: '#fff' },
});